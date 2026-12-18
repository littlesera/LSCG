import { BaseModule } from "base";
import { getModule } from "modules";
import { ModuleCategory, Subscreen } from "Settings/setting_definitions";
import { canLeaveForSettings, openLscgScreen, settingsLockReason } from "changelog/navigate";
import { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { answeredPhotoAccess, forgetPhotoAccess } from "PhotoArt/access";
import { photoAccessFor, settlePhotoAccess, whyNot } from "PhotoArt/permission";
import { GuiPhotoArt } from "Settings/photoArt";
import { getCharacter, hookFunction, LSCG_SendLocal, removeAllHooksByModule, SendChat, sendLSCGCommand, settingsSave } from "../utils";
import { CONTENT_LEVEL_NAMES, contentCheck, ContentLevel, isRestrained, promptValues, frameSelfie, DescribeOptions } from "PhotoArt/describe";
import { BACKENDS, dataUrlToBlob, SELFIE_ANGLE, MIRROR_ANGLE } from "PhotoArt/providers";
import { bindSettingsSave } from "PhotoArt/accountBlock";
import { backendConfig, migrateShare, shareConfig } from "PhotoArt/localConfig";
import { asksToUnlock, shareLocked, stopAskingToUnlock, unlockSecrets } from "PhotoArt/secrets";
import { askPassphrase } from "PhotoArt/unlock";
import { afterLogin } from "changelog/updateToast";
import { fetchHistory, historyAvailable, removalAvailable, removeUpload, ShareLabels, shareConfigured, uploadPhoto } from "PhotoArt/share";
import { PhotoAbout, photoPanel, PhotoSharer } from "PhotoArt/panel";
import type { ItemUseModule } from "./item-use";
import type { CollarModule } from "./collar";
import type { StateModule } from "./states";
import { DEFAULT_HANDOFF_STYLE, ONE_CHARACTER, PERSPECTIVE_GUARD, QUALITY_GUARD, SELFIE_VIEWPOINT } from "PhotoArt/quality";
import { composePrompt } from "PhotoArt/prompt";
import { PhotoDelivery, PhotoJob } from "PhotoArt/delivery";
import { ANATOMY_GUARD_DUO } from "PhotoArt/anatomy";
import { NOTES_LABEL } from "PhotoArt/shot";
import { PHOTO_ZONES, PhotoZone, ZONE_NOUN } from "PhotoArt/framing";
import { indexedDbStore, SavedJob } from "PhotoArt/store";
import { attachGallery } from "PhotoArt/gallery";
import { Distance, getDown } from "PhotoArt/duo";

/** How someone is named on a photo and in a list of people: "Nickname [Name]", or just the name when they have no other. */
const fullName = (C: Character) => {
    const nick = CharacterNickname(C);
    return nick === C.Name ? nick : `${nick} [${C.Name}]`;
};

/** What of a job is kept with its photo: all but the pictures, and the character it was built from. */
const savedJob = ({ memberNumber, level, why, barred, values, zone, duo }: PhotoJob): SavedJob =>
    ({ memberNumber, level, why, barred, values: { ...values }, zone, duo });


export class PhotoArtModule extends BaseModule {
    readonly delivery = new PhotoDelivery(() => this.settings);


    get settingsScreen(): Subscreen | null {
        return GuiPhotoArt;
    }

    get settings(): PhotoArtSettingsModel {
        return super.settings as PhotoArtSettingsModel;
    }

    get defaultSettings() {
        return <PhotoArtSettingsModel>{
            enabled: false,
            allowance: "Nobody",
            backend: "manual",
            promptTemplate: "",
            confirm: true,
            handOffStyle: DEFAULT_HANDOFF_STYLE,
            keepDesign: true,
            keepBackground: true,
            creative: true,
            fillChat: true,
            addDetails: true,
            craftText: false,
            skipAdjusted: true,
            keepPhotos: true,
            alsoSend: [],
            keepLocal: false,
        };
    }

    load(): void {
        photoPanel.onRestore = entries => { if (this.Enabled) this.delivery.restore(entries); };
        this.applyKeepPhotos();
        bindSettingsSave(() => settingsSave());
        migrateShare();
        photoPanel.sharer = this.sharer;
        photoPanel.openSettings = () => this.openSettings();
        this.offerUnlock();
        this.showGalleries();
        this.keepLinksWhole();
    }

    /** Set while a link is being whispered. */
    private _sendingLink = false;

    /** The game's whisper gags what's sent, which would leave a link leading nowhere: ours go as they are. */
    private keepLinksWhole(): void {
        // Ahead of every other change to speech: none of them are wanted here.
        hookFunction("SpeechTransformProcess", 100, (args, next) => {
            const [C, text] = args;
            return this._sendingLink && C?.IsPlayer() ? { effects: [], text } : next(args);
        }, ModuleCategory.PhotoArt);
    }

    /** Several picture links in chat get a gallery under them. Seeing them doesn't need Photolab to be on: only LSCG. */
    private showGalleries(): void {
        hookFunction("ChatRoomMessageDisplay", 1, (args, next) => {
            const line = next(args);
            const [data, msg] = args;
            if (line && Player.LSCG?.GlobalModule?.enabled && (data.Type === "Chat" || data.Type === "Whisper")) {
                try {
                    attachGallery(line, msg, data, Player.LSCG.GlobalModule.gallerySingle);
                } catch (e) {
                    console.error("LSCG: photo gallery failed", e);
                }
            }
            return line;
        }, ModuleCategory.PhotoArt);
    }

    /** The passphrase prompt shown on logging in, while it's up or on its way. */
    private _unlock: { dialog?: HTMLDialogElement } | null = null;

    /** In a browser that has none of the Photolab setup kept with the account, asks for the passphrase straight after logging
     *  in, so it's ready before the first photo. */
    private offerUnlock(): void {
        // Not Enabled, which is false on the login screen this loads on.
        const on = () => !!Player.LSCG?.GlobalModule?.enabled && !!this.settings.enabled;
        if (!on() || !asksToUnlock()) return;
        const prompt: { dialog?: HTMLDialogElement } = this._unlock = {};
        afterLogin(() => {
            if (this._unlock !== prompt || !on() || !asksToUnlock()) return;
            prompt.dialog = askPassphrase({
                title: "Unlock Photolab",
                message: "Your Photolab keys and settings are saved with your account, locked. Enter your passphrase to use them in this browser.",
                unlock: passphrase => unlockSecrets(passphrase),
                unlocked: () => photoPanel.refresh(),
                // Closing it any other way asks again next time.
                other: [{ label: "Not now", run: () => undefined }, { label: "Don't ask on this browser", run: stopAskingToUnlock }],
            });
        }, 1000);
    }

    /** Takes the player to Photolab's page in the LSCG settings, from the flyout. Resolves to why it couldn't, if it couldn't. */
    private async openSettings(): Promise<string | null> {
        const locked = settingsLockReason();
        if (locked) return locked;
        if (!canLeaveForSettings()) return "Photolab's settings can't be opened from here.";
        await openLscgScreen("Photolab");
        return null;
    }

    /** Keeps the flyout's photos in this browser's storage while that's on, brings back the ones from before, and forgets them
     *  all once it's off. Each account has its own. */
    applyKeepPhotos(): void {
        const store = this.settings.keepPhotos ?? true ? indexedDbStore(`LSCG_${Player.MemberNumber}_Photos`) : null;
        void photoPanel.keep(store);
    }

    safeword(): void {
        this.delivery.stopAll();
    }

    /** When each member last asked whether they may send photos of you: one answer a second each, however often they ask. */
    private readonly _askedAt = new Map<number, number>();

    /** Someone's game asks whether they may send photos of you: yours answers, by your settings, and says nothing else. */
    IncomingAccessRequest(senderNumber: number): void {
        const sender = getCharacter(senderNumber);
        if (!sender || sender.IsPlayer()) return;
        const now = Date.now();
        if (now - (this._askedAt.get(senderNumber) ?? -Infinity) < 1000) return;
        this._askedAt.set(senderNumber, now);
        sendLSCGCommand(sender, "photo-access-response", [{ name: "allowed", value: photoAccessFor(sender) }]);
    }

    /** Their game's answer to yours. */
    IncomingAccessAnswer(senderNumber: number, msg: LSCGMessageModel): void {
        answeredPhotoAccess(senderNumber, msg.command?.args?.find(arg => arg.name === "allowed")?.value);
    }

    unload(): void {
        removeAllHooksByModule(ModuleCategory.PhotoArt);
        forgetPhotoAccess();
        this._askedAt.clear();
        photoPanel.sharer = null;
        photoPanel.openSettings = null;
        this._unlock?.dialog?.close();
        this._unlock = null;
        photoPanel.close();
        this.safeword();
    }

    /** How the photographed are described, by this player's settings. */
    private get describeOptions(): DescribeOptions {
        return { craft: this.settings.craftText, skipAdjusted: this.settings.skipAdjusted ?? true };
    }

    createJob(C: Character, photoDataUrl: string, characterDataUrl?: string, zone: PhotoZone = "body"): PhotoJob {
        const values = promptValues(C, this.describeOptions, zone);
        const dominance = -Infinity;
        return {
            repose: pose => promptValues(C, this.describeOptions, zone, dominance, pose),
            memberNumber: C.MemberNumber!,
            ...contentCheck(C, zone),
            values,
            photo: dataUrlToBlob(photoDataUrl),
            character: characterDataUrl ? dataUrlToBlob(characterDataUrl) : undefined,
            // A mirror shot of the back can be of them full length, so the reference is too.
            zone: zone === "butt" && values.mirror ? "body" : zone,
        };
    }

    /** Both are in it, so the stricter of the two decides what may be done with it. */
    createDuoJob(other: Character, photoDataUrl: string, distance: Distance): PhotoJob {
        const mine = contentCheck(Player);
        const theirs = contentCheck(other);
        const higher = theirs.level > mine.level ? theirs : mine;
        const theirValues = promptValues(other, this.describeOptions);
        // With someone bound beside them, the one taking it isn't meek about it: at the least, even-tempered.
        const taker = getDown(promptValues(Player, this.describeOptions, "body", isRestrained(other) ? 0 : undefined), theirValues, distance);
        return {
            memberNumber: other.MemberNumber!,
            level: higher.level,
            why: higher.why,
            barred: mine.barred ?? theirs.barred,
            values: taker.mine,
            photo: dataUrlToBlob(photoDataUrl),
            duo: { values: theirValues, distance, crouched: taker.crouched },
        };
    }

    OnSelfieWith(other: Character, photoDataUrl: string, distance: Distance): void {
        try {
            const photo = dataUrlToBlob(photoDataUrl);
            if (!photo.size) {
                LSCG_SendLocal("The picture came out empty. Take it again.");
                return;
            }
            void settlePhotoAccess(other);
            const job = this.createDuoJob(other, photoDataUrl, distance);
            const entry = photoPanel.add(photo, `Selfie with ${CharacterNickname(other)}`, undefined, this.duoAbout(other, `Selfie with ${CharacterNickname(other)}`, job));
            if (this.Enabled) this.delivery.offer(entry, job);
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
        }
    }

    /** Called by the Take Photo activity, from inside a ServerSend hook: it must not throw or wait. Every photo is shown
     *  in the flyout; sending it anywhere is only offered with external processing on. */
    OnPhoto(C: Character, photoDataUrl: string, characterDataUrl?: string, zone: PhotoZone = "body"): void {
        try {
            const photo = dataUrlToBlob(photoDataUrl);
            if (!photo.size) {
                LSCG_SendLocal("The picture came out empty. Take it again.");
                return;
            }
            const title = C.IsPlayer() ? `Your ${ZONE_NOUN[zone]}` : `${ZONE_NOUN[zone][0].toUpperCase()}${ZONE_NOUN[zone].slice(1)} of ${CharacterNickname(C)}`;
            // Ask now, where it's theirs to say: the answer is likely in by the time it's sent or shared.
            if (!C.IsPlayer()) void settlePhotoAccess(C);
            const job = this.createJob(C, photoDataUrl, characterDataUrl, zone);
            const entry = photoPanel.add(photo, title, undefined, this.about(C, zone, title, job));
            if (this.Enabled) this.delivery.offer(entry, job);
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
        }
    }

    /** One picture, with a prompt for every part of it: nothing is sent until parts are ticked and the button pressed. */
    OnPhotoSuite(C: Character, photoDataUrl: string, characterDataUrl?: string): void {
        try {
            const photo = dataUrlToBlob(photoDataUrl);
            if (!photo.size) {
                LSCG_SendLocal("The picture came out empty. Take it again.");
                return;
            }
            const title = C.IsPlayer() ? "Your photo suite" : `Photo suite of ${CharacterNickname(C)}`;
            if (!C.IsPlayer()) void settlePhotoAccess(C);
            // All made now, while they're here to be described.
            const jobs = Object.fromEntries(PHOTO_ZONES.map(zone => [zone, this.createJob(C, photoDataUrl, characterDataUrl, zone)])) as Record<PhotoZone, PhotoJob>;
            const about = this.about(C, "body", title, jobs.body);
            const entry = photoPanel.add(photo, title, undefined, {
                check: about.check, labels: { ...about.labels, type: "photo suite" },
                suiteJobs: Object.fromEntries(PHOTO_ZONES.map(zone => [zone, savedJob(jobs[zone])])),
            });
            if (!this.Enabled) return;
            this.delivery.startSuite(entry, jobs);
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
        }
    }

    private labelsOf(title: string, subjects: string[], type: string): ShareLabels {
        return { title, subjects, type, room: ChatRoomData?.Name ?? "", date: Date.now() };
    }

    /** What a photo of one person is, kept with it for uploading. */
    private about(C: Character, zone: PhotoZone, title: string, job: PhotoJob): PhotoAbout {
        const { level, why, barred } = contentCheck(C, zone);
        return { check: { level, why, barred, who: [C.MemberNumber!] }, labels: this.labelsOf(title, [fullName(C)], ZONE_NOUN[zone]), job: savedJob(job) };
    }

    /** The same for a selfie with someone: the stricter of the two decides. */
    private duoAbout(other: Character, title: string, job: PhotoJob): PhotoAbout {
        const mine = contentCheck(Player);
        const theirs = contentCheck(other);
        const higher = theirs.level > mine.level ? theirs : mine;
        return {
            check: { level: higher.level, why: higher.why, barred: mine.barred ?? theirs.barred, who: [other.MemberNumber!] },
            labels: this.labelsOf(title, [fullName(Player), fullName(other)], "selfie"),
            job: savedJob(job),
        };
    }

    /** What the flyout may do about sharing: the host, the room, and who's allowed what are all decided here. */
    private readonly sharer: PhotoSharer = {
        ready: () => shareConfigured(shareConfig()),
        locked: () => shareLocked(),
        unlock: passphrase => unlockSecrets(passphrase),
        blocked: check => {
            if (!check) return "Photolab doesn't know what's in this photo, so it won't share it. Take it again.";
            const why = whyNot(check.barred, check.who);
            if (why) return why;
            const limit = shareConfig().limit ?? ContentLevel.Restrained;
            return check.level > limit
                ? `This photo is "${CONTENT_LEVEL_NAMES[check.level]}"${check.why ? ` (${check.why})` : ""}, over the upload limit of "${CONTENT_LEVEL_NAMES[limit]}". The limit is "Upload up to" on Photolab's Sharing tab.`
                : null;
        },
        upload: (photo, labels) => uploadPhoto(photo, shareConfig(), labels),
        canRemove: () => removalAvailable(shareConfig()),
        remove: link => removeUpload(link, shareConfig()),
        hasHistory: () => historyAvailable(shareConfig()),
        history: () => fetchHistory(shareConfig()),
        people: () => ChatRoomCharacter.filter(c => !c.IsPlayer()).map(c =>
            ({ id: c.MemberNumber!, name: fullName(c), title: `Member number ${c.MemberNumber}` })),
        cannotSend: to => this.cannotSend(to),
        toRoom: link => SendChat(link),
        toPerson: (id, link) => {
            // Older versions of the game have no function for it, and then it isn't shown to you as sent.
            let sent: ReturnType<typeof ChatRoomSendWhisper>;
            this._sendingLink = true;
            try {
                sent = typeof ChatRoomSendWhisper === "function" ? ChatRoomSendWhisper(id, link)
                    : (ServerSend("ChatRoomChat", { Type: "Whisper", Content: link, Target: id }), true);
            } finally {
                this._sendingLink = false;
            }
            if (sent === true) return null;
            return sent === "target-gone" ? "They've left the room." : sent === "target-out-of-range" ? "They're out of whisper range." : "Couldn't send it.";
        },
    };

    /** Why a link couldn't be posted there now, if it couldn't, so nothing is uploaded or tried for it. */
    private cannotSend(to: number | "room"): string | null {
        if (!ServerPlayerIsInChatRoom()) return "You're not in a room.";
        // Both stop what's said in the room, and neither stops a whisper.
        if (to === "room") {
            const silenced = getModule<CollarModule>("CollarModule")?.silenced || getModule<StateModule>("StateModule")?.speechBlocked;
            return silenced ? "You can't speak right now, so nothing can be posted in the room." : null;
        }
        const target = ChatRoomCharacter.find(c => c.MemberNumber === to);
        if (!target) return "They've left the room.";
        // As the game's whisper decides it.
        const far = typeof ChatRoomMapViewIsActive === "function" && ChatRoomMapViewIsActive()
            && !ChatRoomMapViewCharacterOnWhisperRange(target) && !ChatRoomMapViewHasSuperPowers();
        return far ? "They're out of whisper range." : null;
    }

    /** What a selfie would send to `backend` (the main one if none is given), shown in full and sent nowhere: for checking a prompt without
     *  paying for a picture. Takes no photo, so it needs no camera. */
    PreviewPrompt(zone: PhotoZone = "body", backend: PhotoBackend = this.settings.backend): string {
        frameSelfie(zone);
        const values = promptValues(Player, this.describeOptions, zone);
        const check = contentCheck(Player);
        const job: PhotoJob = { memberNumber: Player.MemberNumber!, ...check, values, photo: new Blob(), zone };
        const section = (title: string, text: string) => `=== ${title} ===\n${text || "(empty)"}`;
        let sent: string;
        let length = "";
        try {
            const { prompt, avoid } = composePrompt(job, backend, { settings: this.settings, config: backendConfig(backend) });
            length = ` The prompt is ${prompt.length} characters, roughly ${Math.round(prompt.length / 4)} tokens.`;
            sent = [section("Prompt", prompt), section("Avoid / negative prompt", avoid)].join("\n\n");
        } catch (error) {
            sent = section("Not sent", error instanceof Error ? error.message : "something went wrong.");
        }
        return [
            `Backend: ${BACKENDS[backend].label}. Content level: ${CONTENT_LEVEL_NAMES[check.level]}${check.why ? ` (${check.why})` : ""}${check.barred ? `. Barred: ${check.barred}` : ""}.${length}`,
            sent,
            section("Description", values.description),
            section("Tags", values.tags),
            section("Body", values.body),
            section("Framing", values.frame),
            section("Scene", values.scene),
        ].join("\n\n");
    }

    /** The settings screen's test: a selfie to `backend` (the main one if none is given). Costs the same as a real photo. */
    TestSelfie(backend: PhotoBackend = this.settings.backend): Promise<Blob | null> {
        const camera = getModule<ItemUseModule>("ItemUseModule");
        frameSelfie();
        const job = this.createJob(Player, camera.RenderPhoto(Player), camera.RenderPhoto(Player, false));
        return this.delivery.send(job, backend);
    }
}

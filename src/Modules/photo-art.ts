import { BaseModule } from "base";
import { getModule } from "modules";
import { Subscreen } from "Settings/setting_definitions";
import { canLeaveForSettings, openLscgScreen, settingsLockReason } from "changelog/navigate";
import { PhotoAllowance, PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { answeredPhotoAccess, askPhotoAccess, forgetPhotoAccess, knownPhotoAccess } from "PhotoArt/access";
import { GuiPhotoArt } from "Settings/photoArt";
import { getCharacter, GetDelimitedList, hasRemotePermission, LSCG_SendLocal, REMOTE_LEVEL_LABELS, type RemoteAccessLevel, SendChat, sendLSCGCommand, settingsSave } from "../utils";
import { asOutfitShot, CONTENT_LEVEL_NAMES, contentCheck, ContentLevel, fillPrompt, forModeration, isRestrained, PromptValues, promptValues, youthWord, frameSelfie, DescribeOptions } from "PhotoArt/describe";
import { BACKENDS, cameraAngle, dataUrlToBlob, PhotoError, SELFIE_ANGLE, MIRROR_ANGLE } from "PhotoArt/providers";
import { asksToUnlock, backendConfig, backendDisabled, contentLimit, migrateShare, onSettingsChange, shareConfig, shareLocked, stopAskingToUnlock, unlockSecrets } from "PhotoArt/localConfig";
import { askPassphrase } from "PhotoArt/unlock";
import { afterLogin } from "changelog/updateToast";
import { backendList } from "PhotoArt/backendList";
import { fetchHistory, historyAvailable, removalAvailable, removeUpload, ShareLabels, shareConfigured, uploadPhoto } from "PhotoArt/share";
import { DEFAULT_HANDOFF_STYLE, HandOff, handOffPrompt, isChatGpt, MakeOption, PhotoAbout, PhotoEntry, photoPanel, PhotoSharer, shortForLink } from "PhotoArt/panel";
import type { ItemUseModule } from "./item-use";
import { ONE_CHARACTER, PERSPECTIVE_GUARD, QUALITY_GUARD, SELFIE_VIEWPOINT, styleHold } from "PhotoArt/quality";
import { ANATOMY_GUARD_DUO } from "PhotoArt/anatomy";
import { NOTES_LABEL, referenceFirst } from "PhotoArt/shot";
import { PartPose, PhotoZone, poseLabel, ZONE_NOUN } from "PhotoArt/framing";
import { indexedDbStore, SavedJob } from "PhotoArt/store";
import { Distance, DISTANCES, Duo, duoCaptions, duoDetails, duoPrompt, getDown } from "PhotoArt/duo";

export const DEFAULT_PHOTO_PROMPT = "Redraw the supplied reference as one finished, high-quality {{style}} illustration. "
    + "The character is a fictional adult.\n"
    + "{{frame}}\n"
    + "{{view}}\n"
    // What the reference decides, for the shot: one without the face doesn't ask for the face kept.
    + "{{fidelity}}\n"
    + `${referenceFirst()}\n`
    + "{{body}}\n"
    + "{{posing}}\n"
    + "{{selfie}}\n"
    // Every shot already names its camera angle, or has it fixed by a mirror or a view from behind: inviting another undoes it.
    + "Improve materials, textures, lighting, atmospheric depth and cinematic composition.\n"
    + "{{guards}}\n"
    + `${styleHold("{{style}}")}\n`
    + "Exactly one standalone image: no collage, no panels, no extra characters, no new text (keep what is printed on the clothing).\n"
    + `Pronouns: {{pronouns}}\n${NOTES_LABEL}: {{description}}\nPosition: {{pose}}\nSetting: {{background}}\n`
    + "Demeanour, shown in expression and body language: {{attitude}}";

/** Adds what's in the photo to a prompt the player wrote, since they can't know that in advance. Anything the prompt
 *  already places is left where they put it. */
function withDetails(template: string, tagged?: boolean): string {
    const has = (name: string) => template.includes(`{{${name}}}`);
    const wearing = has("description") || has("tags");
    if (tagged) {
        // {{tags}} carries the pose; a prompt that only has {{description}} needs it added.
        const posed = has("pose") || has("tags") || !wearing;
        const missing = [wearing ? "" : "tags", posed ? "" : "pose", ...["attitude", "background"].filter(n => !has(n))].filter(n => !!n);
        return [template, ...missing.map(n => `{{${n}}}`)].join(", ");
    }
    const lines = [
        wearing ? "" : `${NOTES_LABEL}: {{description}}`,
        has("pose") ? "" : "Position: {{pose}}",
        has("attitude") ? "" : "Demeanour: {{attitude}}",
        has("background") ? "" : "Setting: {{background}}",
        has("pronouns") ? "" : "Pronouns: {{pronouns}}",
    ].filter(l => !!l);
    const body = `${has("body") ? "" : "\n\n{{body}}"}${has("selfie") ? "" : "\n\n{{selfie}}"}${has("frame") ? "" : "\n\n{{frame}}"}${has("view") ? "" : "\n\n{{view}}"}`;
    return `${template}${body}${lines.length ? `\n\nFrom this photo:\n${referenceFirst()}\n${lines.join("\n")}` : ""}`;
}

/** What went to a backend, to read afterwards in the flyout: the prompt, what was kept out, and each one's own tags if two. */
function sentText(label: string, prompt: string, avoid: string, characters?: { prompt: string; avoid: string }[] | false): string {
    const section = (title: string, text: string) => `=== ${title} ===\n${text || "(none)"}`;
    return [
        `Sent to ${label}, with the photo.`,
        section("Prompt", prompt),
        section("Avoid", avoid),
        ...(characters || []).map((c, i) => section(`Character ${i + 1}`, `${c.prompt}\nAvoid: ${c.avoid || "(none)"}`)),
    ].join("\n\n");
}

/** How someone is named on a photo and in a list of people: "Nickname [Name]", or just the name when they have no other. */
const fullName = (C: Character) => {
    const nick = CharacterNickname(C);
    return nick === C.Name ? nick : `${nick} [${C.Name}]`;
};

/** What of a job is kept with its photo: all but the pictures, and the character it was built from. */
const savedJob = ({ memberNumber, level, why, barred, values, zone, duo }: PhotoJob): SavedJob =>
    ({ memberNumber, level, why, barred, values: { ...values }, zone, duo });

/** `what` is the themed thing found, or for another reason a whole sentence of its own. */
const barredReason = (what: string) => what.startsWith("Photolab ") ? what : `Photolab doesn't send photos with age-play or school themes (${what}).`;

const DEFAULT_TIMEOUT_MINUTES = 3;
/** After this many refusals in a row, a backend is left alone until reload, to spare the account. */
const MAX_REFUSALS = 3;

export interface PhotoJob {
    memberNumber: number;
    level: ContentLevel;
    /** What made it that level, to show the player. */
    why?: string;
    /** An item or room that means it may not be sent anywhere. */
    barred?: string;
    values: PromptValues;
    photo: Blob;
    /** The character alone on white, for backends that take a character reference. */
    character?: Blob;
    /** What it's a photo of. */
    zone?: PhotoZone;
    /** Makes the values again with a given pose, or a random one if none: for choosing the pose of the next rendering. */
    repose?: (pose?: PartPose) => PromptValues;
    /** A "selfie with": `values` is then you, and this is the other, whose number is `memberNumber`. */
    duo?: Duo;
}

/** A choice of who may send photos of you. "Friends" is stored as "Whitelist" with `friends` set (see PhotoArtPublicSettingsModel). */
export type PhotoLevel = PhotoAllowance | "Friends";

/** Who may send photos of you, from the most open to the most closed, as the settings list them: the remote access levels. */
export const PHOTO_LEVELS: readonly PhotoLevel[] = ["Public", "PublicExceptBlacklist", "Friends", "Dominants", "Whitelist", "Lovers", "Owner", "Nobody"];
export const PHOTO_LEVEL_LABELS: Record<PhotoLevel, string> = {
    ...(Object.fromEntries(PHOTO_LEVELS.filter(level => level !== "Nobody").map(level => [level, REMOTE_LEVEL_LABELS[level as RemoteAccessLevel]])) as Record<Exclude<PhotoLevel, "Nobody">, string>),
    Nobody: "Nobody but allowed members",
};

/** The choice as the settings show it. */
export const photoLevelChosen = (s: { allowance?: unknown; friends?: unknown }): PhotoLevel =>
    s.friends === true && photoLevelOf(s.allowance) === "Whitelist" ? "Friends" : photoLevelOf(s.allowance);

/** Stores a choice so that older versions, which read only `allowance`, never let in more than it says. */
export function choosePhotoLevel(s: { allowance?: PhotoAllowance; friends?: boolean }, level: PhotoLevel): void {
    s.allowance = level === "Friends" ? "Whitelist" : level;
    s.friends = level === "Friends" ? true : undefined;
}

/** The level someone picked, or "Nobody" for one that's missing or that this version doesn't know. "Friends" isn't one stored:
 *  sent that way by some other client, it's unknown, and nobody. */
export const photoLevelOf = (level: unknown): PhotoAllowance =>
    level !== "Friends" && PHOTO_LEVELS.includes(level as PhotoLevel) ? level as PhotoAllowance : "Nobody";

/** Member numbers from a list someone typed, or that came from their client: numbers only, whatever else is in it. */
export const memberIdsOf = (list: unknown): number[] =>
    typeof list === "string" ? GetDelimitedList(list).map(id => Math.trunc(+id)).filter(id => Number.isFinite(id) && id > 0) : [];

interface PhotoRules { allowance?: unknown; friends?: unknown; allowMembers?: unknown; blockMembers?: unknown }

/** Whether `member` may send photos of `wearer`, by `rules`, theirs: their blocked list keeps them out, the wearer's owner
 *  included; their allowed list lets them in; and otherwise they need BC's item permission and to be within the level picked.
 *  "ask" where only a friend list could say, which only the wearer's own game has. */
function photoDecision(wearer: Character, rules: PhotoRules | undefined, member: number, itemPermission: boolean): boolean | "ask" {
    if (memberIdsOf(rules?.blockMembers).includes(member)) return false;
    if (memberIdsOf(rules?.allowMembers).includes(member)) return true;
    if (!itemPermission) return false;
    const level = photoLevelOf(rules?.allowance);
    if (level !== "Nobody" && hasRemotePermission(wearer, level, member)) return true;
    return rules?.friends === true && level === "Whitelist" ? "ask" : false;
}

/** What of theirs an answer about photos of them holds for: when any of it changes, it's asked again. */
const rulesKey = (rules: PhotoRules | undefined) => JSON.stringify([rules?.allowance, rules?.friends, rules?.allowMembers, rules?.blockMembers]);

/** A local development build (`npm run watch` / `npm run dev`, served from localhost) may photograph and render anyone, to test
 *  with test characters: no one's photo permission is checked, and no one's game is asked. The define is false in every build
 *  CI makes, so this is dead code in a release; the localStorage opt-in of Utilities/dev.ts deliberately doesn't count.
 *  Items and rooms that bar photos still apply. */
const skipsPhotoPermissions = () => typeof LSCG_DEV !== "undefined" && !!LSCG_DEV;

/** Whether a photo of `target` may leave the game: yourself always; others only if they've allowed it. Without LSCG,
 *  or on a version without the setting, the answer is no. Where only their friend list could say, it's what their game
 *  answered when asked (see settlePhotoAccess), and no until it has. */
export function canSendPhotoOf(target: Character): boolean {
    if (target.IsPlayer() || skipsPhotoPermissions()) return true;
    const theirs = (target as OtherCharacter).LSCG?.PhotoArtModule;
    const decision = photoDecision(target, theirs, Player.MemberNumber!, ServerChatRoomGetAllowItem(Player, target));
    return decision === "ask" ? knownPhotoAccess(target.MemberNumber!, rulesKey(theirs)) ?? false : decision;
}

/** Whether `target`'s game is yet to say if you may send photos of them. */
export function photoAccessPending(target: Character): boolean {
    if (target.IsPlayer() || skipsPhotoPermissions()) return false;
    const theirs = (target as OtherCharacter).LSCG?.PhotoArtModule;
    return photoDecision(target, theirs, Player.MemberNumber!, ServerChatRoomGetAllowItem(Player, target)) === "ask"
        && knownPhotoAccess(target.MemberNumber!, rulesKey(theirs)) === undefined;
}

/** Whether you may send photos of `target`, asking their game first where only it can say. */
export function settlePhotoAccess(target: Character): Promise<boolean> {
    if (!photoAccessPending(target)) return Promise.resolve(canSendPhotoOf(target));
    return askPhotoAccess(target, rulesKey((target as OtherCharacter).LSCG?.PhotoArtModule));
}

/** Your own game's answer, when someone asks whether they may send photos of you: by your own settings, friend list included. */
export function photoAccessFor(sender: Character): boolean {
    const own = Player.LSCG?.PhotoArtModule as PhotoRules | undefined;
    const id = sender.MemberNumber ?? -1;
    const decision = photoDecision(Player, own, id, ServerChatRoomGetAllowItem(sender, Player));
    return decision === "ask" ? Player.FriendList?.includes(id) ?? false : decision;
}

export class PhotoArtModule extends BaseModule {
    /** What's being made right now, by backend: one request each at a time, but the backends don't wait for one another. */
    private readonly _running = new Map<PhotoBackend, AbortController>();
    /** Which of a photo's backends are waiting to be sent to, being sent to now, and what to say about it. */
    private readonly _makes = new WeakMap<PhotoEntry, { waiting: Set<PhotoBackend>; busy: Set<PhotoBackend>; notes: string[] }>();
    private readonly _picked = new WeakMap<PhotoEntry, PartPose>();
    private _refusals: Partial<Record<PhotoBackend, number>> = {};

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
        photoPanel.onRestore = entries => this.restored(entries);
        this.applyKeepPhotos();
        onSettingsChange(() => settingsSave());
        migrateShare();
        photoPanel.sharer = this.sharer;
        photoPanel.openSettings = () => this.openSettings();
        this.offerUnlock();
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

    /** Photos brought back from storage: those that kept what they were taken as can have more made from them again. Nothing is
     *  sent by itself, and whether it may go is checked when it's sent, by then in a room. Without the character it was built from,
     *  there's no picking another pose, and backends that take the character alone are shown the photo. */
    private restored(entries: PhotoEntry[]): void {
        if (!this.Enabled) return;
        for (const entry of entries) {
            if (!entry.job || entry.makes || entry.handOff) continue;
            const state = this.makesOf(entry);
            state.waiting.clear();
            state.notes = [];
            const job: PhotoJob = { ...entry.job, values: { ...entry.job.values }, photo: entry.photo };
            this.publish(entry, job);
            // A hand-off has buttons of its own rather than a row to tick.
            const targets = this.targets();
            const byHand = targets.find(id => !BACKENDS[id].generate && !this.cannotGo(job, id, targets[0]));
            if (byHand) photoPanel.update(entry, { handOff: this.handOff(job, byHand) });
        }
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
        this._running.forEach(running => running.abort());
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
            if (this.Enabled) this.offer(entry, job);
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
        }
    }

    /** The backend's own template if it has one, else the account's. The character is always stated to be an adult, and
     *  a prompt with words for a child is never sent. */
    private promptFor(job: PhotoJob, backend: PhotoBackend, angle = ""): string {
        const prompt = this.buildPrompt(job, backend, angle);
        // For OpenAI, by its API or in ChatGPT. Never for an exposed photo: that is not a picture of an outfit.
        const openAi = backend === "openai" || (backend === "manual" && isChatGpt(backendConfig("manual").url ?? ""));
        return forModeration(openAi && job.zone === "thighs" && job.level < ContentLevel.Exposed ? asOutfitShot(prompt) : prompt);
    }

    private buildPrompt(job: PhotoJob, backend: PhotoBackend, angle = ""): string {
        const s = this.settings;
        const written = backendConfig(backend).prompt || s.promptTemplate;
        // The service's own look, if it has one, instead of the account's.
        const ownStyle = backendConfig(backend).pictureStyle?.trim() || s.handOffStyle?.trim();
        const style = ownStyle || DEFAULT_HANDOFF_STYLE;
        const word = youthWord(`${written ?? ""}\n${style}`);
        if (word) throw new PhotoError(`Your prompt or picture style says "${word}". Photolab doesn't send words for children; take it out.`);
        const styled = (text: string) => text.replaceAll("{{style}}", style);
        const own = written && styled(written);
        const options = { style: ownStyle ?? "", keepDesign: s.keepDesign, keepBackground: s.keepBackground, creative: s.creative };
        if (job.duo && !BACKENDS[backend].tagged) {
            // Your own prompt is likely written for one, so it gets who's who added.
            const prompt = own ? `${own}\n\n${duoDetails(job.values, job.duo)}` : duoPrompt(options, job.values, job.duo);
            const filled = fillPrompt(prompt, { ...job.values, selfie: "", guards: job.values.guards.replace(ONE_CHARACTER, "") }).replace(/\n{3,}/g, "\n\n"); // that sentence is for one
            return /\badults?\b/i.test(filled) ? filled : `${filled}\nThe characters are adults.`;
        }
        if (backend === "manual" && !own)
            return handOffPrompt(options, job.values);
        let template = own && (s.addDetails ?? true) ? withDetails(own, BACKENDS[backend].tagged) : own || styled(DEFAULT_PHOTO_PROMPT);
        // Crafted names and descriptions are only in the long description; the tags cover the rest.
        if (backend === "novelai" && !job.duo && backendConfig(backend).mode === "text" && s.craftText && !template.includes("{{description}}"))
            template += ". In detail: {{description}}";
        // Neither is a selfie, mirror or not, nor a picture of one part of someone.
        if ((job.values.frame || job.duo) && BACKENDS[backend].tagged) template = template.replace("full body, ", "");
        if (angle && !template.includes("{{angle}}")) template = `{{angle}}, ${template}`;
        template = angle ? template.replaceAll("{{angle}}", angle) : template.replaceAll("{{angle}}, ", "").replaceAll("{{angle}}", "");
        let values = job.values;
        if (BACKENDS[backend].tagged) values = { ...values, attitude: values.mood };
        // Tags can't point at a picture, so a custom room is left out of them.
        if (BACKENDS[backend].tagged && values.customRoom)
            values = { ...values, background: "", scene: values.scene.replace(` The setting is the ${values.background}.`, "") };
        if (job.duo) {
            // The shared prompt keeps the style and setting; each one's own tags go separately.
            template = `duo, cowboy shot, ${template.replace("solo, ", "")}`;
            values = {
                ...values, guards: values.guards.replace(ONE_CHARACTER, ""), tags: "", held: "", attitude: "", pose: "", pronouns: "", description: "", body: "", selfie: "",
                scene: `A selfie of two adults, the one on the right ${DISTANCES[job.duo.distance].words}.`,
            };
        }
        // NovelAI's weighting syntax: how they're held is what gets lost first.
        if (backend === "novelai" && values.held) values = { ...values, tags: values.tags.replace(values.held, `1.2::${values.held} ::`) };
        const prompt = fillPrompt(template, values).replace(/\n{3,}/g, "\n\n").replace(/(, ){2,}/g, ", ").replace(/, $/, "").trim(); // empty values leave gaps
        // A prompt written without the guards still says it, for the models that draw a hand for someone else. Not for two in a picture.
        const single = job.duo || BACKENDS[backend].tagged || prompt.includes(ONE_CHARACTER) ? prompt : `${prompt}\n${ONE_CHARACTER}`;
        return BACKENDS[backend].statesAdult || /\badults?\b/i.test(single) ? single : `${single}\nThe character is an adult.`;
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
            if (this.Enabled) this.offer(entry, job);
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
        }
    }

    /** Why this photo may not be sent anywhere right now. Checked again at send time, since a card can be clicked later. */
    private blockedReason(job: PhotoJob): string | null {
        return this.whyNot(job.barred, [job.memberNumber]);
    }

    /** Why a photo with this in it may not leave the game now: an item or room that bars it, or someone in it who hasn't allowed it. */
    private whyNot(barred: string | undefined, who: number[]): string | null {
        if (barred) return barredReason(barred);
        if (!DialogCanTakePhotos()) return "This room doesn't allow photos.";
        for (const id of who) {
            const target = id === Player.MemberNumber ? Player : getCharacter(id);
            if (!target) return "They've left the room, so their photo can't be sent.";
            if (photoAccessPending(target)) {
                void settlePhotoAccess(target);
                return `Checking with ${CharacterNickname(target)}'s game whether photos of them may be sent. Try again in a moment.`;
            }
            if (!canSendPhotoOf(target)) return `${CharacterNickname(target)} doesn't allow photos of them to be sent outside the game.`;
        }
        return null;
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
            const why = this.whyNot(check.barred, check.who);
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
        toRoom: link => SendChat(link),
        toPerson: (id, link) => {
            // Older versions of the game have no function for it, and then it isn't shown to you as sent.
            const sent = typeof ChatRoomSendWhisper === "function" ? ChatRoomSendWhisper(id, link)
                : (ServerSend("ChatRoomChat", { Type: "Whisper", Content: link, Target: id }), true);
            if (sent === true) return null;
            return sent === "target-gone" ? "They've left the room." : sent === "target-out-of-range" ? "They're out of whisper range." : "Couldn't send it.";
        },
    };

    /** Where each photo may go: the main backend first, then the others in the list. */
    private targets(): PhotoBackend[] {
        return backendList(this.settings).filter(id => !backendDisabled(id));
    }

    /** Whether a photo waits for the player's say-so before it's sent there. A hand-off only readies a tab: nothing leaves. */
    private asks(id: PhotoBackend): boolean {
        return !!BACKENDS[id].generate && (!!this.settings.confirm || !!BACKENDS[id].alwaysAsk);
    }

    /** Why a photo can't go to this backend now, if it can't: it's over its limit, or it isn't set up. The main one is
     *  tried regardless, so its own error says what's missing. */
    private cannotGo(job: PhotoJob, id: PhotoBackend, main: PhotoBackend): string | null {
        const info = BACKENDS[id];
        if (job.level > contentLimit(id))
            return `This photo is "${CONTENT_LEVEL_NAMES[job.level]}"${job.why ? ` (${job.why})` : ""}, over its limit of "${CONTENT_LEVEL_NAMES[contentLimit(id)]}". `
                + "Raise \"Send up to\" on Photolab's Backend tab.";
        if (id !== main && !info.configured(backendConfig(id))) return "It isn't set up on Photolab's Backend tab.";
        return null;
    }

    /** What "Make a picture" lists: each backend in the list that makes pictures, ticked while it's waiting to be sent to, and
     *  greyed with why where this photo can't go. With none that can, the others that could are there to pick instead. */
    private makeRows(job: PhotoJob, waiting: PhotoBackend[], busy: PhotoBackend[] = []): MakeOption[] {
        const targets = this.targets();
        const rows: MakeOption[] = [];
        for (const id of targets) {
            const info = BACKENDS[id];
            if (!info.generate) continue;
            const why = this.cannotGo(job, id, targets[0]);
            rows.push(busy.includes(id) ? { id, label: info.label, checked: false, disabled: true, note: "Making one now" }
                : why ? { id, label: info.label, checked: false, disabled: true, note: why }
                : { id, label: info.label, checked: waiting.includes(id), note: info.alwaysAsk ? "Always asks first" : undefined });
        }
        if (!rows.some(r => !r.disabled)) {
            for (const id of Object.keys(BACKENDS) as PhotoBackend[]) {
                const info = BACKENDS[id];
                if (info.generate && !backendDisabled(id) && !targets.includes(id) && job.level <= contentLimit(id) && info.configured(backendConfig(id)))
                    rows.push({ id, label: info.label, checked: false });
            }
        }
        return rows;
    }

    /** Shows what's still to send, and what to do with the ones ticked. */
    private publish(entry: PhotoEntry, job: PhotoJob): void {
        const state = this.makesOf(entry);
        photoPanel.update(entry, {
            note: state.notes.join(" "),
            makes: this.makeRows(job, [...state.waiting], [...state.busy]),
            onMake: ids => { void this.deliverSome(entry, job, ids as PhotoBackend[]); },
            pose: this.poseChoice(entry, job),
        });
    }

    /** A way to pick the pose for the next rendering, where the photo has poses. */
    private poseChoice(entry: PhotoEntry, job: PhotoJob): PhotoEntry["pose"] {
        const poses = job.values.poses;
        if (!job.repose || !poses || poses.length < 2) return undefined;
        const picked = this._picked.get(entry);
        return {
            options: poses.map(poseLabel),
            selected: picked === undefined ? -1 : poses.findIndex(p => p.words === picked.words),
            pick: index => {
                const pose = index < 0 ? undefined : poses[index];
                if (pose) this._picked.set(entry, pose); else this._picked.delete(entry);
                job.values = job.repose!(pose);
                this.publish(entry, job);
            },
        };
    }

    private makesOf(entry: PhotoEntry) {
        let state = this._makes.get(entry);
        if (!state) this._makes.set(entry, state = { waiting: new Set(), busy: new Set(), notes: [] });
        return state;
    }

    private offer(entry: PhotoEntry, job: PhotoJob): void {
        // Where only their game can say, it's asked, and this waits for it (or a few seconds, which is no) before going on.
        const target = getCharacter(job.memberNumber);
        if (target && photoAccessPending(target)) {
            photoPanel.update(entry, { note: `Checking with ${CharacterNickname(target)}'s game whether photos of them may be sent…` });
            void settlePhotoAccess(target).then(() => this.offer(entry, job));
            return;
        }
        const blocked = this.blockedReason(job);
        if (blocked) return photoPanel.update(entry, { note: blocked });

        const targets = this.targets();
        const notes: string[] = [];
        const going: PhotoBackend[] = [];
        for (const id of targets) {
            const label = BACKENDS[id].label;
            const why = this.cannotGo(job, id, targets[0]);
            if (why) notes.push(`Not sent to ${label}: ${job.level > contentLimit(id) ? "over its limit" : "it isn't set up"}.`);
            else going.push(id);
        }

        const asked = going.filter(id => this.asks(id));
        const lead = asked.length ? [...notes, `Not sent yet (${CONTENT_LEVEL_NAMES[job.level]}${job.why ? `: ${job.why}` : ""}).`] : notes;
        const state = this.makesOf(entry);
        state.waiting = new Set(asked);
        state.notes = lead;
        this.publish(entry, job);
        const now = going.filter(id => !asked.includes(id));
        if (now.length) void this.deliverSome(entry, job, now, true);
    }

    /** Sends to all of `ids` at once: they're separate services, so none needs to wait for another, and each has a
     *  place held for it in the flyout until it answers. Says how each went. One that failed and may be tried again goes
     *  back to waiting. `keepNotes` is for the first send, which follows what was said about the ones not sent. */
    private async deliverSome(entry: PhotoEntry, job: PhotoJob, ids: PhotoBackend[], keepNotes = false): Promise<void> {
        const state = this.makesOf(entry);
        const fresh = ids.filter(id => !state.busy.has(id)); // one already on its way isn't asked twice
        if (!fresh.length) return;
        if (!keepNotes && !state.busy.size) state.notes = [];
        fresh.forEach(id => { state.busy.add(id); state.waiting.delete(id); });
        this.publish(entry, job);
        await Promise.all(fresh.map(async id => {
            const result = await this.deliver(entry, job, id);
            state.busy.delete(id);
            if (result.message) state.notes.push(result.message);
            if (result.retry) state.waiting.add(id);
            this.publish(entry, job);
        }));
    }

    /** Sends the photo, or readies it for hand-off, and shows what comes back in the flyout. Says what happened, and whether
     *  it's worth another go, but leaves the note to the caller. */
    private async deliver(entry: PhotoEntry, job: PhotoJob, backend: PhotoBackend): Promise<{ message: string; retry: boolean }> {
        const info = BACKENDS[backend];
        try {
            const blocked = this.blockedReason(job);
            if (blocked) return { message: blocked, retry: false };
            if (!info.generate) {
                photoPanel.update(entry, { note: "", handOff: this.handOff(job, backend) });
                return { message: "", retry: false };
            }
            let sent: string | undefined;
            let reference: Blob | undefined;
            const rank = backendList(this.settings).indexOf(backend); // where its rendering sits: the order they're listed in, not the order they answer
            const stop = photoPanel.pending(entry, info.label, rank);
            let image: Blob | null;
            try {
                image = await this.send(job, backend, text => {
                    sent = text;
                    photoPanel.update(entry, { sent });
                }, shown => { reference = shown; });
            } finally {
                stop();
            }
            // Into the photo's own slot, so the two stay together.
            if (image) photoPanel.add(image, `Your rendering from ${info.label}`, entry, undefined, sent, info.label, reference, rank);
            // A picture shows up, with where it's from on hover. Only a send with nothing coming back needs saying.
            return { message: image ? "" : `Sent to ${info.label}.`, retry: false };
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
            const refused = error instanceof PhotoError && error.refused;
            return { message: `Photolab: ${error instanceof Error ? error.message : "something went wrong."}`, retry: !refused };
        }
    }

    private handOff(job: PhotoJob, backend: PhotoBackend): HandOff {
        const link = backendConfig(backend).url ?? "";
        const prompt = this.promptFor(job, backend);
        // General advice a link can do without, least missed first. What says who they are and how it's framed stays.
        const style = backendConfig(backend).pictureStyle?.trim() || this.settings.handOffStyle?.trim() || DEFAULT_HANDOFF_STYLE;
        // The guards one at a time, quality (the last) first. The one character rule stays: nothing else says it.
        // Each also without the words on selfies, which the built-in prompt leaves out of other pictures.
        const guards = job.values.guards.split("\n").filter(line => line && line !== ONE_CHARACTER);
        const spare = [styleHold(style), ...(job.duo ? [QUALITY_GUARD, PERSPECTIVE_GUARD, ANATOMY_GUARD_DUO]
            : [...guards.slice(-1), ...guards.slice(0, -1), job.values.posing])]
            .flatMap(block => [block, block.replace(SELFIE_VIEWPOINT, "")]);
        return {
            prompt,
            linkPrompt: shortForLink(link, prompt, spare.map(forModeration)),
            link,
            fill: this.settings.fillChat ?? true,
            warning: job.level === ContentLevel.Exposed && isChatGpt(link)
                ? "This photo is \"exposed\". ChatGPT is likely to refuse it, and repeats may count against your account." : undefined,
            blocked: () => this.blockedReason(job),
        };
    }

    /** The prompt and what to keep out of the picture, as they're sent to the backend. */
    private compose(job: PhotoJob, backend: PhotoBackend): { prompt: string; avoid: string } {
        const config = backendConfig(backend);
        // A redraw paints over the photo, so it can't change where the camera is.
        // A close shot's framing fixes where the camera is ("from below" for feet): a random angle added to it, or a
        // three-quarter view, pulls the whole figure back into the picture.
        const angle = backend === "novelai" && (job.duo || config.mode !== "redraw")
            ? job.values.selfie || job.duo ? job.values.mirror ? MIRROR_ANGLE : SELFIE_ANGLE : job.values.frame ? undefined : cameraAngle(config.angle) : undefined;
        return {
            prompt: this.promptFor(job, backend, angle?.tags),
            // With two, what to keep out differs between them.
            avoid: job.duo ? angle?.avoid ?? "" : [job.values.avoid, BACKENDS[backend].tagged ? job.values.covers : "", angle?.avoid].filter(v => !!v).join(", "),
        };
    }

    /** What a selfie would send to `backend` (the main one if none is given), shown in full and sent nowhere: for checking a prompt without
     *  paying for a picture. Takes no photo, so it needs no camera. */
    PreviewPrompt(zone: PhotoZone = "body", backend: PhotoBackend = this.settings.backend): string {
        frameSelfie(zone);
        const values = promptValues(Player, this.describeOptions, zone);
        const check = contentCheck(Player);
        const job: PhotoJob = { memberNumber: Player.MemberNumber!, ...check, values, photo: new Blob() };
        const section = (title: string, text: string) => `=== ${title} ===\n${text || "(empty)"}`;
        let sent: string;
        let length = "";
        try {
            const { prompt, avoid } = this.compose(job, backend);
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

    /** The one path to a backend: nothing over its content limit, one request at a time, no automatic retries. */
    async send(job: PhotoJob, backend: PhotoBackend, onStart?: (sent: string) => void, onReference?: (image: Blob) => void): Promise<Blob | null> {
        const info = BACKENDS[backend];
        if (!info.generate) throw new PhotoError(`${info.label} doesn't send anything itself.`);
        if (job.barred) throw new PhotoError(barredReason(job.barred));
        if (job.level > contentLimit(backend))
            throw new PhotoError(`This photo is "${CONTENT_LEVEL_NAMES[job.level]}", over the limit set for ${info.label}.`);
        if ((this._refusals[backend] ?? 0) >= MAX_REFUSALS)
            throw new PhotoError(`${info.label} refused ${MAX_REFUSALS} pictures in a row, so it's paused until you reload.`);
        if (this._running.has(backend)) throw new PhotoError(`Still working on the last photo for ${info.label}.`);

        const running = new AbortController();
        this._running.set(backend, running);
        const wait = Number(backendConfig(backend).timeout);
        const timeout = setTimeout(() => running.abort(), (wait > 0 && wait <= 60 ? wait : DEFAULT_TIMEOUT_MINUTES) * 60_000);
        try {
            const config = backendConfig(backend);
            const { prompt, avoid } = this.compose(job, backend);
            const characters = job.duo && duoCaptions(job.values, job.duo);
            onStart?.(sentText(info.label, prompt, [avoid, config.negative].filter(v => !!v).join(", "), characters));
            const image = await info.generate({
                prompt,
                photo: job.photo,
                character: job.character,
                zone: job.zone,
                onReference,
                avoid,
                characters,
            }, config, running.signal);
            this._refusals[backend] = 0;
            return image;
        } catch (error) {
            if (error instanceof PhotoError && error.refused) this._refusals[backend] = (this._refusals[backend] ?? 0) + 1;
            throw error;
        } finally {
            clearTimeout(timeout);
            this._running.delete(backend);
        }
    }

    /** The settings screen's test: a selfie to `backend` (the main one if none is given). Costs the same as a real photo. */
    TestSelfie(backend: PhotoBackend = this.settings.backend): Promise<Blob | null> {
        const camera = getModule<ItemUseModule>("ItemUseModule");
        frameSelfie();
        const job = this.createJob(Player, camera.RenderPhoto(Player), camera.RenderPhoto(Player, false));
        return this.send(job, backend);
    }
}

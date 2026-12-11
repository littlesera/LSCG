import { BaseModule } from "base";
import { getModule } from "modules";
import { Subscreen } from "Settings/setting_definitions";
import { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { GuiPhotoArt } from "Settings/photoArt";
import { getCharacter, hasRemotePermission, LSCG_SendLocal, SendChat } from "../utils";
import { CONTENT_LEVEL_NAMES, contentCheck, ContentLevel, fillPrompt, PromptValues, promptValues, youthWord, frameSelfie } from "PhotoArt/describe";
import { BACKENDS, cameraAngle, dataUrlToBlob, PhotoError, SELFIE_ANGLE, MIRROR_ANGLE } from "PhotoArt/providers";
import { backendConfig, contentLimit, shareConfig } from "PhotoArt/localConfig";
import { fetchHistory, ShareLabels, shareConfigured, uploadPhoto } from "PhotoArt/share";
import { DEFAULT_HANDOFF_STYLE, HandOff, handOffPrompt, isChatGpt, PhotoAbout, PhotoEntry, photoPanel, PhotoSharer } from "PhotoArt/panel";
import type { ItemUseModule } from "./item-use";
import { styleHold } from "PhotoArt/quality";
import { PhotoZone, ZONE_NOUN } from "PhotoArt/framing";
import { indexedDbStore } from "PhotoArt/store";
import { Distance, DISTANCES, Duo, duoCaptions, duoDetails, duoPrompt } from "PhotoArt/duo";

export const DEFAULT_PHOTO_PROMPT = "Redraw the supplied reference as one finished, high-quality {{style}} illustration. "
    + "The character is a fictional adult.\n"
    + "{{frame}}\n"
    + "{{view}}\n"
    + "Treat the reference as authoritative for who the character is and what they wear: keep the same face, hairstyle, hair colour, eye colour, skin tone, distinctive features, "
    + "proportions, clothing, accessories, gear and colours. Do not redesign, replace, omit or add details. "
    + "Every print, logo, lettering and rip stays on the same garment, in the same place, as shown.\n"
    + "{{body}}\n"
    + "{{posing}}\n"
    + "{{selfie}}\n"
    + "Improve materials, textures, lighting, atmospheric depth and cinematic composition. "
    + "A new camera angle is welcome if the character stays clearly recognisable.\n"
    + "{{guards}}\n"
    + `${styleHold("{{style}}")}\n`
    + "Exactly one standalone image: no collage, no panels, no extra characters, no new text (keep what is printed on the clothing).\n"
    + "Pronouns: {{pronouns}}\nCharacter: {{description}}\nPosition: {{pose}}\nSetting: {{background}}\n"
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
        wearing ? "" : "Character: {{description}}",
        has("pose") ? "" : "Position: {{pose}}",
        has("attitude") ? "" : "Demeanour: {{attitude}}",
        has("background") ? "" : "Setting: {{background}}",
        has("pronouns") ? "" : "Pronouns: {{pronouns}}",
    ].filter(l => !!l);
    const body = `${has("body") ? "" : "\n\n{{body}}"}${has("selfie") ? "" : "\n\n{{selfie}}"}${has("frame") ? "" : "\n\n{{frame}}"}${has("view") ? "" : "\n\n{{view}}"}`;
    return `${template}${body}${lines.length ? `\n\nFrom this photo:\n${lines.join("\n")}` : ""}`;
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

const barredReason = (what: string) => `Photolab doesn't send photos with age-play or school themes (${what}).`;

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
    /** A "selfie with": `values` is then you, and this is the other, whose number is `memberNumber`. */
    duo?: Duo;
}

/** Whether a photo of `target` may leave the game: yourself always; others only if they've allowed it. Without LSCG,
 *  or on a version without the setting, the answer is no. */
export function canSendPhotoOf(target: Character): boolean {
    if (target.IsPlayer()) return true;
    const other = target as OtherCharacter;
    if (!ServerChatRoomGetAllowItem(Player, other)) return false;
    const level = other.LSCG?.PhotoArtModule?.allowance ?? "Nobody";
    return level !== "Nobody" && hasRemotePermission(other, level, Player.MemberNumber!);
}

export class PhotoArtModule extends BaseModule {
    private _running: AbortController | null = null;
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
            keepPhotos: true,
            autoShare: false,
        };
    }

    load(): void {
        this.applyKeepPhotos();
        photoPanel.sharer = this.sharer;
    }

    /** Keeps the flyout's photos in this browser's storage while that's on, brings back the ones from before, and forgets them
     *  all once it's off. Each account has its own. */
    applyKeepPhotos(): void {
        const store = this.settings.keepPhotos ?? true ? indexedDbStore(`LSCG_${Player.MemberNumber}_Photos`) : null;
        void photoPanel.keep(store);
    }

    safeword(): void {
        this._running?.abort();
    }

    unload(): void {
        photoPanel.sharer = null;
        photoPanel.close();
        this._running?.abort();
    }

    createJob(C: Character, photoDataUrl: string, characterDataUrl?: string, zone: PhotoZone = "body"): PhotoJob {
        return {
            memberNumber: C.MemberNumber!,
            ...contentCheck(C),
            values: promptValues(C, this.settings.craftText, zone),
            photo: dataUrlToBlob(photoDataUrl),
            character: characterDataUrl ? dataUrlToBlob(characterDataUrl) : undefined,
        };
    }

    /** Both are in it, so the stricter of the two decides what may be done with it. */
    createDuoJob(other: Character, photoDataUrl: string, distance: Distance): PhotoJob {
        const mine = contentCheck(Player);
        const theirs = contentCheck(other);
        const higher = theirs.level > mine.level ? theirs : mine;
        return {
            memberNumber: other.MemberNumber!,
            level: higher.level,
            why: higher.why,
            barred: mine.barred ?? theirs.barred,
            values: promptValues(Player, this.settings.craftText),
            photo: dataUrlToBlob(photoDataUrl),
            duo: { values: promptValues(other, this.settings.craftText), distance },
        };
    }

    OnSelfieWith(other: Character, photoDataUrl: string, distance: Distance): void {
        try {
            const photo = dataUrlToBlob(photoDataUrl);
            if (!photo.size) {
                LSCG_SendLocal("The picture came out empty. Take it again.");
                return;
            }
            const entry = photoPanel.add(photo, `Selfie with ${CharacterNickname(other)}`, undefined, this.duoAbout(other, `Selfie with ${CharacterNickname(other)}`));
            if (this.Enabled) this.offer(entry, this.createDuoJob(other, photoDataUrl, distance), this.settings.backend);
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
        }
    }

    /** The backend's own template if it has one, else the account's. The character is always stated to be an adult, and
     *  a prompt with words for a child is never sent. */
    private promptFor(job: PhotoJob, backend: PhotoBackend, angle = ""): string {
        const s = this.settings;
        const written = backendConfig(backend).prompt || s.promptTemplate;
        const style = s.handOffStyle?.trim() || DEFAULT_HANDOFF_STYLE;
        const word = youthWord(`${written ?? ""}\n${style}`);
        if (word) throw new PhotoError(`Your prompt or picture style says "${word}". Photolab doesn't send words for children; take it out.`);
        const styled = (text: string) => text.replaceAll("{{style}}", style);
        const own = written && styled(written);
        const options = { style: s.handOffStyle, keepDesign: s.keepDesign, keepBackground: s.keepBackground, creative: s.creative };
        if (job.duo && !BACKENDS[backend].tagged) {
            // Your own prompt is likely written for one, so it gets who's who added.
            const prompt = own ? `${own}\n\n${duoDetails(job.values, job.duo)}` : duoPrompt(options, job.values, job.duo);
            const filled = fillPrompt(prompt, { ...job.values, selfie: "" }).replace(/\n{3,}/g, "\n\n"); // that sentence is for one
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
        if (job.duo) {
            // The shared prompt keeps the style and setting; each one's own tags go separately.
            template = `duo, cowboy shot, ${template.replace("solo, ", "")}`;
            values = {
                ...values, tags: "", held: "", attitude: "", pose: "", pronouns: "", description: "", body: "", selfie: "",
                scene: `A selfie of two adults, the one on the right ${DISTANCES[job.duo.distance].words}.`,
            };
        }
        // NovelAI's weighting syntax: how they're held is what gets lost first.
        if (backend === "novelai" && values.held) values = { ...values, tags: values.tags.replace(values.held, `1.2::${values.held} ::`) };
        const prompt = fillPrompt(template, values).replace(/\n{3,}/g, "\n\n").replace(/(, ){2,}/g, ", ").replace(/, $/, "").trim(); // empty values leave gaps
        return BACKENDS[backend].statesAdult || /\badults?\b/i.test(prompt) ? prompt : `${prompt}\nThe character is an adult.`;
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
            const entry = photoPanel.add(photo, title, undefined, this.about(C, zone, title));
            if (this.Enabled) this.offer(entry, this.createJob(C, photoDataUrl, characterDataUrl, zone), this.settings.backend);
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
            if (!canSendPhotoOf(target)) return `${CharacterNickname(target)} doesn't allow photos of them to be sent outside the game.`;
        }
        return null;
    }

    private labelsOf(title: string, subjects: string[], type: string): ShareLabels {
        return { title, subjects, type, room: ChatRoomData?.Name ?? "", date: Date.now() };
    }

    /** What a photo of one person is, kept with it for uploading. */
    private about(C: Character, zone: PhotoZone, title: string): PhotoAbout {
        const { level, why, barred } = contentCheck(C);
        return { check: { level, why, barred, who: [C.MemberNumber!] }, labels: this.labelsOf(title, [CharacterNickname(C)], ZONE_NOUN[zone]) };
    }

    /** The same for a selfie with someone: the stricter of the two decides. */
    private duoAbout(other: Character, title: string): PhotoAbout {
        const mine = contentCheck(Player);
        const theirs = contentCheck(other);
        const higher = theirs.level > mine.level ? theirs : mine;
        return {
            check: { level: higher.level, why: higher.why, barred: mine.barred ?? theirs.barred, who: [other.MemberNumber!] },
            labels: this.labelsOf(title, [CharacterNickname(Player), CharacterNickname(other)], "selfie"),
        };
    }

    /** What the flyout may do about sharing: the host, the room, and who's allowed what are all decided here. */
    private readonly sharer: PhotoSharer = {
        ready: () => shareConfigured(shareConfig()),
        auto: () => this.settings.autoShare ?? false,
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
        hasHistory: () => !!shareConfig().historyUrl?.trim(),
        history: () => fetchHistory(shareConfig()),
        people: () => ChatRoomCharacter.filter(c => !c.IsPlayer()).map(c => ({ id: c.MemberNumber!, name: CharacterNickname(c) })),
        toRoom: link => SendChat(link),
        toPerson: (id, link) => {
            // Older versions of the game have no function for it, and then it isn't shown to you as sent.
            const sent = typeof ChatRoomSendWhisper === "function" ? ChatRoomSendWhisper(id, link)
                : (ServerSend("ChatRoomChat", { Type: "Whisper", Content: link, Target: id }), true);
            if (sent === true) return null;
            return sent === "target-gone" ? "They've left the room." : sent === "target-out-of-range" ? "They're out of whisper range." : "Couldn't send it.";
        },
    };

    private offer(entry: PhotoEntry, job: PhotoJob, backend: PhotoBackend): void {
        const info = BACKENDS[backend];
        const blocked = this.blockedReason(job);
        const action = (label: string, id: PhotoBackend) => ({ label, run: () => { void this.deliver(entry, job, id); } });
        if (blocked) {
            photoPanel.update(entry, { note: blocked });
        } else if (job.level > contentLimit(backend)) {
            const others = (Object.keys(BACKENDS) as PhotoBackend[])
                .filter(id => id !== backend && job.level <= contentLimit(id) && BACKENDS[id].configured(backendConfig(id)));
            photoPanel.update(entry, {
                note: `Not sent to ${info.label}: this photo is "${CONTENT_LEVEL_NAMES[job.level]}"${job.why ? ` (${job.why})` : ""}, `
                    + `over its limit of "${CONTENT_LEVEL_NAMES[contentLimit(backend)]}". The limit is "Send up to" on Photolab's Backend tab.`,
                actions: others.map(id => action(`Use ${BACKENDS[id].label}`, id)),
            });
        } else if (info.generate && (this.settings.confirm || info.alwaysAsk)) {
            photoPanel.update(entry, {
                note: `Not sent yet (${CONTENT_LEVEL_NAMES[job.level]}${job.why ? `: ${job.why}` : ""}).`,
                actions: [action(`Send to ${info.label}`, backend)],
            });
        } else {
            void this.deliver(entry, job, backend);
        }
    }

    /** Sends the photo, or readies it for hand-off, and shows what comes back in the flyout. */
    private async deliver(entry: PhotoEntry, job: PhotoJob, backend: PhotoBackend): Promise<void> {
        const info = BACKENDS[backend];
        try {
            const blocked = this.blockedReason(job);
            if (blocked) {
                photoPanel.update(entry, { note: blocked, actions: [] });
            } else if (!info.generate) {
                photoPanel.update(entry, { note: "", actions: [], handOff: this.handOff(job, backend) });
            } else {
                let sent: string | undefined;
                const image = await this.send(job, backend, text => {
                    sent = text;
                    photoPanel.update(entry, { note: `Sending to ${info.label}…`, actions: [], sent });
                });
                photoPanel.update(entry, { note: `Sent to ${info.label}.` });
                // Into the photo's own slot, so the two stay together.
                if (image) photoPanel.add(image, `Your picture from ${info.label}`, entry);
            }
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
            const refused = error instanceof PhotoError && error.refused;
            photoPanel.update(entry, {
                note: `Photolab: ${error instanceof Error ? error.message : "something went wrong."}`,
                actions: refused ? [] : [{ label: `Send to ${info.label}`, run: () => { void this.deliver(entry, job, backend); } }],
            });
        }
    }

    private handOff(job: PhotoJob, backend: PhotoBackend): HandOff {
        const link = backendConfig(backend).url ?? "";
        return {
            prompt: this.promptFor(job, backend),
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
        const angle = backend === "novelai" && (job.duo || config.mode !== "redraw")
            ? job.values.selfie || job.duo ? job.values.mirror ? MIRROR_ANGLE : SELFIE_ANGLE : cameraAngle(config.angle) : undefined;
        return {
            prompt: this.promptFor(job, backend, angle?.tags),
            // With two, what to keep out differs between them.
            avoid: job.duo ? angle?.avoid ?? "" : [job.values.avoid, angle?.avoid].filter(v => !!v).join(", "),
        };
    }

    /** What a selfie would send to the chosen backend, shown in full and sent nowhere: for checking a prompt without
     *  paying for a picture. Takes no photo, so it needs no camera. */
    PreviewPrompt(zone: PhotoZone = "body"): string {
        const backend = this.settings.backend;
        frameSelfie(zone);
        const values = promptValues(Player, this.settings.craftText, zone);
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
    async send(job: PhotoJob, backend: PhotoBackend, onStart?: (sent: string) => void): Promise<Blob | null> {
        const info = BACKENDS[backend];
        if (!info.generate) throw new PhotoError(`${info.label} doesn't send anything itself.`);
        if (job.barred) throw new PhotoError(barredReason(job.barred));
        if (job.level > contentLimit(backend))
            throw new PhotoError(`This photo is "${CONTENT_LEVEL_NAMES[job.level]}", over the limit set for ${info.label}.`);
        if ((this._refusals[backend] ?? 0) >= MAX_REFUSALS)
            throw new PhotoError(`${info.label} refused ${MAX_REFUSALS} pictures in a row, so it's paused until you reload.`);
        if (this._running) throw new PhotoError("Still working on the last photo.");

        const running = this._running = new AbortController();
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
            this._running = null;
        }
    }

    /** The settings screen's test: a selfie to the chosen backend. Costs the same as a real photo. */
    TestSelfie(): Promise<Blob | null> {
        const camera = getModule<ItemUseModule>("ItemUseModule");
        frameSelfie();
        const job = this.createJob(Player, camera.RenderPhoto(Player), camera.RenderPhoto(Player, false));
        return this.send(job, this.settings.backend);
    }
}

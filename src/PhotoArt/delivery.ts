import { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { CONTENT_LEVEL_NAMES, ContentLevel, forModeration, PromptValues } from "PhotoArt/describe";
import { BACKENDS, PhotoError } from "PhotoArt/providers";
import { backendConfig } from "PhotoArt/localConfig";
import { asksFirst, cannotGo, cannotGoShort, cannotGoText, contentLimit, otherBackends, suiteBackends, targetsOf } from "PhotoArt/backendStatus";
import { HandOff, MakeOption, PhotoEntry, photoPanel, RenderKind, shortForLink } from "PhotoArt/panel";
import { backendList } from "PhotoArt/backendList";
import { getCharacter, settingsSave } from "../utils";
import { DEFAULT_HANDOFF_STYLE, ONE_CHARACTER, PERSPECTIVE_GUARD, QUALITY_GUARD, SELFIE_VIEWPOINT, styleHold } from "PhotoArt/quality";
import { composePrompt, isChatGpt } from "PhotoArt/prompt";
import { ANATOMY_GUARD_DUO } from "PhotoArt/anatomy";
import { PartPose, PHOTO_ZONES, PhotoZone, poseLabel, ZONE_CHOICE, ZONE_NOUN } from "PhotoArt/framing";
import { Duo, duoCaptions } from "PhotoArt/duo";
import { barredReason, photoAccessPending, settlePhotoAccess, whyNot } from "PhotoArt/permission";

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

/** A photo suite: what the one picture was taken as for each part, what's ticked, and the run that's going, if one is. */
interface Suite {
    jobs: Partial<Record<PhotoZone, PhotoJob>>;
    backend?: PhotoBackend;
    ticked: Set<PhotoZone>;
    /** Why a part didn't go, last time it was tried. */
    failed: Map<PhotoZone, string>;
    run?: { at: number; of: number; zone: PhotoZone; stopped: boolean };
}

/** What a suite's picture of a part is called: the whole body is told apart from the photo it was made from. */
const suiteType = (zone: PhotoZone): string => zone === "body" ? "full body photo" : ZONE_NOUN[zone];

/** Sending photos to backends, and what's said about it in the flyout: what's running, what's been refused, and whether a photo
 *  may go at all. */
export class PhotoDelivery {
    /** What's being made right now, by backend: one request each at a time, but the backends don't wait for one another. */
    private readonly _running = new Map<PhotoBackend, AbortController>();
    private _refusals: Partial<Record<PhotoBackend, number>> = {};
    private readonly _suites = new WeakMap<PhotoEntry, Suite>();
    private readonly _suiteRuns = new Set<NonNullable<Suite["run"]>>();
    /** Which of a photo's backends are waiting to be sent to, being sent to now, and what to say about it. */
    private readonly _makes = new WeakMap<PhotoEntry, { waiting: Set<PhotoBackend>; busy: Set<PhotoBackend>; notes: string[] }>();
    private readonly _picked = new WeakMap<PhotoEntry, PartPose>();

    constructor(private readonly settings: () => PhotoArtSettingsModel) {}

    /** Called on a safeword: whatever is being made is given up on. */
    stopAll(): void {
        this._suiteRuns.forEach(run => { run.stopped = true; });
        this._running.forEach(running => running.abort());
    }

    /** Why this photo may not be sent anywhere right now. Checked again at send time, since a card can be clicked later. */
    blockedReason(job: PhotoJob): string | null {
        return whyNot(job.barred, [job.memberNumber]);
    }

    handOff(job: PhotoJob, backend: PhotoBackend): HandOff {
        const link = backendConfig(backend).url ?? "";
        const { prompt } = this.compose(job, backend);
        // General advice a link can do without, least missed first. What says who they are and how it's framed stays.
        const style = backendConfig(backend).pictureStyle?.trim() || this.settings().handOffStyle?.trim() || DEFAULT_HANDOFF_STYLE;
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
            fill: this.settings().fillChat ?? true,
            warning: job.level === ContentLevel.Exposed && isChatGpt(link)
                ? "This photo is \"exposed\". ChatGPT is likely to refuse it, and repeats may count against your account." : undefined,
            blocked: () => this.blockedReason(job),
        };
    }

    /** The prompt and what to keep out of the picture, as they're sent to the backend. */
    private compose(job: PhotoJob, backend: PhotoBackend): { prompt: string; avoid: string } {
        return composePrompt(job, backend, { settings: this.settings(), config: backendConfig(backend) });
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

    /** Photos brought back from storage: those that kept what they were taken as can have more made from them again. Nothing is
     *  sent by itself, and whether it may go is checked when it's sent, by then in a room. Without the character it was built from,
     *  there's no picking another pose, and backends that take the character alone are shown the photo. */
    restore(entries: PhotoEntry[]): void {
        for (const entry of entries) {
            if (entry.suiteJobs && !entry.suite) {
                const jobs = Object.fromEntries(Object.entries(entry.suiteJobs).map(([zone, saved]) => [zone, { ...saved, values: { ...saved.values }, photo: entry.photo }]));
                this.newSuite(entry, jobs);
                this.publishSuite(entry);
                continue;
            }
            if (!entry.job || entry.makes || entry.handOff) continue;
            const state = this.makesOf(entry);
            state.waiting.clear();
            state.notes = [];
            const job: PhotoJob = { ...entry.job, values: { ...entry.job.values }, photo: entry.photo };
            this.publish(entry, job);
            // A hand-off has buttons of its own rather than a row to tick.
            const targets = targetsOf(this.settings());
            const byHand = targets.find(id => !BACKENDS[id].generate && !cannotGo(job.level, id, targets[0]));
            if (byHand) photoPanel.update(entry, { handOff: this.handOff(job, byHand) });
        }
    }

    /** Starts a suite for a photo just taken, opening its choices in "Make a rendering". */
    startSuite(entry: PhotoEntry, jobs: Suite["jobs"]): void {
        this.newSuite(entry, jobs);
        this.publishSuite(entry, true);
    }

    private newSuite(entry: PhotoEntry, jobs: Suite["jobs"]): void {
        // What's been made of this photo already, before a reload, isn't ticked again: that would pay for it twice.
        const ticked = (this.settings().suiteZones ?? []).filter(zone => !entry.renders.some(render => render.type === suiteType(zone)));
        this._suites.set(entry, { jobs, backend: this.settings().suiteBackend, ticked: new Set(ticked), failed: new Map() });
    }

    /** Why one part of a suite can't go to this backend, briefly, for its row. */
    private suiteBlock(job: PhotoJob, backend: PhotoBackend): string | undefined {
        if (job.barred) return "Can't be sent";
        return job.level > contentLimit(backend) ? `Over its limit (${CONTENT_LEVEL_NAMES[job.level]})` : undefined;
    }

    /** Shows a suite's choices in "Make a rendering", opening it for a new one. */
    private publishSuite(entry: PhotoEntry, open = false): void {
        const suite = this._suites.get(entry);
        if (!suite) return;
        const job = suite.jobs.body!;
        const target = getCharacter(job.memberNumber);
        if (target && photoAccessPending(target)) {
            photoPanel.update(entry, { note: `Checking with ${CharacterNickname(target)}'s game whether photos of them may be sent…` });
            void settlePhotoAccess(target).then(() => this.publishSuite(entry, open));
            return;
        }
        const backends = suiteBackends(this.settings());
        const backend = suite.backend && backends.includes(suite.backend) ? suite.backend : backends[0];
        if (!backend) {
            photoPanel.update(entry, { suite: undefined, note: "A photo suite needs a backend that sends pictures back: set one up on Photolab's Backend tab." });
            return;
        }
        suite.backend = backend;
        const run = suite.run;
        const again = () => this.publishSuite(entry);
        photoPanel.update(entry, {
            ...(open ? { menu: "make" as const, note: this.blockedReason(job) ?? "" } : {}),
            suite: {
                backends: backends.map(id => ({ id, label: BACKENDS[id].label })),
                backend,
                pickBackend: id => { suite.backend = id as PhotoBackend; again(); },
                zones: PHOTO_ZONES.filter(zone => suite.jobs[zone]).map(zone => {
                    const block = this.suiteBlock(suite.jobs[zone]!, backend);
                    return { id: zone, label: ZONE_CHOICE[zone], checked: suite.ticked.has(zone) && !block, disabled: !!block, note: block ?? suite.failed.get(zone) };
                }),
                tick: (zone, checked) => { if (checked) suite.ticked.add(zone); else suite.ticked.delete(zone); },
                tickAll: checked => { suite.ticked = new Set(checked ? PHOTO_ZONES : []); again(); },
                send: () => { void this.runSuite(entry); },
                running: run && { at: run.at, of: run.of, label: ZONE_CHOICE[run.zone], stopping: run.stopped, stop: () => { run.stopped = true; again(); } },
            },
        });
    }

    /** Sends the ticked parts one after another, as a backend takes one at a time. One that fails is left ticked, to send again, and
     *  the rest go on: unless the backend keeps refusing, or the photo may no longer be sent or is gone. */
    private async runSuite(entry: PhotoEntry): Promise<void> {
        const suite = this._suites.get(entry);
        const backend = suite?.backend;
        if (!suite || !backend || suite.run) return;
        const zones = PHOTO_ZONES.filter(zone => suite.ticked.has(zone) && suite.jobs[zone] && !this.suiteBlock(suite.jobs[zone]!, backend));
        if (!zones.length) return;
        const held = this.blockedReason(suite.jobs.body!) ?? (this._running.has(backend) ? `Still working on the last photo for ${BACKENDS[backend].label}.` : null);
        if (held) return photoPanel.update(entry, { note: held });

        this.settings().suiteZones = PHOTO_ZONES.filter(zone => suite.ticked.has(zone));
        this.settings().suiteBackend = backend;
        settingsSave();
        const run = suite.run = { at: 1, of: zones.length, zone: zones[0], stopped: false };
        this._suiteRuns.add(run);
        suite.failed.clear();
        photoPanel.update(entry, { note: "" });
        const problems: string[] = [];
        let made = 0;
        for (const [at, zone] of zones.entries()) {
            if (run.stopped || !photoPanel.has(entry)) break;
            run.at = at + 1;
            run.zone = zone;
            this.publishSuite(entry);
            const job = suite.jobs[zone]!;
            const type = suiteType(zone);
            const title = job.memberNumber === Player.MemberNumber ? `Your ${type}` : `${type[0].toUpperCase()}${type.slice(1)} of ${entry.labels?.subjects[0] ?? "them"}`;
            const result = await this.deliver(entry, job, backend, { title, type });
            if (!result.failed) {
                made++;
                suite.ticked.delete(zone); // done, so pressing send again doesn't pay for it twice
                continue;
            }
            suite.failed.set(zone, result.message);
            problems.push(`${ZONE_CHOICE[zone]}: ${result.message}`);
            // Nothing after this one would go either.
            if ((this._refusals[backend] ?? 0) >= MAX_REFUSALS || this.blockedReason(job)) break;
        }
        this._suiteRuns.delete(run);
        suite.run = undefined;
        if (!photoPanel.has(entry)) return;
        photoPanel.update(entry, { note: made < zones.length ? [`Sent ${made} of ${zones.length}.`, ...problems].join(" ") : "" });
        this.publishSuite(entry);
    }

    /** What "Make a picture" lists: each backend in the list that makes pictures, ticked while it's waiting to be sent to, and
     *  greyed with why where this photo can't go. With none that can, the others that could are there to pick instead. */
    private makeRows(job: PhotoJob, waiting: PhotoBackend[], busy: PhotoBackend[] = []): MakeOption[] {
        const targets = targetsOf(this.settings());
        const rows: MakeOption[] = [];
        for (const id of targets) {
            const info = BACKENDS[id];
            if (!info.generate) continue;
            const reason = cannotGo(job.level, id, targets[0]);
            const why = reason && cannotGoText(reason, job.level, id, job.why);
            rows.push(busy.includes(id) ? { id, label: info.label, checked: false, disabled: true, note: "Making one now" }
                : why ? { id, label: info.label, checked: false, disabled: true, note: why }
                : { id, label: info.label, checked: waiting.includes(id), note: info.alwaysAsk ? "Always asks first" : undefined });
        }
        if (!rows.some(r => !r.disabled)) {
            for (const id of otherBackends(job.level, this.settings())) rows.push({ id, label: BACKENDS[id].label, checked: waiting.includes(id) });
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
            // Kept here, since the rows are made again from it whenever another choice (the pose) redraws them.
            onTick: (id, checked) => { if (checked) state.waiting.add(id as PhotoBackend); else state.waiting.delete(id as PhotoBackend); },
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

    /** Shows a photo just taken in "Make a picture", and sends it to the backends that need no asking first. */
    offer(entry: PhotoEntry, job: PhotoJob): void {
        // Where only their game can say, it's asked, and this waits for it (or a few seconds, which is no) before going on.
        const target = getCharacter(job.memberNumber);
        if (target && photoAccessPending(target)) {
            photoPanel.update(entry, { note: `Checking with ${CharacterNickname(target)}'s game whether photos of them may be sent…` });
            void settlePhotoAccess(target).then(() => this.offer(entry, job));
            return;
        }
        const blocked = this.blockedReason(job);
        if (blocked) return photoPanel.update(entry, { note: blocked });

        const targets = targetsOf(this.settings());
        const notes: string[] = [];
        const going: PhotoBackend[] = [];
        for (const id of targets) {
            const label = BACKENDS[id].label;
            const why = cannotGo(job.level, id, targets[0]);
            if (why) notes.push(`Not sent to ${label}: ${cannotGoShort(why)}.`);
            else going.push(id);
        }

        const asked = going.filter(id => asksFirst(id, this.settings()));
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
    private async deliver(entry: PhotoEntry, job: PhotoJob, backend: PhotoBackend, kind?: RenderKind): Promise<{ message: string; retry: boolean; failed?: boolean }> {
        const info = BACKENDS[backend];
        try {
            const blocked = this.blockedReason(job);
            if (blocked) return { message: blocked, retry: false, failed: true };
            if (!info.generate) {
                photoPanel.update(entry, { note: "", handOff: this.handOff(job, backend) });
                return { message: "", retry: false };
            }
            let sent: string | undefined;
            let reference: Blob | undefined;
            const rank = backendList(this.settings()).indexOf(backend); // where its rendering sits: the order they're listed in, not the order they answer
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
            if (image) photoPanel.add(image, `Your rendering from ${info.label}`, entry, undefined, sent, info.label, reference, rank, kind);
            // A picture shows up, with where it's from on hover. Only a send with nothing coming back needs saying.
            return { message: image ? "" : `Sent to ${info.label}.`, retry: false };
        } catch (error) {
            console.warn("LSCG: Photolab failed", error);
            const refused = error instanceof PhotoError && error.refused;
            return { message: `Photolab: ${error instanceof Error ? error.message : "something went wrong."}`, retry: !refused, failed: true };
        }
    }
}

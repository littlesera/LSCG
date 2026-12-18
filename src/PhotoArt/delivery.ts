import { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { CONTENT_LEVEL_NAMES, ContentLevel, forModeration, PromptValues } from "PhotoArt/describe";
import { BACKENDS, PhotoError } from "PhotoArt/providers";
import { backendConfig } from "PhotoArt/localConfig";
import { contentLimit } from "PhotoArt/backendStatus";
import { HandOff, shortForLink } from "PhotoArt/panel";
import { DEFAULT_HANDOFF_STYLE, ONE_CHARACTER, PERSPECTIVE_GUARD, QUALITY_GUARD, SELFIE_VIEWPOINT, styleHold } from "PhotoArt/quality";
import { composePrompt, isChatGpt } from "PhotoArt/prompt";
import { ANATOMY_GUARD_DUO } from "PhotoArt/anatomy";
import { PartPose, PhotoZone } from "PhotoArt/framing";
import { Duo, duoCaptions } from "PhotoArt/duo";
import { barredReason, whyNot } from "PhotoArt/permission";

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
export const MAX_REFUSALS = 3;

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

/** Sending photos to backends, and what's said about it in the flyout: what's running, what's been refused, and whether a photo
 *  may go at all. */
export class PhotoDelivery {
    /** What's being made right now, by backend: one request each at a time, but the backends don't wait for one another. */
    private readonly _running = new Map<PhotoBackend, AbortController>();
    private _refusals: Partial<Record<PhotoBackend, number>> = {};

    constructor(private readonly settings: () => PhotoArtSettingsModel) {}

    /** Whether a request to this backend is under way. */
    isRunning(backend: PhotoBackend): boolean {
        return this._running.has(backend);
    }

    /** How many pictures in a row it has refused. */
    refusals(backend: PhotoBackend): number {
        return this._refusals[backend] ?? 0;
    }

    /** Called on a safeword: whatever is being made is given up on. */
    stopAll(): void {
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
}

// What is said to a backend about a photo: the prompt, and what to keep out of the picture. Nothing here reads the game, the account's
// settings or a backend's saved config: the caller hands them over (see PromptOptions), so the same job gives the same prompt.
import type { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { asOutfitShot, ContentLevel, fillPrompt, forModeration, PromptValues, youthWord } from "./describe";
import { DISTANCES, Duo, duoDetails, duoPrompt } from "./duo";
import type { PhotoZone } from "./framing";
import { BackendConfig, BackendInfo, BACKENDS, cameraAngle, isBand, MIRROR_ANGLE, PhotoError, SELFIE_ANGLE, TagStyle } from "./providers";
import { DEFAULT_HANDOFF_STYLE, HandOffPromptOptions, ONE_CHARACTER, SELFIE_VIEWPOINT, styleHold } from "./quality";
import { NOTES_LABEL, ONLY_AS_SHOWN, referenceFirst } from "./shot";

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

/** Whether a link is ChatGPT's, which takes a prompt in its address. */
export function isChatGpt(link: string): boolean {
    return /^https:\/\/chatgpt\.com(\/|\?|#|$)/i.test(link);
}

export function handOffPrompt(options: HandOffPromptOptions, values: PromptValues): string {
    return [
        `Redraw the supplied reference image as one finished, high-quality ${options.style.trim() || DEFAULT_HANDOFF_STYLE} illustration.`,
        values.frame,
        values.view,
        options.keepDesign
            ? "Use the supplied image as the authoritative reference for the character's identity and design. Preserve the distinctive "
                // Asked to keep a face in a picture of the feet, a model draws one.
                + (values.faceless ? "skin tone, body proportions" : "facial features, hairstyle, hair colour, skin tone, body proportions")
                + ", clothing design, colour palette, accessories and other identifying details. Do not redesign, simplify, replace or omit distinctive elements. Copy the clothing "
                + "exactly: each garment's cut, neckline, length and fit, and every print, logo, lettering, patch, rip and trim. Each "
                + "stays on the same garment, in the same place, spelled as shown. Never move, repeat or invent one."
            : "Use the supplied image as a guide to the character; you may reinterpret the design.",
        values.body,
        options.keepBackground
            ? "Keep the recognisable setting and atmosphere of the source, with more environmental detail and depth."
            : "The background is not part of the subject: choose a setting that suits the character.",
        "Do not introduce unrelated props or story elements.", // the guards say one character
        values.posing,
        options.creative
            ? "Use a more deliberate composition and camera angle, richer materials, refined textures and dimensional "
                + "lighting, while the character stays clearly recognisable."
            : values.frame
                ? "Keep the framing asked for above. Improve only materials, textures and lighting."
                : "Keep the source pose and camera framing. Improve only materials, textures and lighting.",
        values.selfie, // after the framing advice, which it overrides
        values.selfie ? values.guards : values.guards.replace(SELFIE_VIEWPOINT, ""),
        styleHold(options.style.trim() || DEFAULT_HANDOFF_STYLE),
        "Depict the character as an adult, with natural, believable proportions and expression. Keep the depiction non-explicit.",
        "Add no captions, speech bubbles, interface elements, borders, or any new text or logos. Prints and lettering "
            + "already on the clothing are part of the design: keep them.",
        "Produce exactly one standalone image: no collage, contact sheet, multi-panel layout or grid.",
        referenceFirst(),
        // The notes' introduction already says what is under a garment shows only as far as the reference does.
        `${NOTES_LABEL}: ${values.description.replaceAll(ONLY_AS_SHOWN, "")}. Position: ${values.pose}. Setting: ${values.background}.`,
        `The character's pronouns are ${values.pronouns}.${values.attitude ? ` Let ${values.wornFace ? "their body language" : "the expression and body language"} show their demeanour: ${values.attitude}.` : ""}`,
    ].filter(line => !!line).join("\n\n");
}

/** What of a job is said to the backend. */
export interface PromptJob {
    level: ContentLevel;
    zone?: PhotoZone;
    values: PromptValues;
    duo?: Duo;
}

/** The account's settings that shape a prompt. */
export type PromptSettings = Pick<PhotoArtSettingsModel, "promptTemplate" | "handOffStyle" | "keepDesign" | "keepBackground" | "creative" | "addDetails" | "craftText">;

export interface PromptOptions {
    settings: PromptSettings;
    /** The backend's saved values over its defaults. */
    config: BackendConfig;
    /** Picks the camera angle where it's chosen at random; left out, a new one each time. */
    random?: number;
}

/** The prompt and what to keep out of the picture, as they're sent to the backend. Throws a PhotoError, with a message for the player, if
 *  what they wrote has words for a child. A hand-off (the "manual" backend) takes no camera angle. */
export function composePrompt(job: PromptJob, backend: PhotoBackend, { settings, config, random }: PromptOptions): { prompt: string; avoid: string } {
    const tags = BACKENDS[backend].tagStyle;
    const angle = cameraFor(job, tags, config, random);
    return {
        prompt: promptFor(job, backend, settings, config, angle?.tags),
        // With two, what to keep out differs between them.
        avoid: job.duo ? angle?.avoid ?? "" : [job.values.avoid, tags ? job.values.covers : "", angle?.avoid].filter(v => !!v).join(", "),
    };
}

/** Where the camera is, for a model that takes tags: otherwise it draws everyone front on. */
function cameraFor(job: PromptJob, tags: TagStyle | undefined, config: BackendConfig, random?: number): { tags: string; avoid: string } | undefined {
    // A redraw paints over the photo, so it can't change where the camera is.
    // None at all for the eyes, mouth or toes alone: a selfie's brings an arm, and the rest of them after it.
    if (!tags || isBand(job.zone) || !(job.duo || !tags.redraws(config))) return undefined;
    if (job.values.selfie || job.duo) return job.values.mirror ? MIRROR_ANGLE : SELFIE_ANGLE;
    // A close shot's framing fixes where the camera is ("from below" for feet): a random angle added to it, or a
    // three-quarter view, pulls the whole figure back into the picture.
    return job.values.frame ? undefined : cameraAngle(config.angle, random);
}

/** The backend's own template if it has one, else the account's. The character is always stated to be an adult, and
 *  a prompt with words for a child is never sent. */
function promptFor(job: PromptJob, backend: PhotoBackend, settings: PromptSettings, config: BackendConfig, angle = ""): string {
    const prompt = buildPrompt(job, backend, settings, config, angle);
    // For OpenAI, by its API or in ChatGPT. Never for an exposed photo: that is not a picture of an outfit.
    const openAi = backend === "openai" || (backend === "manual" && isChatGpt(config.url ?? ""));
    return forModeration(openAi && job.zone === "thighs" && job.level < ContentLevel.Exposed ? asOutfitShot(prompt) : prompt);
}

/** What the three ways of writing a prompt are given. */
interface Draft {
    job: PromptJob;
    info: BackendInfo;
    settings: PromptSettings;
    config: BackendConfig;
    /** What the player wrote for this backend or for all of them, with {{style}} filled in. */
    own: string | undefined;
    styled: (text: string) => string;
    options: HandOffPromptOptions;
}

function buildPrompt(job: PromptJob, backend: PhotoBackend, settings: PromptSettings, config: BackendConfig, angle = ""): string {
    const written = config.prompt || settings.promptTemplate;
    // The service's own look, if it has one, instead of the account's.
    const ownStyle = config.pictureStyle?.trim() || settings.handOffStyle?.trim();
    const style = ownStyle || DEFAULT_HANDOFF_STYLE;
    const word = youthWord(`${written ?? ""}\n${style}`);
    if (word) throw new PhotoError(`Your prompt or picture style says "${word}". Photolab doesn't send words for children; take it out.`);
    const styled = (text: string) => text.replaceAll("{{style}}", style);
    const draft: Draft = {
        job, info: BACKENDS[backend], settings, config, styled,
        own: written && styled(written),
        options: { style: ownStyle ?? "", keepDesign: settings.keepDesign, keepBackground: settings.keepBackground, creative: settings.creative },
    };
    const tags = draft.info.tagStyle;
    if (tags) return tagPrompt(draft, tags, angle);
    if (job.duo) return duoSentences(draft, job.duo);
    // A hand-off sends nothing itself, so its own prompt is only the one the player wrote.
    if (!draft.info.generate && !draft.own) return handOffPrompt(draft.options, job.values);
    return sentencePrompt(draft);
}

/** Empty values leave gaps, which are closed. */
const tidy = (text: string) => text.replace(/\n{3,}/g, "\n\n").replace(/(, ){2,}/g, ", ").replace(/, $/, "").trim();

/** A prompt written without the adult stated still says it, unless the backend does. */
const statedAdult = ({ info }: Draft, text: string) => info.statesAdult || /\badults?\b/i.test(text) ? text : `${text}\nThe character is an adult.`;

/** A selfie with someone, for a model that takes sentences. */
function duoSentences({ job, own, options }: Draft, duo: Duo): string {
    // Your own prompt is likely written for one, so it gets who's who added.
    const prompt = own ? `${own}\n\n${duoDetails(job.values, duo)}` : duoPrompt(options, job.values, duo);
    const filled = fillPrompt(prompt, { ...job.values, selfie: "", guards: job.values.guards.replace(ONE_CHARACTER, "") }).replace(/\n{3,}/g, "\n\n"); // that sentence is for one
    return /\badults?\b/i.test(filled) ? filled : `${filled}\nThe characters are adults.`;
}

/** One character, for a model that takes sentences. */
function sentencePrompt(draft: Draft): string {
    const { job, settings, own, styled } = draft;
    const template = own && (settings.addDetails ?? true) ? withDetails(own) : own || styled(DEFAULT_PHOTO_PROMPT);
    // No angle for these: only a tag model is given one.
    const prompt = tidy(fillPrompt(template.replaceAll("{{angle}}, ", "").replaceAll("{{angle}}", ""), job.values));
    // A prompt written without the guards still says it, for the models that draw a hand for someone else.
    return statedAdult(draft, prompt.includes(ONE_CHARACTER) ? prompt : `${prompt}\n${ONE_CHARACTER}`);
}

/** One character or two, for a model that takes tags. */
function tagPrompt(draft: Draft, tags: TagStyle, angle: string): string {
    const { job, settings, config, own, styled } = draft;
    let template = own && (settings.addDetails ?? true) ? withDetails(own, true) : own || styled(DEFAULT_PHOTO_PROMPT);
    // Crafted names and descriptions are only in the long description; the tags cover the rest.
    if (!job.duo && tags.describes(config) && settings.craftText && !template.includes("{{description}}"))
        template += ". In detail: {{description}}";
    // Neither is a selfie, mirror or not, nor a picture of one part of someone.
    if (job.values.frame || job.duo) template = template.replace("full body, ", "");
    if (angle && !template.includes("{{angle}}")) template = `{{angle}}, ${template}`;
    template = angle ? template.replaceAll("{{angle}}", angle) : template.replaceAll("{{angle}}, ", "").replaceAll("{{angle}}", "");
    let values: PromptValues = { ...job.values, attitude: job.values.mood };
    // Tags can't point at a picture, so a custom room is left out of them.
    if (values.customRoom)
        values = { ...values, background: "", scene: values.scene.replace(` The setting is the ${values.background}.`, "") };
    if (job.duo) {
        // The shared prompt keeps the style and setting; each one's own tags go separately.
        template = `duo, cowboy shot, ${template.replace("solo, ", "")}`;
        values = {
            ...values, guards: values.guards.replace(ONE_CHARACTER, ""), tags: "", held: "", attitude: "", pose: "", pronouns: "", description: "", body: "", selfie: "",
            scene: `A selfie of two adults, the one on the right ${DISTANCES[job.duo.distance].words}.`,
        };
    }
    // A tag model draws whoever and wherever it's told of, and there's no room in a picture of the toes for a standing woman in a room.
    if (job.zone === "toes") {
        template = template.replace("detailed background, high complexity, ", "");
        values = { ...values, scene: "", background: "", pose: "", pronouns: "", attitude: "" };
        values = { ...values, tags: values.tags.replace(TOES, tags.weight(TOES, 1.3)) };
    }
    // How they're held is what gets lost first.
    if (values.held) values = { ...values, tags: values.tags.replace(values.held, tags.weight(values.held, 1.2)) };
    return statedAdult(draft, tidy(fillPrompt(template, values)));
}

const TOES = "toes, toe focus, foot focus, extreme close-up";

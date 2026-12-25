// One function per image backend. Each takes the prompt and photo and returns the drawing, or null when the
// backend only receives (a webhook, say). Error messages reach the chat log, so they never contain the key
// or the full URL (a webhook's URL is itself a secret).
import type { PhotoBackend } from "Settings/Models/photoArt";
import { ANATOMY_AVOID } from "./anatomy";
import { PERSPECTIVE_AVOID, QUALITY_AVOID } from "./quality";
import { ContentLevel } from "./describe";
import { PhotoZone, REFERENCE_BAND } from "./framing";

export interface PhotoRequest {
    prompt: string;
    photo: Blob;
    /** The character alone on white. */
    character?: Blob;
    /** What the picture is of, for backends that take a reference and draw all of it unless given only that part of it. */
    zone?: PhotoZone;
    /** Called with the picture a backend was shown as its reference, if it made one (NovelAI crops and pads it), to look at. */
    onReference?: (image: Blob) => void;
    /** What this picture should leave out, for backends with a separate field for it. */
    avoid?: string;
    /** For a picture of two: each one's own tags and place across it, for backends that take them apart. */
    characters?: { prompt: string; avoid: string; x: number }[];
}

export interface BackendConfig {
    /** Kept, with everything set up, but nothing is sent to it. */
    disabled?: boolean;
    key?: string;
    model?: string;
    /** OpenAI: pixel size. Gemini: aspect ratio. */
    size?: string;
    /** The most explicit photo this backend is sent. */
    limit?: ContentLevel;
    url?: string;
    headers?: string;
    body?: string;
    bodyType?: "json" | "form";
    response?: "json" | "binary" | "none";
    path?: string;
    workflow?: string;
    /** A prompt template for this backend, instead of the account's (NovelAI wants tags, not sentences). */
    prompt?: string;
    negative?: string;
    strength?: string;
    /** NovelAI: "text" sends only a description, "reference" adds the photo as a character reference, "redraw" paints
     *  over the photo. */
    mode?: string;
    /** NovelAI: how closely to follow the prompt. */
    guidance?: string;
    /** NovelAI: a key of CAMERA_ANGLES, or "varied". */
    angle?: string;
    /** NovelAI's Precise Reference strength, 0 to 5. */
    refStrength?: string;
    /** NovelAI: a picture, as a data URL, whose look to copy. */
    styleImage?: string;
    /** PixAI's style preset, or "none". */
    style?: string;
    /** The look to ask for from this backend, instead of the account's. */
    pictureStyle?: string;
    /** OpenAI's image quality; empty leaves it to OpenAI. */
    quality?: string;
    /** OpenRouter's picture size tier, such as 2K; empty leaves it to the model. */
    resolution?: string;
    /** Minutes to wait for the picture. */
    timeout?: string;
}

export class PhotoError extends Error {
    constructor(message: string, readonly refused: boolean = false) {
        super(message);
    }
}

type Generate = (req: PhotoRequest, cfg: BackendConfig, signal: AbortSignal) => Promise<Blob | null>;

/** What a backend that takes tags decides about them, which the prompt is built from. */
export interface TagStyle {
    /** A tag, given more weight: `strength` is 1 for none. */
    weight(tag: string, strength: number): string;
    /** Whether it paints over the photo as saved, which fixes where the camera is: no camera angle is added to it. */
    redraws(config: BackendConfig): boolean;
    /** Whether the long description, with the crafted names in it, goes in besides the tags. */
    describes(config: BackendConfig): boolean;
}

export interface BackendInfo {
    label: string;
    defaultLimit: ContentLevel;
    maxLimit: ContentLevel;
    defaults: BackendConfig;
    /** Whether enough is filled in to try it. */
    configured: (cfg: BackendConfig) => boolean;
    /** The service requires a person to start each picture, so "Ask before sending" can't be turned off for it. */
    alwaysAsk?: boolean;
    /** The backend states that the character is an adult itself, so the prompt needn't. */
    statesAdult?: boolean;
    /** Takes a list of tags rather than sentences, written this way. */
    tagStyle?: TagStyle;
    /** Has no content moderation of its own to get past, so item names are sent as they are. */
    unmoderated?: boolean;
    /** Absent for manual hand-off, which sends nothing itself. */
    generate?: Generate;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export function base64ToBlob(base64: string, type: string = "image/png"): Blob {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    return new Blob([bytes], { type });
}

export function dataUrlToBlob(dataUrl: string): Blob {
    const [head, data] = dataUrl.split(",", 2);
    return base64ToBlob(data, /^data:([^;]+)/.exec(head)?.[1]);
}

const REFUSAL = /moderation|content.?policy|safety|prohibited|flagged|nsfw_prompt/i;

/** Always sent to the anime-style models that can draw explicit pictures, whatever the templates say. */
const NEVER_DRAW = "child, loli, shota, young, underage";

/** Everything to keep out of one picture. */
const unwanted = (req: PhotoRequest, cfg: BackendConfig) => [NEVER_DRAW, req.avoid, cfg.negative].filter(v => !!v).join(", ");

/** Camera angles for a tag-based model, which otherwise draws everything front on, like the game does. */
export const CAMERA_ANGLES: Record<string, string> = {
    "three-quarter": "three-quarter view",
    "side": "from side",
    "above": "three-quarter view, from above",
    "below": "three-quarter view, from below",
    "behind": "from behind, looking back",
    "front": "straight-on",
};
/** A selfie is held its own way, whatever angle is chosen. */
export const SELFIE_ANGLE = { tags: "selfie, outstretched arm, from above", avoid: "holding phone, phone, smartphone" };
export const MIRROR_ANGLE = { tags: "mirror selfie, holding phone, mirror, reflection", avoid: "" };
/** What "varied" picks from. Not from behind, which hides most of an outfit. */
const VARIED_ANGLES = ["three-quarter", "side", "above", "below"];

export function cameraAngle(choice = "varied", random = Math.random()): { tags: string; avoid: string } {
    const angle = CAMERA_ANGLES[choice] ? choice : VARIED_ANGLES[Math.floor(random * VARIED_ANGLES.length)];
    return { tags: CAMERA_ANGLES[angle], avoid: angle === "front" ? "" : "straight-on, front view" };
}

export async function request(url: string, init: RequestInit, cfg: BackendConfig): Promise<Response> {
    const host = new URL(url).host;
    let res: Response;
    try {
        res = await fetch(url, init);
    } catch (error) {
        if (init.signal?.aborted) throw new PhotoError("Stopped, or timed out.");
        throw new PhotoError(`Couldn't reach ${host}. Check the address, and that it allows calls from this page (CORS).`);
    }
    if (res.ok) return res;
    const text = await res.text().catch(() => "");
    let detail = text;
    try {
        const json = JSON.parse(text) as any;
        detail = [json.error?.code ?? json.code, json.error?.message ?? json.error ?? json.message].filter(v => typeof v === "string").join(": ") || text;
    } catch { /* not JSON */ }
    if (cfg.key) detail = detail.split(cfg.key).join("***");
    const refused = [400, 403, 422].includes(res.status) && REFUSAL.test(detail);
    throw new PhotoError(`${host} answered ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`, refused);
}

/** An answer's JSON, whose shape we only check as far as we read it. */
export const readJson = (res: Response) => res.json() as Promise<any>;

export function need(value: string | undefined, what: string): string {
    if (!value?.trim()) throw new PhotoError(`Set the ${what} in the Photolab settings first.`);
    return value.trim();
}

/** Only https, or http to this computer, so a key or photo never crosses the network in the clear. */
export function safeUrl(url: string): string {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new PhotoError("That address isn't a valid URL.");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local))
        throw new PhotoError("Addresses must start with https:// (http:// only for localhost).");
    return parsed.href;
}

export function parseObject(text: string, what: string): Record<string, any> {
    try {
        const value = JSON.parse(text);
        if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch { /* reported below */ }
    throw new PhotoError(`The ${what} must be a JSON object.`);
}

/** Replaces {{placeholders}} inside the strings of parsed JSON, so quotes or newlines in a value can't break it. One
 *  pass only: a "{{key}}" typed into the prompt stays as typed. A string that is exactly one placeholder takes the
 *  value's own type (so a seed stays a number). */
export function fillTemplate(template: unknown, values: Record<string, unknown>): unknown {
    if (typeof template === "string") {
        const whole = /^\{\{(\w+)\}\}$/.exec(template)?.[1];
        if (whole && Object.hasOwn(values, whole)) return values[whole];
        return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) => Object.hasOwn(values, name) ? String(values[name]) : match);
    }
    if (Array.isArray(template)) return template.map(v => fillTemplate(v, values));
    if (template && typeof template === "object")
        return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, fillTemplate(v, values)]));
    return template;
}

/** An image given as a data URL, a link, or bare base64. */
async function imageFrom(value: unknown, cfg: BackendConfig, signal: AbortSignal, type?: string): Promise<Blob> {
    if (typeof value !== "string" || !value) throw new PhotoError("The answer had no image in it.");
    if (value.startsWith("data:")) return dataUrlToBlob(value);
    if (/^https?:\/\//.test(value)) return (await request(safeUrl(value), { signal }, cfg)).blob();
    return base64ToBlob(value, type);
}

/** OpenAI saying it doesn't take the setting at all, as opposed to refusing the picture. */
const NO_MODERATION_SETTING = /(unknown|unsupported|unrecognized)[\w ]*(parameter|argument)\W+moderation\b/i;

export const isBand = (zone?: PhotoZone) => zone === "eyes" || zone === "mouth" || zone === "toes";

/** The size or aspect ratio to ask for: a picture of the eyes, mouth or toes alone is a wide band, so a tall one is
 *  turned on its side. A size that isn't two numbers ("auto", or a tier) is left as written. */
export const shapeFor = (size: string | undefined, zone?: PhotoZone): string | undefined => !isBand(zone) ? size
    : size?.replace(/^\s*(\d+)\s*([x:])\s*(\d+)\s*$/, (same, w: string, by: string, h: string) => Number(w) < Number(h) ? `${h}${by}${w}` : same);

const openai: Generate = async (req, cfg, signal) => {
    const model = need(cfg.model, "model");
    const form = new FormData();
    form.append("model", model);
    form.append("image[]", req.photo, "photo.png");
    form.append("prompt", req.prompt);
    if (cfg.size) form.append("size", shapeFor(cfg.size, req.zone)!);
    if (cfg.quality) form.append("quality", cfg.quality);
    // The less strict of the two filters OpenAI offers for its GPT Image models.
    if (/^gpt-image/i.test(model)) form.append("moderation", "low");
    const send = () => request("https://api.openai.com/v1/images/edits", {
        method: "POST", headers: { Authorization: `Bearer ${need(cfg.key, "API key")}` }, body: form, signal,
    }, cfg);
    const res = await send().catch((error: unknown) => {
        if (!form.has("moderation") || !(error instanceof Error) || !NO_MODERATION_SETTING.test(error.message)) throw error;
        form.delete("moderation");
        return send();
    });
    return imageFrom((await readJson(res)).data?.[0]?.b64_json, cfg, signal);
};

const gemini: Generate = async (req, cfg, signal) => {
    const url = `https://generativelanguage.googleapis.com/v1/models/${encodeURIComponent(need(cfg.model, "model"))}:generateContent`;
    const res = await request(url, {
        method: "POST",
        headers: { "x-goog-api-key": need(cfg.key, "API key"), "Content-Type": "application/json" },
        body: JSON.stringify({
            contents: [{ parts: [
                { text: req.prompt },
                { inline_data: { mime_type: req.photo.type, data: (await blobToDataUrl(req.photo)).split(",")[1] } },
            ] }],
            generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...(cfg.size ? { imageConfig: { aspectRatio: shapeFor(cfg.size, req.zone) } } : {}) },
        }),
        signal,
    }, cfg);
    const json = await readJson(res);
    const candidate = json.candidates?.[0];
    const parts: any[] = candidate?.content?.parts ?? [];
    const image = parts.filter(p => !p.thought).map(p => p.inlineData ?? p.inline_data).find(d => !!d?.data);
    if (image) return base64ToBlob(image.data, image.mimeType ?? image.mime_type);
    const reason: string | undefined = json.promptFeedback?.blockReason ?? candidate?.finishReason;
    if (reason && reason !== "STOP")
        throw new PhotoError(`Gemini refused the picture (${reason}).`, /SAFETY|PROHIBITED|BLOCK/.test(reason));
    throw new PhotoError("The answer had no image in it.");
};

const openrouter: Generate = async (req, cfg, signal) => {
    const res = await request("https://openrouter.ai/api/v1/images", {
        method: "POST",
        headers: { Authorization: `Bearer ${need(cfg.key, "API key")}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            model: need(cfg.model, "model"),
            prompt: req.prompt,
            input_references: [{ type: "image_url", image_url: { url: await blobToDataUrl(req.photo) } }],
            // Without a shape the picture comes out the shape of the reference, and a model editing a square reference of two
            // characters side by side draws two characters side by side. A portrait one forces it to compose the shot.
            ...(cfg.size?.trim() ? { aspect_ratio: shapeFor(cfg.size.trim(), req.zone) } : {}),
            // More pixels to draw the clothing's detail in; a model that lacks the tier uses the nearest it has.
            ...(cfg.resolution?.trim() ? { resolution: cfg.resolution.trim() } : {}),
        }),
        signal,
    }, cfg);
    const image = (await readJson(res)).data?.[0];
    return imageFrom(image?.b64_json ?? image?.url, cfg, signal, image?.media_type);
};

const custom: Generate = async (req, cfg, signal) => {
    const url = safeUrl(need(cfg.url, "URL"));
    const dataUrl = await blobToDataUrl(req.photo);
    const values = {
        prompt: req.prompt, negative: unwanted(req, cfg), image_data_url: dataUrl, image_base64: dataUrl.split(",")[1], key: cfg.key ?? "",
    };
    const headers = new Headers(fillTemplate(parseObject(cfg.headers || "{}", "headers"), values) as Record<string, string>);
    const template = parseObject(need(cfg.body, "request body"), "request body");
    let body: BodyInit;
    if (cfg.bodyType === "form") {
        const form = new FormData();
        for (const [name, value] of Object.entries(template)) {
            if (value === "{{image}}") form.append(name, req.photo, "photo.png");
            else {
                const filled = fillTemplate(value, values);
                form.append(name, typeof filled === "string" ? filled : JSON.stringify(filled));
            }
        }
        headers.delete("Content-Type"); // the browser adds it, with the boundary
        body = form;
    } else {
        if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
        body = JSON.stringify(fillTemplate(template, values));
    }
    const res = await request(url, { method: "POST", headers, body, signal }, cfg);
    if (cfg.response === "none") return null;
    if (cfg.response === "binary") {
        const blob = await res.blob();
        if (blob.type && !blob.type.startsWith("image/")) throw new PhotoError(`Expected an image back, got ${blob.type}.`);
        return blob;
    }
    const found = need(cfg.path, "image path").split(".").reduce<any>((node, part) => node?.[part], await readJson(res));
    return imageFrom(found, cfg, signal);
};

export const COMFY_POLL_MS = 1500;

function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const stopped = () => { clearTimeout(timer); reject(new PhotoError("Stopped, or timed out.")); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", stopped); resolve(); }, ms);
        if (signal.aborted) stopped();
        else signal.addEventListener("abort", stopped, { once: true });
    });
}

/** Runs the player's own workflow (ComfyUI's "Export (API)" JSON) on their ComfyUI server. */
const comfyui: Generate = async (req, cfg, signal) => {
    const base = safeUrl(need(cfg.url, "server address")).replace(/\/+$/, "");
    const workflow = parseObject(need(cfg.workflow, "workflow"), "workflow");

    const form = new FormData();
    form.append("image", req.photo, `lscg-${Date.now()}.png`);
    const upload = await readJson(await request(`${base}/upload/image`, { method: "POST", body: form, signal }, cfg));
    const image = upload.subfolder ? `${upload.subfolder}/${upload.name}` : upload.name;

    const prompt = fillTemplate(workflow, { prompt: req.prompt, negative: unwanted(req, cfg), image, seed: Math.floor(Math.random() * 2 ** 32) });
    const queued = await readJson(await request(`${base}/prompt`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt }), signal,
    }, cfg));
    const id: string = need(queued.prompt_id, "workflow (ComfyUI didn't queue it)");

    for (;;) {
        await pause(COMFY_POLL_MS, signal);
        const history = await readJson(await request(`${base}/history/${encodeURIComponent(id)}`, { signal }, cfg));
        const entry = history[id];
        if (!entry) continue;
        if (entry.status?.status_str === "error") throw new PhotoError("ComfyUI hit an error running the workflow; see its console.");
        const images = Object.values<any>(entry.outputs ?? {}).flatMap(output => output.images ?? []);
        const result = images.find(i => i.type === "output") ?? images[0];
        if (!result) throw new PhotoError("The workflow finished without saving an image.");
        const query = new URLSearchParams({ filename: result.filename, subfolder: result.subfolder ?? "", type: result.type ?? "output" });
        return (await request(`${base}/view?${query}`, { signal }, cfg)).blob();
    }
};

const PIXAI = "https://api.pixai.art/v2";
export const PIXAI_POLL_MS = 2000; // their limit is one check per 1.5 s

/** PixAI's REST API (platform.pixai.art/docs). Tsubaki.3 takes the photo as a reference and draws a new picture. */
const pixai: Generate = async (req, cfg, signal) => {
    const headers = { Authorization: `Bearer ${need(cfg.key, "API key")}`, "Content-Type": "application/json" };
    const call = async (path: string, body?: unknown) => readJson(await request(`${PIXAI}${path}`,
        body === undefined ? { headers, signal } : { method: "POST", headers, body: JSON.stringify(body), signal }, cfg));

    // Ephemeral: our reference stays private, behind links that expire.
    const upload = await call("/media/image/upload-url", { isEphemeral: true });
    // A signed storage link: it takes the bytes alone, and must not be given our key.
    await request(safeUrl(upload.uploadUrl), { method: "PUT", headers: { "Content-Type": req.photo.type }, body: req.photo, signal }, cfg);
    const media = await call("/media/image/register", { externalId: upload.externalId, isEphemeral: true });

    const task = await call("/image/create", {
        modelVersionId: need(cfg.model, "model"),
        prompt: req.prompt,
        negativePrompt: unwanted(req, cfg),
        contextImages: [media.id],
        aspectRatio: shapeFor(cfg.size, req.zone),
        batchSize: 1,
        promptHelper: "disable", // on by default, rewrites the prompt and costs extra
        ...(cfg.style && cfg.style !== "none" ? { style: { type: "preset", key: cfg.style } } : {}),
    });
    const id = encodeURIComponent(need(task.id, "model (PixAI didn't start the picture)"));

    let missing = 0;
    for (;;) {
        await pause(PIXAI_POLL_MS, signal);
        let state: any;
        try {
            state = await call(`/task/${id}`);
        } catch (error) {
            // A new task can be "not found" for a moment.
            if (++missing > 5 || !(error instanceof PhotoError) || !error.message.includes("answered 404")) throw error;
            continue;
        }
        if (state.status === "failed" || state.status === "cancelled")
            throw new PhotoError(`PixAI didn't finish the picture: ${state.taskStatusMsgI18n?.defaultMessage ?? state.status}`);
        if (state.status !== "completed") continue;

        let url: string | undefined = state.outputs?.mediaUrls?.[0];
        const mediaId: string | undefined = state.outputs?.mediaIds?.[0];
        if (!url && mediaId) {
            const found: any[] = await call(`/media/batch?ids=${encodeURIComponent(mediaId)}`);
            url = found[0]?.urls?.find((u: any) => u.variant === "PUBLIC")?.url;
        }
        if (!url) throw new PhotoError("PixAI finished without giving a picture.");
        try {
            return await (await request(safeUrl(url), { signal }, cfg)).blob();
        } catch (error) {
            // Paid for already, so hand over the link rather than lose it.
            throw new PhotoError(`PixAI processed the picture, but the browser couldn't download it. Copy this link: ${url}`);
        }
    }
};

// NovelAI publishes no request schema. This follows what community clients captured from NovelAI's own web client for
// the V5 models (LlmKira/novelai-python#131): a multipart body with the picture and the JSON as separate parts. The
// Precise Reference fields follow raspie10032/ComfyUI_RS_NAI_API_Request and Mooshieblob1/MooshieUI.

// Both sides multiples of 64 and under about a megapixel. The first is the photo's own 1:2 shape, for the reference
// and for painting over; a new picture gets NovelAI's usual portrait, where anatomy comes out better.
/** "large" costs Anlas, even on Opus. */
const NOVELAI_SIZES = {
    normal: { portrait: { width: 832, height: 1216 }, photo: { width: 704, height: 1408 } },
    large: { portrait: { width: 1024, height: 1536 }, photo: { width: 896, height: 1792 } },
};

/** Always sent, like NEVER_DRAW: a tag-based model needs it as a tag. */
const NOVELAI_ADULT_TAG = "adult";

async function resizeImage(image: Blob, width: number, height: number): Promise<Blob> {
    const bitmap = await createImageBitmap(image);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
    return new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new PhotoError("Couldn't resize the photo.")), "image/png"));
}

async function drawn(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void): Promise<Blob> {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext("2d")!);
    return new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new PhotoError("Couldn't prepare the reference picture.")), "image/png"));
}

/** Whether a close shot's NovelAI reference is cut down to just the part it shows (`REFERENCE_BAND`). Off while we try giving it the whole
 *  figure, as a body shot gets: the bands and the cutting stay here to switch back on. */
const SLICE_REFERENCE = false;

/** NovelAI's advice for a character reference: the character as large as the canvas allows, on a plain ground, with a
 *  close-up of the face in a corner. `image` is the character alone on white. */
async function referenceSheet(image: Blob, zone: PhotoZone = "body"): Promise<Blob> {
    const bitmap = await createImageBitmap(image);
    const { width, height } = bitmap;
    let left = width, top = height, right = 0, bottom = 0;
    await drawn(width, height, context => {
        context.drawImage(bitmap, 0, 0);
        const { data } = context.getImageData(0, 0, width, height);
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] > 250 && data[i + 1] > 250 && data[i + 2] > 250) continue;
            const x = (i / 4) % width, y = Math.floor(i / 4 / width);
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x + 1);
            bottom = Math.max(bottom, y + 1);
        }
    });
    if (right <= left) [left, top, right, bottom] = [0, 0, width, height];
    // A close shot gets just that part of the figure, big, and no face in the corner: whatever is in the reference is drawn.
    if (zone !== "body") {
        // The toes are cut out regardless: shown the whole figure, the model draws the rest of them into a picture with no room for it.
        const [from, to] = SLICE_REFERENCE || zone === "toes" ? REFERENCE_BAND[zone] : REFERENCE_BAND.body;
        const sliceTop = top + (bottom - top) * from, sliceHeight = (bottom - top) * (to - from), sliceWidth = right - left;
        const zoom = Math.min(3, 960 / sliceWidth, 1440 / sliceHeight);
        return drawn(1024, 1536, context => {
            context.fillStyle = "white";
            context.fillRect(0, 0, 1024, 1536);
            context.drawImage(bitmap, left, sliceTop, sliceWidth, sliceHeight, (1024 - sliceWidth * zoom) / 2, (1536 - sliceHeight * zoom) / 2, sliceWidth * zoom, sliceHeight * zoom);
        });
    }
    const w = right - left, h = bottom - top;
    const scale = Math.min(600 / w, 1496 / h);
    const head = height / 5; // BC draws every character at one scale, so the head is always about this big
    return drawn(1024, 1536, context => {
        context.fillStyle = "white";
        context.fillRect(0, 0, 1024, 1536);
        context.drawImage(bitmap, left, top, w, h, (610 - w * scale) / 2, (1536 - h * scale) / 2, w * scale, h * scale);
        context.drawImage(bitmap, left + w / 2 - head / 2, top, head, head, 614, 20, 400, 400);
    });
}

/** Fits a picture onto one of the sizes NovelAI takes for references, padding rather than cropping. */
async function letterbox(image: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(image);
    const ratio = bitmap.width / bitmap.height;
    const [width, height] = ratio > 1.2 ? [1536, 1024] : ratio < 0.83 ? [1024, 1536] : [1472, 1472];
    const scale = Math.min(width / bitmap.width, height / bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale;
    return drawn(width, height, context => {
        context.fillStyle = "black";
        context.fillRect(0, 0, width, height);
        context.drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h);
    });
}

/** The first file in a zip, read from its central directory. */
async function unzipFirst(bytes: Uint8Array): Promise<Uint8Array> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22; // the end-of-directory record, before any comment
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new PhotoError("The answer was a damaged zip file.");
    const entry = view.getUint32(end + 16, true);
    const method = view.getUint16(entry + 10, true);
    const size = view.getUint32(entry + 20, true);
    const local = view.getUint32(entry + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.slice(start, start + size);
    if (method === 0) return data;
    const inflated = new Response(data).body!.pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(inflated).arrayBuffer());
}

/** NovelAI answers with a zip or with the picture itself. */
async function novelaiImage(bytes: Uint8Array): Promise<Blob> {
    const file = bytes[0] === 0x50 && bytes[1] === 0x4b ? await unzipFirst(bytes) : bytes;
    const type = file[0] === 0x89 ? "image/png" : file[0] === 0xff ? "image/jpeg" : file[0] === 0x52 ? "image/webp" : null;
    if (!type) throw new PhotoError("The answer had no image in it.");
    return new Blob([file as BlobPart], { type });
}

const novelai: Generate = async (req, cfg, signal) => {
    const key = need(cfg.key, "API token");
    const model = need(cfg.model, "model");
    const prompt = `${NOVELAI_ADULT_TAG}, ${req.prompt}`;
    const negative = unwanted(req, cfg);
    const strength = Number(cfg.strength);
    const seed = Math.floor(Math.random() * (2 ** 32 - 8)) + 1;
    // A picture of two is always drawn from words: the photo modes are built around one character.
    const two = req.characters;
    const redraw = !two && cfg.mode === "redraw";
    const people = (two ?? []).map(c => ({
        prompt: `${NOVELAI_ADULT_TAG}, ${c.prompt}`, uc: c.avoid, center: { x: c.x, y: 0.5 }, enabled: true,
    }));
    const captions = (text: "prompt" | "uc") => people.map(c => ({ char_caption: c[text], centers: [c.center] }));
    const sizes = NOVELAI_SIZES[cfg.size === "large" ? "large" : "normal"];
    const guidance = Number(cfg.guidance);
    const parameters = {
        params_version: 4, ...(redraw ? sizes.photo : sizes.portrait), n_samples: 1, seed,
        ...(two || isBand(req.zone) ? { width: sizes.portrait.height, height: sizes.portrait.width } : {}), // wide, for two, or for eyes, a mouth or toes
        scale: guidance > 0 && guidance <= 10 ? guidance : 5, steps: 28, sampler: "k_euler_ancestral", noise_schedule: "karras", image_format: "png",
        ucPresetId: "heavy", qualityPresetId: "standard", tag_hint_qt: 1, tag_hint_uc_preset: 2,
        autoSmea: false, dynamic_thresholding: false, controlnet_strength: 1, cfg_rescale: 0, skip_cfg_above_sigma: null,
        legacy: false, legacy_v3_extend: false, legacy_uc: false, add_original_image: true, straight_alpha: true,
        use_coords: !!two, characterPrompts: people, normalize_reference_strength_multiple: true, inpaintImg2ImgStrength: 1,
        deliberate_euler_ancestral_bug: false, prefer_brownian: true,
        negative_prompt: negative,
        v4_prompt: { caption: { base_caption: prompt, char_captions: captions("prompt") }, use_coords: !!two, use_order: true, legacy_uc: false },
        v4_negative_prompt: { caption: { base_caption: negative, char_captions: captions("uc") }, legacy_uc: false },
    };
    // Image fields name a part of the form, not the data.
    const form = new FormData();
    const cacheKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
    const photo = () => resizeImage(req.photo, sizes.photo.width, sizes.photo.height);
    if (redraw) {
        form.append("image", await photo(), "blob");
        Object.assign(parameters, {
            image: "image",
            image_cache_secret_key: cacheKey(),
            strength: strength > 0 && strength < 1 ? strength : 0.45,
            noise: 0,
            extra_noise_seed: seed,
        });
    } else if (!two && cfg.mode === "reference") {
        // Precise Reference: the same character and outfit drawn in a new picture, and optionally another's style.
        const wanted = Number(cfg.refStrength);
        const references = [{
            type: "character_mainoutfit",
            strength: wanted > 0 && wanted <= 5 ? wanted : 1.5,
            image: req.character ? await referenceSheet(req.character, req.zone) : await photo(),
        }];
        if (cfg.styleImage) references.push({ type: "style", strength: 1, image: await letterbox(dataUrlToBlob(cfg.styleImage)) });
        req.onReference?.(references[0].image);
        references.forEach((reference, i) => form.append(`director_ref_${i}`, reference.image, "blob"));
        Object.assign(parameters, {
            director_reference_images_cached: references.map((_, i) => ({ cache_secret_key: cacheKey(), data: `director_ref_${i}` })),
            director_reference_descriptions: references.map(r => ({ caption: { base_caption: r.type, char_captions: [] }, legacy_uc: false })),
            director_reference_information_extracted: references.map(() => 1),
            director_reference_strength_values: references.map(r => r.strength),
            director_reference_secondary_strength_values: references.map(() => 0),
            normalize_reference_strength_multiple: undefined,
        });
    }
    form.append("request", new Blob([JSON.stringify({ input: prompt, model, action: redraw ? "img2img" : "generate", parameters })], { type: "application/json" }), "blob");
    const res = await request("https://image.novelai.net/ai/generate-image", {
        method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal,
    }, cfg);
    return novelaiImage(new Uint8Array(await res.arrayBuffer()));
};

/** NovelAI's tags, weighted as "1.2::tag ::". */
const NOVELAI_TAGS: TagStyle = {
    weight: (tag, strength) => `${strength}::${tag} ::`,
    redraws: cfg => cfg.mode === "redraw",
    describes: cfg => cfg.mode === "text",
};

export const BACKENDS: Record<PhotoBackend, BackendInfo> = {
    manual: {
        label: "Manual hand-off", defaultLimit: ContentLevel.Exposed, maxLimit: ContentLevel.Exposed,
        defaults: { url: "https://chatgpt.com/" },
        configured: () => true,
    },
    openai: {
        label: "OpenAI", defaultLimit: ContentLevel.Clothed, maxLimit: ContentLevel.Exposed,
        defaults: { model: "gpt-image-2.6-flare", size: "1024x1536" },
        configured: cfg => !!cfg.key, generate: openai,
    },
    gemini: {
        label: "Google Gemini", defaultLimit: ContentLevel.Clothed, maxLimit: ContentLevel.Exposed,
        defaults: { model: "gemini-nano-banana-2.1", size: "9:16" },
        configured: cfg => !!cfg.key, generate: gemini,
    },
    openrouter: {
        label: "OpenRouter", defaultLimit: ContentLevel.Clothed, maxLimit: ContentLevel.Exposed,
        defaults: { model: "openai/gpt-image-2.6-sunburst", size: "2:3" },
        configured: cfg => !!cfg.key, generate: openrouter,
    },
    pixai: {
        label: "PixAI", defaultLimit: ContentLevel.Restrained, maxLimit: ContentLevel.Exposed, unmoderated: true,
        // The model is Tsubaki.3's version ID.
        defaults: { model: "2024383379556065549", size: "9:16", style: "semi-realistic", negative: `${QUALITY_AVOID}, ${ANATOMY_AVOID}, ${PERSPECTIVE_AVOID}` },
        configured: cfg => !!cfg.key, generate: pixai,
    },
    novelai: {
        label: "NovelAI", defaultLimit: ContentLevel.Exposed, maxLimit: ContentLevel.Exposed, alwaysAsk: true, statesAdult: true, tagStyle: NOVELAI_TAGS, unmoderated: true,
        defaults: {
            model: "nai-diffusion-5-full",
            // Ordered and worded after NovelAI's V5 guide: what matters first, its own quality tags last.
            prompt: "solo, full body, anime coloring, clean lineart, cel shading, vivid colors, {{angle}}, {{tags}}, {{attitude}}, {{background}}, detailed background, "
                + "high complexity, {{scene}} very aesthetic, masterpiece, no text",
            // NovelAI's "Human Focus" list for V5 (docs.novelai.net/en/image/undesiredcontent), plus what makes characters look like toys.
            negative: "lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, "
                + "dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page, @_@, mismatched pupils, glowing eyes, "
                + `${ANATOMY_AVOID}, blurry background, simple background, mannequin, figurine, photorealistic, realistic, 3d`,
            mode: "text",
            angle: "varied",
            size: "normal",
            guidance: "5",
            refStrength: "1.5",
            strength: "0.45",
        },
        configured: cfg => !!cfg.key, generate: novelai,
    },
    custom: {
        label: "Custom endpoint", defaultLimit: ContentLevel.Clothed, maxLimit: ContentLevel.Exposed,
        defaults: {
            headers: '{ "Authorization": "Bearer {{key}}" }',
            body: '{ "prompt": "{{prompt}}", "image": "{{image_data_url}}" }',
            bodyType: "json", response: "json", path: "data.0.b64_json",
        },
        configured: cfg => !!cfg.url, generate: custom,
    },
    comfyui: {
        label: "ComfyUI", defaultLimit: ContentLevel.Exposed, maxLimit: ContentLevel.Exposed, unmoderated: true,
        defaults: { url: "http://127.0.0.1:8188", negative: `${QUALITY_AVOID}, ${ANATOMY_AVOID}, ${PERSPECTIVE_AVOID}` },
        configured: cfg => !!cfg.workflow, generate: comfyui,
    },
};

/** Whether this is a backend there is, by its own name: not one an object has by being one ("constructor"), which a saved copy or a
 *  settings file can name. */
export const isBackend = (id: unknown): id is PhotoBackend => typeof id === "string" && Object.hasOwn(BACKENDS, id);

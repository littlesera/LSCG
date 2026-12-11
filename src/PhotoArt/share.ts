// Putting a photo on the player's own web host, so a link to it can be posted in chat: the game's chat shows a linked picture
// itself, so the link is all that's sent. Where it goes, and the key for it, are the player's own and stay in this browser
// (see localConfig). Nothing here chooses a host, and nothing is uploaded unless it's asked for.
import { ContentLevel } from "./describe";
import { fillTemplate, need, parseObject, PhotoError, readJson, request, safeUrl } from "./providers";
import { s3Configured, s3History, s3Upload } from "./s3";

export type ShareFormat = "jpeg" | "webp" | "png";

/** Cloudflare R2 and other S3-style buckets are signed for here; "custom" is the player's own server, or a Worker in front of a bucket. */
export type ShareHost = "r2" | "s3" | "custom";

export interface ShareConfig {
    host?: ShareHost;
    /** R2: the Cloudflare account ID the bucket is in. */
    account?: string;
    /** S3: the service's address, e.g. https://s3.us-west-004.backblazeb2.com */
    endpoint?: string;
    /** S3: what requests are signed for. Default us-east-1. */
    region?: string;
    bucket?: string;
    accessKey?: string;
    secretKey?: string;
    /** Where the bucket's files are seen from: a custom domain, or the r2.dev address for trying it out. */
    publicBase?: string;
    /** A folder in the bucket to keep the photos in. */
    prefix?: string;
    /** Whether the history is read by listing the bucket. */
    history?: boolean;
    /** Where the photo goes. {{name}} is replaced by the file's name, and {{key}} by the key. */
    url?: string;
    /** POST sends a form with the file in it; PUT sends the file itself, to the address. */
    method?: "POST" | "PUT";
    /** The form field the file is in, for POST. */
    field?: string;
    key?: string;
    /** JSON; {{key}} is replaced by the key. */
    headers?: string;
    /** What the answer holds: a link inside JSON, the link alone as text, or nothing, the link being built from the name. */
    answer?: "json" | "text" | "template";
    /** Where the link is in the JSON answer, e.g. data.link */
    path?: string;
    /** The link, built from the file's name: https://pics.example.com/{{name}} */
    publicUrl?: string;
    format?: ShareFormat;
    /** The most explicit photo that's uploaded. */
    limit?: ContentLevel;
    /** Whether who's in it, what kind of photo, the room and the date go with it. */
    labels?: boolean;
    /** Where the list of uploaded photos is read from, with the same headers. Empty means there's no history. */
    historyUrl?: string;
    /** Where the list is in the JSON answer; empty if the answer is the list itself. */
    historyPath?: string;
}

/** What goes with an upload, so the history can be read by who, what, where and when. */
export interface ShareLabels {
    title: string;
    /** Names of those in it. */
    subjects: string[];
    /** "chest photo", "selfie", and so on. */
    type: string;
    room: string;
    /** When it was taken, in ms. */
    date: number;
}

/** One photo in the history. */
export interface HistoryItem {
    url: string;
    title?: string;
    subjects: string[];
    type?: string;
    room?: string;
    date?: number;
}

/** The part of the setup that goes with the account, so a new browser needs only the keys again. Nothing secret is here, and nothing
 *  that decides where a key is sent: the endpoint and everything about a custom host stay in the browser with the keys. (The
 *  account ID only picks which Cloudflare R2 account is signed for, and a request to someone else's is refused.) */
export const SYNCED_SHARE_FIELDS = ["host", "account", "bucket", "publicBase", "prefix", "region", "history", "format", "limit", "labels"] as const;

export type SyncedShare = Partial<Pick<ShareConfig, typeof SYNCED_SHARE_FIELDS[number]>>;

export const SHARE_DEFAULTS: ShareConfig = {
    host: "r2",
    history: true,
    method: "POST",
    field: "file",
    headers: JSON.stringify({ Authorization: "Bearer {{key}}" }),
    answer: "json",
    path: "url",
    format: "jpeg",
    limit: ContentLevel.Restrained,
    labels: true,
};

/** What a photo is, kept with it to decide later whether it may be uploaded: the room may have changed by then, and a
 *  photo brought back from storage has no job to ask. */
export interface ShareCheck {
    level: ContentLevel;
    why?: string;
    /** An item or room that means it may not be sent anywhere. */
    barred?: string;
    /** Who is in it, other than by their own say-so: each must allow photos of them to leave the game. */
    who: number[];
}

/** Enough is filled in to try. */
export function shareConfigured(cfg: ShareConfig): boolean {
    return hosted(cfg) ? s3Configured(cfg) : !!cfg.url?.trim();
}

/** A bucket the requests are signed for here. */
const hosted = (cfg: ShareConfig) => cfg.host === "r2" || cfg.host === "s3";

/** Whether there is a history to read. */
export function historyAvailable(cfg: ShareConfig): boolean {
    return hosted(cfg) ? cfg.history !== false && s3Configured(cfg) : !!cfg.historyUrl?.trim();
}

const TYPES: Record<ShareFormat, { mime: string; ext: string }> = {
    jpeg: { mime: "image/jpeg", ext: "jpg" },
    webp: { mime: "image/webp", ext: "webp" },
    png: { mime: "image/png", ext: "png" },
};

function extensionOf(type: string): string {
    return Object.values(TYPES).find(t => t.mime === type)?.ext ?? "png";
}

/** The photo as the chosen format, or as it is where the browser can't convert it. */
export async function encodeForShare(photo: Blob, format: ShareFormat = "jpeg"): Promise<{ blob: Blob; ext: string }> {
    const original = { blob: photo, ext: extensionOf(photo.type) };
    const { mime, ext } = TYPES[format] ?? TYPES.jpeg;
    if (photo.type === mime) return original;
    // PNG is the original, which is mostly already that: not worth drawing again.
    if (format === "png") return original;
    try {
        const bitmap = await createImageBitmap(photo);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d")!;
        if (format === "jpeg") { // no transparency to keep, and it would turn black
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(bitmap, 0, 0);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mime, 0.92));
        if (blob?.type === mime) return { blob, ext };
    } catch { /* kept as it was */ }
    return original;
}

/** Nothing in it can be guessed from another link, so a picture is only found by someone who was sent it. */
function randomName(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

/** A bucket file's name, with its labels in it for the history to read: day, room, who, kind, then a name nobody could guess.
 *  Each part is lower case words joined by dashes, so "__" never occurs inside one, and names are joined by "~". */
export function objectName(random: string, ext: string, labels?: ShareLabels): string {
    if (!labels) return `${random}.${ext}`;
    const parts = [dayOf(labels.date), slug(labels.room), labels.subjects.map(slug).filter(s => !!s).join("~"), slug(labels.type), random];
    return `${parts.join("__")}.${ext}`;
}

/** Safe in an address or a header, and in a file name: lower case letters, digits and dashes. */
export function slug(text: string): string {
    return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The headers, with {{placeholders}} filled in. One that needs the key is left out where there is none, rather than sent as "Bearer ". */
function headersFor(cfg: ShareConfig, values: Record<string, string>): Headers {
    const template = parseObject(cfg.headers || "{}", "headers");
    const wanted = Object.entries(template).filter(([, value]) => cfg.key || !String(value).includes("{{key}}"));
    return new Headers(fillTemplate(Object.fromEntries(wanted), values) as Record<string, string>);
}

/** Uploads one picture and returns the https link to it. Errors never contain the key or the address, which may itself be a secret.
 *  The labels go in the form's fields (POST), or are there to use in the address and headers as {{title}}, {{subjects}},
 *  {{type}}, {{room}} and {{date}} (the day, as 2026-12-10); all but the date are lower case words joined by dashes. */
export async function uploadPhoto(photo: Blob, cfg: ShareConfig, labels?: ShareLabels, signal?: AbortSignal): Promise<string> {
    const { blob, ext } = await encodeForShare(photo, cfg.format);
    const sent = cfg.labels === false ? undefined : labels;
    if (hosted(cfg)) return s3Upload(blob, objectName(randomName(), ext, sent), cfg, signal);
    const base = need(cfg.url, "upload address");
    const name = `${randomName()}.${ext}`;
    const values = {
        name, key: cfg.key ?? "",
        title: slug(sent?.title ?? ""), subjects: slug(sent?.subjects.join(" ") ?? ""), type: slug(sent?.type ?? ""),
        room: slug(sent?.room ?? ""), date: sent ? dayOf(sent.date) : "",
    };
    const url = safeUrl(fillTemplate(base, values) as string);

    const headers = headersFor(cfg, values);
    let body: BodyInit;
    if (cfg.method === "PUT") {
        if (!headers.has("Content-Type")) headers.set("Content-Type", blob.type);
        body = blob;
    } else {
        const form = new FormData();
        form.append(cfg.field?.trim() || "file", blob, name);
        if (sent) {
            form.append("title", sent.title);
            form.append("subjects", sent.subjects.join(", "));
            form.append("type", sent.type);
            form.append("room", sent.room);
            form.append("date", new Date(sent.date).toISOString());
            form.append("meta", JSON.stringify({ ...sent, date: new Date(sent.date).toISOString() }));
        }
        headers.delete("Content-Type"); // the browser adds it, with the boundary
        body = form;
    }
    const res = await request(url, { method: cfg.method === "PUT" ? "PUT" : "POST", headers, body, signal }, { key: cfg.key });

    let link: unknown;
    if (cfg.answer === "template") link = fillTemplate(need(cfg.publicUrl, "public address"), values);
    else if (cfg.answer === "text") link = (await res.text()).trim();
    else link = need(cfg.path, "link path").split(".").reduce<any>((node, part) => node?.[part], await readJson(res).catch(() => undefined));
    if (typeof link !== "string" || !link) throw new PhotoError("The answer had no link in it. Check where the link is, in the settings.");
    try {
        return safeUrl(link);
    } catch {
        throw new PhotoError("The link that came back isn't an https address, so the chat won't show it.");
    }
}

const asText = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;

/** A date as it may come: milliseconds, seconds, or text. */
function asDate(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value;
    const parsed = typeof value === "string" ? Date.parse(value) : NaN;
    return Number.isNaN(parsed) ? undefined : parsed;
}

/** One entry of the list as the host gave it: a bare link, or an object with the link and any of the labels, under the
 *  names they were uploaded with (or the usual others). Anything that isn't an https link is left out. */
export function historyItem(raw: unknown): HistoryItem | null {
    const item = typeof raw === "string" ? { url: raw } : raw as Record<string, unknown> | null;
    if (!item || typeof item !== "object") return null;
    let url: string;
    try {
        url = safeUrl(asText(item.url ?? item.link ?? item.src) ?? "");
    } catch {
        return null;
    }
    const subjects = item.subjects ?? item.people;
    return {
        url,
        title: asText(item.title ?? item.name),
        subjects: Array.isArray(subjects) ? subjects.map(asText).filter((s): s is string => !!s)
            : (asText(subjects)?.split(",").map(s => s.trim()).filter(s => !!s) ?? []),
        type: asText(item.type),
        room: asText(item.room),
        date: asDate(item.date ?? item.created ?? item.createdAt ?? item.time),
    };
}

/** The photos uploaded before, newest first, from the host's list. */
export async function fetchHistory(cfg: ShareConfig, signal?: AbortSignal): Promise<HistoryItem[]> {
    if (hosted(cfg)) return sortNewest(await s3History(cfg, signal));
    const values = { key: cfg.key ?? "" };
    const url = safeUrl(fillTemplate(need(cfg.historyUrl, "history address"), values) as string);
    const res = await request(url, { method: "GET", headers: headersFor(cfg, values), signal }, { key: cfg.key });
    const json = await readJson(res).catch(() => undefined);
    const list = cfg.historyPath?.trim() ? cfg.historyPath.trim().split(".").reduce<any>((node, part) => node?.[part], json) : json;
    if (!Array.isArray(list)) throw new PhotoError("The history answer wasn't a list. Check where the list is, in the settings.");
    return sortNewest(list.map(historyItem).filter((i): i is HistoryItem => !!i));
}

/** Newest first where there are dates; the host's own order, as it is, where there aren't. */
function sortNewest(items: HistoryItem[]): HistoryItem[] {
    return items.some(i => i.date) ? items.sort((a, b) => (b.date ?? 0) - (a.date ?? 0)) : items;
}

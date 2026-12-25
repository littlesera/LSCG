// Uploading straight to an S3-style bucket (Cloudflare R2, AWS S3, Backblaze B2, MinIO and the like) from the browser: requests
// are signed here with the player's own access key, so no server of theirs is needed in between. The labels of a photo live in
// its file name, which the history reads back by listing the bucket.
import { PhotoError, request, safeUrl } from "./providers";
import type { HistoryItem, ShareConfig } from "./share";

/** The header a file's labels are kept in. A bucket's CORS policy has to expose it for a page to read it. */
export const LABELS_HEADER = "x-amz-meta-lscg";

const encoder = new TextEncoder();

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");

async function sha256(text: string): Promise<string> {
    return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

async function hmac(key: ArrayBuffer | Uint8Array, text: string): Promise<ArrayBuffer> {
    const imported = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return crypto.subtle.sign("HMAC", imported, encoder.encode(text));
}

/** Percent-encoding as signing wants it: everything but letters, digits and - _ . ~ (and / where it separates a path). */
export function uriEncode(text: string, keepSlash = false): string {
    const encoded = encodeURIComponent(text).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return keepSlash ? encoded.replaceAll("%2F", "/") : encoded;
}

export interface SignedRequest {
    method: string;
    url: string;
    region: string;
    accessKey: string;
    secretKey: string;
    now?: Date;
    /** Any other headers to sign, such as Range. */
    headers?: Record<string, string>;
    /** The hash of the body, or UNSIGNED-PAYLOAD (fine over https, and it spares reading the whole picture). */
    payloadHash?: string;
}

/** The headers to send with a request for it to be accepted: Authorization, and the date and payload hash it covers. */
export async function signRequest(req: SignedRequest): Promise<Record<string, string>> {
    const url = new URL(req.url);
    const amzDate = (req.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, "");
    const day = amzDate.slice(0, 8);
    const payloadHash = req.payloadHash ?? "UNSIGNED-PAYLOAD";
    const signed: Record<string, string> = {
        ...Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()])),
        host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate,
    };
    const names = Object.keys(signed).sort();
    const path = url.pathname.split("/").map(part => uriEncode(decodeURIComponent(part))).join("/");
    const pairs: [string, string][] = [];
    url.searchParams.forEach((v, k) => pairs.push([uriEncode(k), uriEncode(v)]));
    const query = pairs.sort(([a, av], [b, bv]) => a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0).map(([k, v]) => `${k}=${v}`).join("&");
    const canonical = [req.method, path, query, ...names.map(n => `${n}:${signed[n]}`), "", names.join(";"), payloadHash].join("\n");
    const scope = `${day}/${req.region}/s3/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonical)].join("\n");
    let key = await hmac(encoder.encode(`AWS4${req.secretKey}`), day);
    for (const part of [req.region, "s3", "aws4_request"]) key = await hmac(key, part);
    const signature = hex(await hmac(key, toSign));
    return {
        ...req.headers,
        "x-amz-content-sha256": payloadHash,
        "x-amz-date": amzDate,
        Authorization: `AWS4-HMAC-SHA256 Credential=${req.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
    };
}

/** Whether a bucket host has what it needs to try. */
export function s3Configured(cfg: ShareConfig): boolean {
    const common = !!(cfg.bucket?.trim() && cfg.accessKey?.trim() && cfg.secretKey?.trim() && cfg.publicBase?.trim());
    return common && (cfg.host === "r2" ? !!cfg.account?.trim() : !!cfg.endpoint?.trim());
}

function need(value: string | undefined, what: string): string {
    if (!value?.trim()) throw new PhotoError(`Set the ${what} in the Photolab settings first.`);
    return value.trim();
}

/** Where the bucket is, and the region its requests are signed for. */
export function s3Target(cfg: ShareConfig): { base: string; region: string } {
    if (cfg.host === "r2") {
        const account = need(cfg.account, "account ID");
        if (!/^[0-9a-z-]+$/i.test(account)) throw new PhotoError("The account ID is only letters, digits and dashes: copy it from the Cloudflare dashboard.");
        return { base: `https://${account}.r2.cloudflarestorage.com`, region: "auto" };
    }
    return { base: safeUrl(need(cfg.endpoint, "endpoint")).replace(/\/+$/, ""), region: cfg.region?.trim() || "us-east-1" };
}

/** Folder names end with a slash, and don't start with one. */
function folder(cfg: ShareConfig): string {
    const prefix = (cfg.prefix ?? "").trim().replace(/^\/+/, "");
    return prefix && !prefix.endsWith("/") ? `${prefix}/` : prefix;
}

/** The address of the bucket or one of its files. */
function bucketUrl(cfg: ShareConfig, key = ""): { url: string; region: string } {
    const { base, region } = s3Target(cfg);
    const path = key.split("/").map(encodeURIComponent).join("/");
    return { url: `${base}/${encodeURIComponent(need(cfg.bucket, "bucket"))}${key ? `/${path}` : ""}`, region };
}

/** The link a file in the bucket is seen at. */
export function publicLink(cfg: ShareConfig, key: string): string {
    const base = safeUrl(need(cfg.publicBase, "public address")).replace(/\/+$/, "");
    return `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** An error's text, with the keys taken out and an S3 error's code and message pulled from its XML. */
function plain(error: unknown, cfg: ShareConfig): PhotoError {
    if (!(error instanceof PhotoError)) return new PhotoError("Something went wrong with the upload.");
    let message = error.message;
    const code = /<Code>([^<]+)<\/Code>/.exec(message)?.[1];
    if (code) {
        const detail = /<Message>([^<]*)<\/Message>/.exec(message)?.[1];
        message = `${message.slice(0, message.indexOf(":") > 0 ? message.indexOf(":") : message.length)}: ${code}${detail ? `: ${detail}` : ""}`;
    }
    for (const secret of [cfg.accessKey, cfg.secretKey]) if (secret?.trim()) message = message.split(secret.trim()).join("***");
    return new PhotoError(message, error.refused);
}

/** Puts one file in the bucket, under the folder, and returns the link to it. */
export async function s3Upload(blob: Blob, name: string, cfg: ShareConfig, signal?: AbortSignal, meta?: string): Promise<string> {
    const key = `${folder(cfg)}${name}`;
    const { url, region } = bucketUrl(cfg, key);
    try {
        const headers = await signRequest({
            method: "PUT", url, region, accessKey: need(cfg.accessKey, "access key"), secretKey: need(cfg.secretKey, "secret key"),
            headers: meta ? { [LABELS_HEADER]: meta } : undefined,
        });
        headers["Content-Type"] = blob.type || "application/octet-stream";
        await request(url, { method: "PUT", headers, body: blob, signal }, { key: cfg.secretKey });
    } catch (error) {
        throw plain(error, cfg);
    }
    return publicLink(cfg, key);
}

/** The file's key in the bucket, from what follows the public address in its link. A "." or ".." in it would be folded away by the address
 *  it's put in, and the request would go to some other file: those, and what can't be read, are refused. */
function keyOfLink(path: string): string {
    let parts: string[];
    try {
        parts = path.split("/").map(decodeURIComponent);
    } catch {
        throw new PhotoError("That link isn't a file in this bucket.");
    }
    if (!path || parts.some(part => part === "." || part === "..")) throw new PhotoError("That link isn't a file in this bucket.");
    return parts.join("/");
}

/** Takes a file back out of the bucket, given the link it was uploaded to. */
export async function s3Remove(link: string, cfg: ShareConfig, signal?: AbortSignal): Promise<void> {
    const base = `${safeUrl(need(cfg.publicBase, "public address")).replace(/\/+$/, "")}/`;
    if (!link.startsWith(base)) throw new PhotoError("That file isn't under this bucket's public address.");
    const key = keyOfLink(link.slice(base.length));
    const { url, region } = bucketUrl(cfg, key);
    try {
        const headers = await signRequest({ method: "DELETE", url, region, accessKey: need(cfg.accessKey, "access key"), secretKey: need(cfg.secretKey, "secret key") });
        await request(url, { method: "DELETE", headers, signal }, { key: cfg.secretKey });
    } catch (error) {
        throw plain(error, cfg);
    }
}

const IMAGE = /\.(jpe?g|png|webp|gif)$/i;

const words = (slugged: string) => slugged.split("-").filter(w => !!w).map(w => `${w[0].toUpperCase()}${w.slice(1)}`).join(" ");

/** What a file's name says about it: date, room, who's in it and what kind, as it was named on upload. */
export function itemFromKey(key: string, link: string, modified?: number): HistoryItem {
    const base = (key.split("/").pop() ?? "").replace(/\.[^.]+$/, "");
    const parts = base.split("__");
    if (parts.length !== 5 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[0])) {
        // The short name: who in words, "_", the photo's name, and a number for a picture made from it.
        const short = /^(.+)_([0-9a-z]{6,16})(?:-(\d+))?$/.exec(base);
        return short
            ? { url: link, title: words(short[1]) || undefined, subjects: [], date: modified, ref: short[2], n: short[3] ? Number(short[3]) : undefined }
            : { url: link, subjects: [], date: modified };
    }
    const [day, room, subjects, type] = parts;
    return {
        url: link,
        subjects: subjects.split("~").filter(s => !!s).map(words),
        type: words(type) || undefined,
        room: words(room) || undefined,
        date: modified ?? Date.parse(`${day}T12:00:00Z`),
    };
}

/** What a file's labels header says, if it's one of ours. */
export function itemFromMeta(header: string | null | undefined, link: string, modified?: number): Partial<HistoryItem> | undefined {
    if (!header) return undefined;
    try {
        const meta = JSON.parse(decodeURIComponent(header)) as Record<string, unknown>;
        if (meta?.v !== 1) return undefined;
        const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;
        return {
            url: link,
            title: text(meta.t), type: text(meta.y), room: text(meta.r),
            subjects: Array.isArray(meta.s) ? meta.s.map(text).filter((s): s is string => !!s) : [],
            date: typeof meta.d === "number" ? meta.d : modified,
            ref: text(meta.g), n: typeof meta.n === "number" ? meta.n : undefined,
        };
    } catch {
        return undefined;
    }
}

/** How many of the newest photos have their labels read from the bucket, a request each. Older ones show what their names say. */
const DETAILED = 60;
const AT_ONCE = 6;

/** The photos in the bucket's folder, as listed by the bucket. One page of up to a thousand. */
export async function s3History(cfg: ShareConfig, signal?: AbortSignal): Promise<HistoryItem[]> {
    const { url: base, region } = bucketUrl(cfg);
    const prefix = folder(cfg);
    const url = `${base}?list-type=2&max-keys=1000${prefix ? `&prefix=${encodeURIComponent(prefix)}` : ""}`;
    let text: string;
    try {
        const headers = await signRequest({ method: "GET", url, region, accessKey: need(cfg.accessKey, "access key"), secretKey: need(cfg.secretKey, "secret key") });
        text = await (await request(url, { method: "GET", headers, signal }, { key: cfg.secretKey })).text();
    } catch (error) {
        throw plain(error, cfg);
    }
    const doc = new DOMParser().parseFromString(text, "text/xml");
    const found = Array.from(doc.getElementsByTagName("Contents")).flatMap(entry => {
        const key = entry.getElementsByTagName("Key")[0]?.textContent ?? "";
        if (!IMAGE.test(key)) return [];
        const modified = Date.parse(entry.getElementsByTagName("LastModified")[0]?.textContent ?? "");
        return [{ key, item: itemFromKey(key, publicLink(cfg, key), Number.isNaN(modified) ? undefined : modified) }];
    });
    // The listing doesn't say what a file's labels are: they're read from the file itself, for the newest. Where that can't be done
    // (the policy doesn't expose the header, or a file has none), the name still says what it can.
    const newest = [...found].sort((a, b) => (b.item.date ?? 0) - (a.item.date ?? 0)).slice(0, DETAILED);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, newest.length) }, async () => {
        while (next < newest.length && !signal?.aborted) {
            const entry = newest[next++];
            try {
                const { url: target } = bucketUrl(cfg, entry.key);
                const headers = await signRequest({ method: "HEAD", url: target, region, accessKey: need(cfg.accessKey, "access key"), secretKey: need(cfg.secretKey, "secret key") });
                const res = await request(target, { method: "HEAD", headers, signal }, { key: cfg.secretKey });
                const meta = itemFromMeta(res.headers.get(LABELS_HEADER), entry.item.url, entry.item.date);
                if (meta) entry.item = { ...entry.item, ...Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)) };
            } catch { /* what the name says will do */ }
        }
    }));
    return found.map(entry => entry.item);
}

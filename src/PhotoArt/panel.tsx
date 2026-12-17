// The photo flyout: what Take Photo shows, in a corner of the game instead of a new tab. With external processing on it also
// holds that photo's send button or hand-off. Photos live in memory, so a reload drops them.
//
// Hand-off: you attach, submit and save in ChatGPT (or send it to someone) yourself. Nothing here touches the other
// site beyond opening a tab, whose link can carry the prompt.
import { h } from "tsx-dom";
import { PhotoStore, SavedJob, SavedPhoto } from "./store";
import { downloadBlob } from "utils";
import { SELFIE_VIEWPOINT, styleHold } from "./quality";
import { NATURAL_POSE, NOTES_LABEL, ONLY_AS_SHOWN, referenceFirst } from "./shot";
import { icon, IconName } from "./icons";
import { addPick, MAX_GALLERY, openStacks, postGallery, sendList, Stack, StackHost, StackItem, stacksFromHistory } from "./stacks";
import { askPassphrase } from "./unlock";
import { slug } from "./share";
import { HistoryItem, newRef, ShareCheck, ShareLabels } from "./share";

export { NATURAL_POSE };
import type { PromptValues } from "./describe";
import type { PhotoZone } from "./framing";

export interface HandOffPromptOptions {
    style: string;
    keepDesign: boolean;
    keepBackground: boolean;
    creative: boolean;
}

export const DEFAULT_HANDOFF_STYLE = "semi-realistic painterly";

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

export interface HandOff {
    prompt: string;
    /** What the link carries instead, where the whole prompt is too long for it (see shortForLink). */
    linkPrompt?: string;
    /** Where the open button goes; no button unless it's https. */
    link: string;
    /** Whether a ChatGPT link carries the prompt, to fill in its message box. */
    fill: boolean;
    warning?: string;
    /** Why this photo may no longer be handed over, asked each time it's shown or used. */
    blocked: () => string | null;
}

export function isChatGpt(link: string): boolean {
    return /^https:\/\/chatgpt\.com(\/|\?|#|$)/i.test(link);
}

/** Longer addresses get rejected. */
const MAX_LINK = 8000;

/** The link with the prompt in its query. Commas, colons, brackets and the like may stand there as they are: encoded as a form
 *  would be, each takes three characters of the little room there is. */
function withPrompt(link: string, prompt: string): string {
    const url = new URL(link);
    url.searchParams.delete("prompt");
    const value = encodeURIComponent(prompt).replace(/%20/g, "+").replace(/%(2C|3A|3B|40|3F|2F|24)/g, code => decodeURIComponent(code));
    url.search = `${url.search ? `${url.search}&` : "?"}prompt=${value}`;
    return url.href;
}

/** ChatGPT reads ?prompt= into its message box. It isn't a documented feature, and a link can't carry the picture. */
export function handOffUrl({ link, prompt, linkPrompt, fill }: HandOff): string {
    if (!fill || !isChatGpt(link)) return link;
    const url = withPrompt(link, linkPrompt ?? prompt);
    return url.length > MAX_LINK ? link : url;
}

/** What a ChatGPT link can carry of a prompt too long for it: general advice is left out, one block of `spare` at a time and in
 *  that order, until it fits. Nothing where the whole prompt fits, or there's no link to carry it. */
export function shortForLink(link: string, prompt: string, spare: string[]): string | undefined {
    if (!isChatGpt(link) || withPrompt(link, prompt).length <= MAX_LINK) return undefined;
    let short = prompt;
    for (const block of spare) {
        if (block) short = short.replace(block, "").replace(/\n{3,}/g, "\n\n").trim();
        if (withPrompt(link, short).length <= MAX_LINK) break;
    }
    return short;
}

/** One backend a photo can be sent to from "Make a rendering": ticked to send it there, or greyed with why it can't be. */
export interface MakeOption {
    id: string;
    label: string;
    checked: boolean;
    disabled?: boolean;
    note?: string;
}

/** A photo suite's choices: one backend, and which parts to send it, one request for each. */
export interface SuiteMenu {
    backends: { id: string; label: string }[];
    backend: string;
    pickBackend: (id: string) => void;
    zones: { id: PhotoZone; label: string; checked: boolean; disabled?: boolean; note?: string }[];
    tick: (id: PhotoZone, checked: boolean) => void;
    tickAll: (checked: boolean) => void;
    send: () => void;
    /** While it's going: which request this is, of how many, and of what. */
    running?: { at: number; of: number; label: string; stopping: boolean; stop: () => void };
}

/** What a picture is of, where that differs from its photo. */
export interface RenderKind {
    title: string;
    type: string;
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A picture made from a photo: it shares the photo's slot rather than taking a new one. */
export interface PhotoRender {
    id: number;
    photo: Blob;
    url: string;
    title: string;
    /** Where it's been uploaded to, if it has. */
    link?: string;
    /** What was sent to the backend to make it, to read under "Show prompt". */
    sent?: string;
    /** Which backend made it, as it's named for people: its hover text. */
    from?: string;
    /** What it's of, if not what its photo is of. */
    type?: string;
    /** The reference picture the backend was shown, cropped and padded for it, to read under "More". */
    reference?: Blob;
    /** Where its backend was in the player's order when it was made. Renderings sit in the strip in that order, whichever comes back first. */
    rank?: number;
    /** Its number among the renderings of the photo, which stays with it: it's in the name it's uploaded under. */
    n?: number;
    /** Its address, made when it's first looked at. */
    referenceUrl?: string;
}

/** What the flyout can do about sharing, given by the module: it knows the settings, the room and who's allowed what. */
export interface PhotoSharer {
    /** Whether somewhere to upload to has been set. */
    ready(): boolean;
    /** Why a photo of this kind may not be uploaded or shared now, if it may not. */
    blocked(check: ShareCheck | undefined): string | null;
    /** The keys are saved with the account, and need a passphrase to use here. */
    locked(): boolean;
    /** Rejects with why if the passphrase is wrong. */
    unlock(passphrase: string): Promise<void>;
    /** Resolves to the link. */
    upload(photo: Blob, labels?: ShareLabels): Promise<string>;
    /** Whether an upload can be taken back off the host. Only a bucket can. */
    canRemove?(): boolean;
    /** Takes an upload off the host, given its link. Rejects with why if it couldn't. */
    remove?(link: string): Promise<boolean>;
    /** Whether there is somewhere to read the uploaded photos from. */
    hasHistory(): boolean;
    history(): Promise<HistoryItem[]>;
    /** Who's in the room besides you. */
    people(): { id: number; name: string; title?: string }[];
    /** Why a link couldn't be posted there now, if it couldn't. */
    cannotSend?(to: number | "room"): string | null;
    toRoom(link: string): void;
    /** A message if it couldn't be sent. */
    toPerson(id: number, link: string): string | null;
}

type PhotoPart = PhotoEntry | PhotoRender;

/** What a photo is: whether it may be uploaded, and what to call it there. */
export interface PhotoAbout {
    check: ShareCheck;
    labels: ShareLabels;
    /** What it was taken as, kept with it to make more from it after a reload. */
    job?: SavedJob;
    /** The same for a photo suite, for each part. */
    suiteJobs?: Partial<Record<PhotoZone, SavedJob>>;
}

export interface PhotoEntry {
    /** Its key in the saved photos. */
    readonly id: number;
    readonly photo: Blob;
    readonly url: string;
    readonly title: string;
    /** Where it's been uploaded to, if it has: its renders have their own. */
    link?: string;
    /** What the photo shows, which decides whether it may be uploaded. Its renders go by it. */
    check?: ShareCheck;
    /** Who, what, where and when, to go with it when it's uploaded. */
    labels?: ShareLabels;
    /** What it was taken as, saved with it, so "Make a rendering" comes back after a reload. */
    job?: SavedJob;
    suiteJobs?: Partial<Record<PhotoZone, SavedJob>>;
    /** What "Make a rendering" offers for a photo suite. */
    suite?: SuiteMenu;
    /** Renderings being made: a place is held for each in the strip until it comes back. */
    pending?: { id: number; label: string; rank?: number }[];
    /** Which of the rail's menus is open, kept across redraws. */
    menu?: "share" | "make" | "more";
    note: string;
    /** What can be sent to a backend, for "Make a rendering", and what to do with the ones ticked. */
    makes?: MakeOption[];
    onMake?: (ids: string[]) => void;
    /** Being made from in the camera roll, so what comes back stays there rather than bringing up the flyout. */
    fromRoll?: boolean;
    /** Poses to pick from for the next rendering, where the photo has them: `selected` is -1 for a random one. */
    pose?: { options: string[]; selected: number; pick: (index: number) => void };
    handOff?: HandOff;
    /** What is being sent, or was sent without a picture coming back, for this photo. A picture that does come back keeps
     *  what it was made from, so each shows its own; this is read under "Show prompt" with the photo itself. */
    sent?: string;
    /** Whether the prompt is showing in "More", kept across redraws. */
    promptOpen?: boolean;
    /** The same for the reference picture. */
    referenceOpen?: boolean;
    /** A delete that's waiting to be confirmed: of the picture showing (by its id), or of the photo and everything made from it. */
    confirming?: { kind: "picture" | "stack"; of: number };
    /** What came back from it, oldest first. */
    renders: PhotoRender[];
    /** Which of the renders is showing, or -1 for the photo itself. */
    shown: number;
}

/** The oldest photos are dropped past this many. */
const MAX_PHOTOS = 10;

/** When a photo was taken, short: the time alone for today's ("2:15 PM"), the day and time for any other ("Dec 9, 2:15 PM"). */
export function whenTaken(ms: number, now = Date.now()): string {
    const at = new Date(ms);
    const today = at.toDateString() === new Date(now).toDateString();
    return at.toLocaleString(undefined, today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A square button showing one of the game's icons. Any text is kept for screen readers, but not drawn. */
function iconButton(icon: "Close" | "Minimize" | "Prev" | "Next", label: string, onClick: () => void, text = ""): HTMLButtonElement {
    return <button type="button" class={`lscg-photo-button lscg-photo-icon lscg-photo-icon-${icon.toLowerCase()}`}
        aria-label={label} title={label} onClick={onClick}>{text}</button> as HTMLButtonElement;
}

/** Shows a picture full size. Given the others it's one of, they can be stepped through, by the buttons or the arrow keys. */
export function viewImage(url: string, title = "Photo", all: string[] = [url]): void {
    const dialog = <dialog class="lscg-photo-viewer" aria-label="Photo" /> as HTMLDialogElement;
    const heading = <b>{title}</b> as HTMLElement;
    const image = <img src={url} alt="Photo" /> as HTMLImageElement;
    let at = all.indexOf(url);
    const step = (by: number) => {
        at = (at + by + all.length) % all.length;
        image.src = all[at];
        heading.textContent = `Photo ${at + 1} of ${all.length}`;
    };
    const several = all.length > 1 && at >= 0;
    dialog.append(
        <div class="lscg-photo-header">{heading}
            {several ? iconButton("Prev", "Previous photo", () => step(-1)) : null}
            {several ? iconButton("Next", "Next photo", () => step(1)) : null}
            {iconButton("Close", "Close", () => dialog.close(), "\u2715")}
        </div> as HTMLElement,
        image,
    );
    if (several) dialog.addEventListener("keydown", event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation(); // the game has its own uses for the arrows
        step(event.key === "ArrowLeft" ? -1 : 1);
    });
    // A click on the dimmed game behind it closes too.
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
}

class PhotoPanel {
    private _entries: PhotoEntry[] = [];
    private _index = 0;
    private _minimized = false;
    private _root: HTMLElement | null = null;
    private _store: PhotoStore | null = null;
    private _nextId = Date.now();
    private _uploads = new Map<number, Promise<string | null>>();
    /** Picked for a gallery, here or in the camera roll, by address. */
    private readonly _picks = new Map<string, StackItem>();
    private _sendingGallery = false;
    /** Set by the module while there's somewhere to share to. */
    sharer: PhotoSharer | null = null;
    /** Opens Photolab's settings, and says why it couldn't. Set by the module, which knows about the settings screens. */
    openSettings: (() => Promise<string | null>) | null = null;
    /** Set by the module: photos brought back from storage, to offer making more from those that kept what they were taken as. */
    onRestore: ((entries: PhotoEntry[]) => void) | null = null;

    get current(): PhotoEntry | undefined {
        return this._entries[this._index];
    }

    get count(): number {
        return this._entries.length;
    }

    /** Whether a photo is still here: not deleted, or dropped for newer ones. */
    has(entry: PhotoEntry): boolean {
        return this._entries.includes(entry);
    }

    /** A new photo, or with `of`, a picture made from that one, which joins its slot and is shown in it. One with a `kind` is one of
     *  many on their way, so it doesn't bring the flyout up, or away from the photo you're looking at. */
    add(photo: Blob, title: string, of?: PhotoEntry, about?: PhotoAbout, sent?: string, from?: string, reference?: Blob, rank?: number, kind?: RenderKind): PhotoEntry {
        const source = of && this._entries.includes(of) ? of : undefined; // gone if it was trimmed meanwhile
        // Already up, and showing the photos: a rendering coming back is no reason to bring it up again.
        const open = !!this._root?.isConnected && !this._minimized;
        const id = this._nextId++;
        const url = URL.createObjectURL(photo);
        const entry: PhotoEntry = source ?? { id, photo, url, title, check: about?.check, labels: about?.labels && { ...about.labels, ref: newRef() }, job: about?.job, suiteJobs: about?.suiteJobs, note: "", renders: [], shown: -1 };
        let part: PhotoPart = entry;
        if (source) {
            // A picture made from a photo keeps its title: "Booty pic of Alice". It takes its place by its backend's order (after any
            // of the same backend), and its number stays its own, whatever is put before it later.
            const made: PhotoRender = { id, photo, url, title: kind?.title ?? source.title, type: kind?.type, sent, from, reference, rank, n: Math.max(0, ...source.renders.map((r, at) => r.n ?? at + 1)) + 1 };
            part = made;
            let at = source.renders.length;
            while (at > 0 && (source.renders[at - 1].rank ?? -1) > (rank ?? Infinity)) at--;
            source.renders.splice(at, 0, made);
            if (sent !== undefined && source.sent === sent) { source.sent = undefined; this.save(source); } // it's the picture's now
            source.shown = at;
            this.saveRender(source, made);
        } else {
            this._entries.push(entry);
            this.save(entry);
            this.trim();
        }
        const quiet = !!source && !!kind;
        if (!quiet) this._index = this._entries.indexOf(entry);
        // Made from the camera roll, it lands there: the flyout isn't brought up over it.
        if (quiet || source?.fromRoll) this.refresh();
        else {
            this._minimized = false;
            this.render();
            if (!source || !open) this.slideUp();
        }
        // Every photo and picture goes to the storage host once there is one: setting it up is what turns this on.
        // It says nothing unless it fails, so it doesn't talk over what's being said about the photo.
        if (this.sharer?.ready()) void this.upload(entry, part, true);
        return entry;
    }

    /** A saved file's name, without the extension: who's in it and what kind of photo, like "alice-booty-pic". A picture made
     *  from the photo adds its number, and the time keeps two saves of the same thing apart. */
    private fileBase(entry: PhotoEntry, shown: PhotoPart): string {
        const { subjects = [] } = entry.labels ?? {};
        const type = (shown as PhotoRender).type ?? entry.labels?.type ?? "";
        const words = [slug(subjects.join(" ")), slug(type)].filter(Boolean);
        if (!words.length) words.push(slug(entry.title) || "photo");
        const at = entry.renders.indexOf(shown as PhotoRender);
        if (at >= 0) words.push(`rendering-${at + 1}`);
        return `${words.join("-")}-${Date.now()}`;
    }

    /** Holds a place in the strip for a rendering on its way from `label`. Call what it returns when it has come back, or failed. */
    pending(entry: PhotoEntry, label: string, rank?: number): () => void {
        const mark = { id: this._nextId++, label, rank };
        (entry.pending ??= []).push(mark);
        this.refresh();
        return () => {
            const at = entry.pending?.indexOf(mark) ?? -1;
            if (at < 0) return;
            entry.pending!.splice(at, 1);
            this.refresh();
        };
    }

    update(entry: PhotoEntry, changes: Partial<Pick<PhotoEntry, "note" | "makes" | "onMake" | "pose" | "handOff" | "sent" | "suite" | "menu">>): void {
        Object.assign(entry, changes);
        if (changes.sent !== undefined) this.save(entry);
        this.refresh(); // not reopened if you've closed it
    }

    /** The oldest photos go, here and from the saved ones. */
    private trim(): void {
        while (this._entries.length > MAX_PHOTOS) {
            const old = this._entries.shift()!;
            for (const part of [old, ...old.renders]) {
                URL.revokeObjectURL(part.url);
                if ((part as PhotoRender).referenceUrl) URL.revokeObjectURL((part as PhotoRender).referenceUrl!);
                void this._store?.remove(part.id).catch(() => undefined);
            }
        }
    }

    private save(entry: PhotoEntry): void {
        void this._store?.put({ id: entry.id, title: entry.title, photo: entry.photo, sent: entry.sent, savedAt: entry.id, link: entry.link, check: entry.check, labels: entry.labels, job: entry.job, suiteJobs: entry.suiteJobs })
            .catch(error => console.warn("LSCG: Photolab couldn't save a photo", error)); // a full disk or a private window
    }

    private saveRender(entry: PhotoEntry, render: PhotoRender): void {
        void this._store?.put({ id: render.id, title: render.title, photo: render.photo, of: entry.id, savedAt: render.id, link: render.link, sent: render.sent, from: render.from, reference: render.reference, rank: render.rank, n: render.n, type: render.type })
            .catch(error => console.warn("LSCG: Photolab couldn't save a photo", error));
    }

    /** Starts keeping photos in `store` (or stops, with none), and brings back the ones already in it, without opening the
     *  flyout. What's here now is saved too, so turning it on keeps this session's photos. */
    async keep(store: PhotoStore | null): Promise<void> {
        this._store = store;
        if (!store) return;
        this._entries.forEach(entry => { this.save(entry); entry.renders.forEach(render => this.saveRender(entry, render)); });
        let saved: SavedPhoto[];
        try {
            saved = await store.load();
        } catch (error) {
            console.warn("LSCG: Photolab couldn't read the saved photos", error);
            return;
        }
        if (this._store !== store) return; // changed while it loaded
        const here = new Set(this._entries.flatMap(entry => [entry.id, ...entry.renders.map(render => render.id)]));
        const fresh = saved.filter(s => !here.has(s.id) && s.photo?.size);
        // A picture whose photo is gone from the store is a photo of its own.
        const isRender = (s: SavedPhoto) => s.of !== undefined && (here.has(s.of) || fresh.some(p => p.id === s.of));
        const slots = new Map<number, PhotoEntry>(this._entries.map(entry => [entry.id, entry]));
        const restored = fresh.filter(s => !isRender(s)).map((s): PhotoEntry => {
            const entry: PhotoEntry = { id: s.id, photo: s.photo, url: URL.createObjectURL(s.photo), title: s.title, note: "", sent: s.sent, link: s.link, check: s.check, labels: s.labels, job: s.job, suiteJobs: s.suiteJobs, renders: [], shown: -1 };
            slots.set(entry.id, entry);
            return entry;
        });
        for (const s of fresh.filter(isRender)) {
            const slot = slots.get(s.of!);
            if (!slot) continue;
            slot.renders.push({ id: s.id, photo: s.photo, url: URL.createObjectURL(s.photo), title: s.type ? s.title : slot.title, type: s.type, link: s.link, sent: s.sent, from: s.from, reference: s.reference, rank: s.rank, n: s.n ?? slot.renders.length + 1 }); // pictures saved before this kept their own title
            slot.shown = slot.renders.length - 1;
        }
        // In the order of their backends again, as they were set down. (Stable, so those of one backend stay as they came.)
        for (const slot of slots.values()) if (slot.renders.length > 1) {
            const showing = slot.renders[slot.shown];
            slot.renders.sort((a, b) => (a.rank ?? -1) - (b.rank ?? -1));
            slot.shown = Math.max(-1, slot.renders.indexOf(showing));
        }
        // Before each picture kept its own, the photo held the last one sent: that was the last picture's.
        for (const slot of slots.values()) {
            const last = slot.renders.at(-1);
            if (last && !last.sent && slot.sent) { last.sent = slot.sent; slot.sent = undefined; }
        }
        const current = this.current;
        this._entries = [...restored, ...this._entries].sort((a, b) => a.id - b.id);
        this._nextId = Math.max(this._nextId, ...this._entries.map(entry => entry.id + 1));
        this.trim();
        this._index = current ? Math.max(0, this._entries.indexOf(current)) : this._entries.length - 1;
        this.refresh();
        const back = restored.filter(entry => this._entries.includes(entry));
        if (back.length) this.onRestore?.(back);
    }

    /** Deletes every saved photo, and the ones in the flyout. */
    async deleteSaved(): Promise<void> {
        await this._store?.clear();
        this.close();
    }

    /** Opens the flyout on the photos kept, if there are any. */
    show(): boolean {
        if (!this.count) return false;
        this._minimized = false;
        this.render();
        return true;
    }

    /** Shrinks the flyout to a tab that opens it again. */
    private minimize(): void {
        this._minimized = true;
        this.render();
    }

    /** Hides it altogether. The photos are kept, and come back with the next one taken. */
    private dismiss(): void {
        window.removeEventListener("keydown", this.onKey, true);
        document.removeEventListener("click", this.onClickAway, true);
        document.removeEventListener("paste", this.onPaste, true);
        this._root?.remove();
        this._root = null;
    }

    /** Puts it away and forgets the photos. */
    close(): void {
        this.dismiss();
        this._entries.forEach(entry => [entry, ...entry.renders].forEach(part => URL.revokeObjectURL(part.url)));
        this._entries = [];
        this._index = 0;
    }

    /** Esc closes what's on top: the full-size view, then an open menu, then the flyout, down to its tab. The game
     *  doesn't also get it. */
    /** A click anywhere off an open menu closes it. The buttons that open menus are left to open or close their own, and a click inside
     *  the menu is its own. It's seen before whatever was clicked is, but only closes the menu: what was clicked still gets its click. */
    private readonly onClickAway = (event: Event): void => {
        const entry = this.current;
        if (!entry?.menu || !this._root?.isConnected) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest(".lscg-photo-popover, [aria-expanded]")) return;
        entry.menu = undefined;
        this.render();
    };

    private readonly onKey = (event: KeyboardEvent): void => {
        if (event.key !== "Escape" || event.repeat || this._minimized || !this._root?.isConnected) return;
        const viewer = document.querySelector<HTMLDialogElement>(".lscg-photo-viewer");
        const entry = this.current;
        // Another dialog over the game has the first claim on it.
        if (!viewer && document.querySelector("dialog[open]")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        // As the browser would: a dialog with something open on top of it closes that instead.
        if (viewer) { if (viewer.dispatchEvent(new Event("cancel", { cancelable: true }))) viewer.close(); }
        else if (entry?.menu) { entry.menu = undefined; this.render(); }
        else this.minimize();
    };

    /** Ctrl+V with a hand-off's menu open adds the picture pasted as its saved result. Anything else pasted, or a paste with the
     *  menu shut, goes where it was going (the chat, say). */
    private readonly onPaste = (event: ClipboardEvent): void => {
        const entry = this.current;
        if (!entry?.menu || !entry.handOff || this._minimized || !this._root?.isConnected) return;
        const picture = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith("image/"));
        if (!picture) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.add(picture, "Your saved result", entry);
    };

    /** Adds the picture on the clipboard as a hand-off's saved result. Called straight from a click: the browser may ask first. */
    private async pasteResult(entry: PhotoEntry): Promise<void> {
        let picture: Blob | undefined;
        try {
            for (const item of await navigator.clipboard.read()) {
                const type = item.types.find(t => t.startsWith("image/"));
                if (type) { picture = await item.getType(type); break; }
            }
        } catch {
            return this.say(entry, "The browser wouldn't let Photolab read the clipboard. With this menu open, press Ctrl+V instead.");
        }
        if (!picture) return this.say(entry, "There's no picture on the clipboard. Copy the image (right-click it, Copy image), then paste it here.");
        this.add(picture, "Your saved result", entry);
    }

    /** Drops the hand-off if the photo may no longer leave the game. */
    private allowed(entry: PhotoEntry): boolean {
        const reason = entry.handOff?.blocked();
        if (!reason) return true;
        entry.handOff = undefined;
        entry.note = reason;
        return false;
    }

    private say(entry: PhotoEntry, note: string): void {
        this.update(entry, { note });
    }

    /** Resolves to whether it worked. Called straight from a click, as the browser requires. */
    private copy(write: () => Promise<void>): Promise<boolean> {
        return new Promise<void>(resolve => resolve(write())).then(() => true, () => false);
    }

    private copyPhoto(photo: Blob): Promise<boolean> {
        return this.copy(() => navigator.clipboard.write([new ClipboardItem({ [photo.type]: photo })]));
    }

    private async open(entry: PhotoEntry, handOff: HandOff): Promise<void> {
        if (!this.allowed(entry)) return this.render();
        // Copied before the tab opens: the browser only lets the focused page write the clipboard.
        const copied = await this.copyPhoto(entry.photo);
        const target = handOffUrl(handOff);
        // Not "noopener": then a blocked popup looks the same as an opened one.
        const tab = window.open(target, "_blank");
        if (!tab) return this.say(entry, "The browser blocked the new tab. Allow popups for the game, then try again.");
        tab.opener = null;
        // Only say something when there's more to do than attach the photo.
        const filled = target !== handOff.link;
        if (!copied) return this.say(entry, "The browser wouldn't copy the photo: save it and attach it.");
        this.say(entry, !filled ? "Photo copied: press Ctrl+V there to attach it. Then use Copy prompt, and paste that too."
            : handOff.linkPrompt ? "The link holds a shorter prompt. For all of it, use Copy prompt." : "");
    }

    /** Opens the camera roll: what this browser kept, and what's on the host. False if there's nothing to look through. */
    showStacks(): boolean {
        if (!this._entries.length && !this.sharer?.hasHistory()) return false;
        openStacks(this.stackHost());
        return true;
    }

    /** A photo and its pictures, as a stack. */
    private stackOf(entry: PhotoEntry): Stack {
        const parts: PhotoPart[] = [entry, ...entry.renders];
        return {
            id: String(entry.id), ref: entry.labels?.ref, title: entry.title, subjects: entry.labels?.subjects ?? [], type: entry.labels?.type, room: entry.labels?.room,
            date: entry.labels?.date ?? entry.id, // the id is when it was taken
            items: parts.map((part, i) => {
                const type = (part as PhotoRender).type;
                const name = type ? `${capitalised(type)} (${i})` : undefined;
                return { url: part.url, label: name ?? (i ? `Rendering ${i}` : "Photo"), name, link: part.link, local: true, ensure: () => this.upload(entry, part) };
            }),
        };
    }

    private stackHost(): StackHost {
        const sharer = this.sharer;
        return {
            local: () => this._entries.map(entry => this.stackOf(entry)).reverse(),
            bucket: sharer?.hasHistory() ? async () => stacksFromHistory(await sharer.history()) : undefined,
            people: () => sharer?.people() ?? [],
            cannotSend: to => sharer?.cannotSend?.(to) ?? null,
            toRoom: link => sharer?.toRoom(link),
            toPerson: (id, link) => sharer?.toPerson(id, link) ?? "Couldn't send it.",
            hostRemoves: () => !!sharer?.canRemove?.() && !!sharer.remove,
            canDelete: (stack, item) => {
                const items = item === undefined ? stack.items : [stack.items[item]];
                return items.some(i => i?.local) || (!!sharer?.canRemove?.() && !!sharer.remove);
            },
            remove: async (stack, item) => {
                const entry = this._entries.find(e => String(e.id) === stack.id);
                const items = item === undefined ? stack.items : [stack.items[item]].filter(i => !!i);
                const messages: string[] = [];
                // What this browser kept goes with its own copy on the host, as in the flyout; the rest is on the host alone.
                if (entry && items.some(i => i.local)) messages.push(await this.remove(entry, item === undefined ? undefined : entry.renders[item - 1]));
                const links = items.filter(i => !i.local && i.link).map(i => i.link!);
                if (links.length) {
                    if (!sharer?.canRemove?.() || !sharer.remove) messages.push("Your host can't remove files, so what's only there stays.");
                    else {
                        const results = await Promise.allSettled(links.map(link => sharer.remove!(link)));
                        const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
                        if (failed.length) {
                            const why = failed[0].reason instanceof Error ? failed[0].reason.message : "something went wrong";
                            messages.push(`Couldn't delete ${failed.length === 1 ? "one" : `${failed.length}`} from your host: ${why}`);
                        }
                    }
                }
                return messages.filter(m => !!m).join(" ");
            },
            picks: this._picks,
            open: (stack, item) => {
                const entry = this._entries.find(e => String(e.id) === stack.id);
                if (!entry) return;
                this._index = this._entries.indexOf(entry);
                entry.shown = item - 1; // 0 is the photo
                this._minimized = false;
                this.render();
            },
            view: viewImage,
            makeFor: (stack, changed) => this.makeFor(stack.id, changed),
            watch: callback => this.watch(callback),
            closed: () => this.rollClosed(),
        };
    }

    private saveLink(entry: PhotoEntry, part: PhotoPart): void {
        if (part === entry) this.save(entry);
        else this.saveRender(entry, part as PhotoRender);
    }

    /** Uploads one picture and resolves to its link, or null, saying why in the note. Asked twice, it's still one upload.
     *  `quiet` is for the one that happens by itself: it doesn't say it's under way, or done, or that this photo may not go. */
    private upload(entry: PhotoEntry, part: PhotoPart, quiet = false): Promise<string | null> {
        const sharer = this.sharer;
        if (part.link) return Promise.resolve(part.link);
        const going = this._uploads.get(part.id);
        if (going) return going;
        if (!sharer?.ready()) {
            this.say(entry, "Set where to upload photos on Photolab's Sharing tab first.");
            return Promise.resolve(null);
        }
        const why = sharer.blocked(entry.check);
        if (why) {
            if (!quiet) this.say(entry, why);
            return Promise.resolve(null);
        }
        // A photo and what's made from it share one name, which is how they're found together later; one saved before that existed gets it now.
        if (entry.labels && !entry.labels.ref) { entry.labels.ref = newRef(); this.save(entry); }
        const made = part === entry ? undefined : part as PhotoRender;
        const labels = entry.labels && { ...entry.labels, ...(made?.type ? { title: made.title, type: made.type } : {}), n: made && (made.n ?? entry.renders.indexOf(made) + 1) };
        const job = sharer.upload(part.photo, labels).then(link => {
            part.link = link;
            this.saveLink(entry, part);
            if (!quiet) this.say(entry, "Uploaded.");
            return link;
        }, (error: unknown) => {
            this.say(entry, `Couldn't upload it: ${error instanceof Error ? error.message : "something went wrong."}`);
            return null;
        }).finally(() => {
            this._uploads.delete(part.id);
            this.refresh();
        });
        this._uploads.set(part.id, job);
        if (quiet) {
            this.refresh(); // the buttons show it's under way
        } else {
            this.say(entry, "Uploading…");
        }
        return job;
    }

    /** Uploads it first if it hasn't been, then posts the link in the room, or to one person. One click either way. */
    /** Copies the picture's link, uploading it first if it hasn't been. */
    private async copyLink(entry: PhotoEntry, part: PhotoPart): Promise<void> {
        const why = this.sharer?.blocked(entry.check);
        if (why) return this.say(entry, why);
        const link = await this.upload(entry, part);
        if (!link) return;
        this.say(entry, await this.copy(() => navigator.clipboard.writeText(link)) ? "Link copied." : "The browser wouldn't copy it.");
    }

    private async share(entry: PhotoEntry, part: PhotoPart, to?: { id: number; name: string }): Promise<void> {
        const sharer = this.sharer;
        if (!sharer) return;
        const why = sharer.blocked(entry.check) ?? sharer.cannotSend?.(to?.id ?? "room");
        if (why) return this.say(entry, why);
        const link = await this.upload(entry, part);
        if (!link) return;
        // The room can change while it uploads.
        const since = sharer.cannotSend?.(to?.id ?? "room");
        if (since) return this.say(entry, since);
        const failed = to ? sharer.toPerson(to.id, link) : (sharer.toRoom(link), null);
        this.say(entry, failed ?? (to ? `Sent to ${to.name}.` : "Shared with the room."));
    }

    /** Asks for the passphrase that opens the keys saved with the account, for a browser that has none yet. */
    private askPassphrase(): void {
        const sharer = this.sharer;
        if (!sharer) return;
        askPassphrase({
            title: "Unlock sharing",
            message: "Your keys are saved with your account, locked. Enter your passphrase to use them in this browser.",
            unlock: passphrase => sharer.unlock(passphrase),
            unlocked: () => this.render(),
        });
    }

    /** A picture in the flyout with a box in its corner to take it in or out of the gallery, where there's somewhere to send it. */
    private pickable(picture: HTMLElement, entry: PhotoEntry, at: number, label: string): HTMLElement {
        if (!this.sharer?.ready()) return picture;
        const item = this.stackOf(entry).items[at + 1]; // the photo, then its renderings
        const box = <input type="checkbox" class="lscg-photo-pick" aria-label={`${label} in the gallery`} title="Add to the gallery" /> as HTMLInputElement;
        box.checked = this._picks.has(item.url);
        box.addEventListener("change", () => {
            const full = !this._picks.delete(item.url) && !addPick(this._picks, item);
            this.say(entry, full ? `A gallery holds up to ${MAX_GALLERY}.` : "");
        });
        return <span class="lscg-photo-pickable">{picture}{box}</span> as HTMLElement;
    }

    private async shareGallery(to: number | "room", name: string): Promise<void> {
        if (this._sendingGallery) return;
        this._sendingGallery = true;
        try {
            const say = (text: string) => { if (this.current) this.say(this.current, text); };
            if (await postGallery(this.stackHost(), [...this._picks.values()], to, name, say)) {
                this._picks.clear();
                this.refresh();
            }
        } finally {
            this._sendingGallery = false;
        }
    }

    /** Forgets picks of pictures that are gone from here. */
    private prunePicks(): void {
        const kept = new Set(this._entries.flatMap(entry => [entry.url, ...entry.renders.map(r => r.url)]));
        this._picks.forEach((item, url) => { if (item.local && !kept.has(url)) this._picks.delete(url); });
    }

    /** Comes up from below like a print out of an instant camera. */
    private slideUp(): void {
        if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
        this._root?.animate?.([{ transform: "translateY(calc(100% + 8px))" }, { transform: "none" }],
            { duration: 900, easing: "ease-out" });
    }

    private readonly _watchers = new Set<() => void>();

    /** Calls `callback` whenever a photo or what's made from it changes, for the camera roll to follow. Returns how to stop. */
    watch(callback: () => void): () => void {
        this._watchers.add(callback);
        return () => { this._watchers.delete(callback); };
    }

    /** Redraws the flyout if it's up, and tells the watchers. */
    refresh(): void {
        if (this._root) this.render(); // render tells them
        else this._watchers.forEach(callback => callback());
    }

    private render(): void {
        if (!this._root?.isConnected) {
            this._root = <div role="dialog" aria-label="Photos" class="lscg-photo-panel" /> as HTMLElement;
            document.body.append(this._root);
            window.addEventListener("keydown", this.onKey, true); // ahead of the game's own keys
            document.addEventListener("click", this.onClickAway, true);
            document.addEventListener("paste", this.onPaste, true);
        }
        this._root.classList.toggle("lscg-photo-minimized", this._minimized);
        this._root.replaceChildren(...this.content());
        this.anchorMenu();
        this._watchers.forEach(callback => callback());
    }

    /** Puts an open menu beside the button that opened it, with an arrow from its edge to the button, rather than at the top of the rail
     *  whichever button it was. It's measured once drawn, so a menu that grows (the prompt opened, say) is placed again with it. */
    private anchorMenu(): void {
        const root = this._root;
        const menu = root?.querySelector<HTMLElement>(".lscg-photo-popover");
        const arrow = root?.querySelector<HTMLElement>(".lscg-photo-popover-arrow");
        const from = root?.querySelector<HTMLElement>('.lscg-photo-tool[aria-expanded="true"]');
        const stage = menu?.parentElement;
        if (!menu || !arrow || !from || !stage) return;
        const around = stage.getBoundingClientRect();
        const button = from.getBoundingClientRect();
        const box = menu.getBoundingClientRect();
        if (!around.height || !box.height) return; // not laid out: nothing to measure
        const middle = button.top + button.height / 2 - around.top;
        const top = Math.max(0, Math.min(around.height - box.height, middle - box.height / 2));
        menu.style.top = `${top}px`;
        // On the menu's own edge, and not at its corners.
        const inset = Math.min(16, box.height / 2);
        arrow.style.top = `${Math.max(top + inset, Math.min(top + box.height - inset, middle))}px`;
    }

    private content(): HTMLElement[] {
        const entry = this.current!;
        if (this._minimized)
            return [
                <button type="button" class="lscg-photo-button" onClick={() => { this._minimized = false; this.render(); }}>Show photos</button> as HTMLElement,
                iconButton("Close", "Close", () => this.dismiss(), "\u2715"),
            ];

        this.allowed(entry);
        this.prunePicks();
        const sharer = this.sharer;
        // The photo, or the picture made from it that's showing in its slot.
        const shown = entry.renders[entry.shown] ?? entry;
        const canShare = !!sharer?.ready();
        // What the picture showing was made from; the photo's own is only there if it was sent and nothing came back.
        const prompt = shown === entry ? entry.sent : (shown as PhotoRender).sent;
        const makes = entry.makes ?? [];
        const canMake = !!entry.handOff || makes.length > 0 || !!entry.suite;
        const available: Record<NonNullable<PhotoEntry["menu"]>, boolean> = { share: canShare, make: canMake, more: true };
        if (entry.menu && !available[entry.menu]) entry.menu = undefined;
        if (entry.confirming && (entry.menu !== "more" || entry.confirming.of !== shown.id)) entry.confirming = undefined;
        const busy = this._uploads.has(shown.id);

        const tool = (name: IconName, label: string, onClick: () => void, extra: { open?: boolean; disabled?: boolean; badge?: number; dot?: boolean } = {}) => {
            const b = <button type="button" class="lscg-photo-button lscg-photo-tool" aria-label={label} title={label} onClick={onClick}>{icon(name)}</button> as HTMLButtonElement;
            if (extra.open !== undefined) b.setAttribute("aria-expanded", String(extra.open));
            b.disabled = !!extra.disabled;
            if (extra.badge) b.append(<span class="lscg-photo-badge">{String(extra.badge)}</span>);
            if (extra.dot) b.append(<span class="lscg-photo-dot" />);
            return b;
        };
        const toggle = (menu: NonNullable<PhotoEntry["menu"]>) => () => { entry.menu = entry.menu === menu ? undefined : menu; this.render(); };
        const waiting = makes.filter(m => m.checked && !m.disabled).length;

        const rail: HTMLElement[] = [
            tool("save", "Save picture", () => {
                downloadBlob(shown.photo, `${this.fileBase(entry, shown)}.${shown.photo.type.split("/")[1] || "png"}`);
                this.say(entry, "Download started.");
            }),
            tool("copy", "Copy picture", () => {
                void this.copyPhoto(shown.photo).then(ok => this.say(entry, ok ? "Photo copied." : "The browser wouldn't copy the photo."));
            }),
        ];
        if (canShare) {
            rail.push(shown.link
                ? tool("link", "Copy link", () => {
                    void this.copy(() => navigator.clipboard.writeText(shown.link!)).then(ok => this.say(entry, ok ? "Link copied." : "The browser wouldn't copy it."));
                }, { dot: true })
                : tool("upload", busy ? "Uploading…" : "Upload", () => { void this.upload(entry, shown); }, { disabled: busy }));
        } else if (sharer?.locked()) {
            rail.push(tool("lock", "Unlock sharing", () => this.askPassphrase()));
        }
        const group: HTMLElement[] = [];
        if (canShare) group.push(tool("share", "Share", toggle("share"), { open: entry.menu === "share" }));
        if (canMake) group.push(tool("make", "Make a rendering", toggle("make"), { open: entry.menu === "make", badge: waiting }));
        group.push(tool("more", "More", toggle("more"), { open: entry.menu === "more" }));
        if (group.length) group[0].classList.add("lscg-photo-tool-apart");
        rail.push(...group);
        const stacks = tool("stacks", "Camera roll: past photos", () => this.showStacks());
        stacks.classList.add("lscg-photo-tool-end");
        rail.push(stacks);

        // Back goes toward older photos and forward toward the newest: it doesn't wrap round from the latest to the oldest. Past the
        // oldest one here, back carries on in the camera roll, which has what's on the host as well.
        const atOldest = this._index === 0, atNewest = this._index === this.count - 1;
        const older = !atOldest || !!sharer?.hasHistory();
        const step = (by: number) => () => {
            if (by < 0 && atOldest) { this.showStacks(); return; }
            this._index = Math.max(0, Math.min(this.count - 1, this._index + by));
            this.render();
        };
        const flip = (which: "Prev" | "Next", by: number) => {
            const b = iconButton(which, which === "Prev" ? (atOldest ? "Older photos: the camera roll" : "Previous photo") : "Next photo", step(by), which === "Prev" ? "‹" : "›");
            b.classList.add("lscg-photo-flip", `lscg-photo-flip-${which.toLowerCase()}`);
            return b;
        };
        const stage = <div class="lscg-photo-stage">
            <div class="lscg-photo-pictures">
                {this.pickable(<img class="lscg-photo-picture" src={shown.url} alt={shown.title} title="View full size" onClick={() => viewImage(shown.url, shown.title)} /> as HTMLElement,
                    entry, shown === entry ? -1 : entry.shown, "This picture")}
                {[older ? flip("Prev", -1) : null, !atNewest ? flip("Next", 1) : null]}
            </div>
            <div class="lscg-photo-rail">{rail}</div>
            {entry.menu ? this.popover(entry, shown, prompt) : null}
            {entry.menu ? <div class="lscg-photo-popover-arrow" aria-hidden="true" /> : null}
        </div> as HTMLElement;

        const parts: HTMLElement[] = [
            <div class="lscg-photo-header">
                <b>{shown.title}</b>
                {entry.labels?.date ? <time class="lscg-photo-when" dateTime={new Date(entry.labels.date).toISOString()} title={new Date(entry.labels.date).toLocaleString()}>{whenTaken(entry.labels.date)}</time> : null}
                {this.openSettings ? <button type="button" class="lscg-photo-button lscg-photo-cog" aria-label="Photolab settings" title="Photolab settings"
                    onClick={() => { void this.openSettings!().then(why => { if (why) this.say(entry, why); else this.minimize(); }); }}>{icon("cog")}</button> : null}
                {iconButton("Minimize", "Minimize", () => this.minimize(), "\u2013")}
                {iconButton("Close", "Close until the next photo", () => this.dismiss(), "\u2715")}
            </div> as HTMLElement,
            stage,
        ];
        // The photo and what was made from it share this slot.
        const coming = entry.pending ?? [];
        // In the order the backends are set to, whichever answers first: a place held for one is where its rendering will be.
        const slots: ({ render: PhotoRender; at: number } | { wait: NonNullable<PhotoEntry["pending"]>[number] })[] = entry.renders.map((render, at) => ({ render, at }));
        for (const wait of coming) {
            let at = slots.length;
            while (at > 0) {
                const before = slots[at - 1];
                if (("render" in before ? before.render.rank ?? -1 : before.wait.rank ?? Infinity) <= (wait.rank ?? Infinity)) break;
                at--;
            }
            slots.splice(at, 0, { wait });
        }
        if (entry.renders.length || coming.length) {
            // What a picture came from is its hover text, so it needn't be said anywhere else.
            const thumb = (part: PhotoPart, label: string, at: number, hover = label) => this.pickable(
                <button type="button" class="lscg-photo-button lscg-photo-thumb" aria-label={label} title={hover} aria-pressed={String(entry.shown === at)}
                    onClick={() => { entry.shown = at; this.render(); }}><img src={part.url} alt="" /></button> as HTMLElement, entry, at, label);
            parts.push(<div class="lscg-photo-strip">
                {thumb(entry, "Photo", -1)}
                {slots.map(slot => {
                    if ("wait" in slot) {
                        const w = slot.wait;
                        return <span class="lscg-photo-thumb lscg-photo-pending" role="img" aria-label={`Waiting for ${w.label}`} title={`Waiting for ${w.label}…`}>
                            <span class="lscg-photo-spinner" /></span>;
                    }
                    const label = slot.render.type ? `${capitalised(slot.render.type)} (${slot.at + 1})` : entry.renders.length > 1 ? `Rendering ${slot.at + 1}` : "Rendering";
                    return thumb(slot.render, label, slot.at, slot.render.from ? `${label}: from ${slot.render.from}` : label);
                })}
                {canMake ? <button type="button" class="lscg-photo-button lscg-photo-thumb lscg-photo-new" aria-label="Make another rendering" title="Make another rendering"
                    onClick={toggle("make")}>{icon("add")}</button> : null}
            </div> as HTMLElement);
        }
        if (this._picks.size) {
            parts.push(<div class="lscg-photo-gallery-tray">
                <span>{`${this._picks.size} picked`}</span>
                {sendList(this.stackHost(), "Send gallery to…", (to, name) => { void this.shareGallery(to, name); })}
                <button type="button" class="lscg-photo-button" onClick={() => { this._picks.clear(); this.render(); }}>Clear</button>
            </div> as HTMLElement);
        }
        parts.push(<div class="lscg-photo-note" role="status">{entry.note}</div> as HTMLElement);
        return parts;
    }

    /** What there is to delete in "More": the picture showing, or the photo and everything made from it, each asked about first. */
    private deleteRows(entry: PhotoEntry, shown: PhotoPart, row: (name: IconName, label: string, onClick: () => void, danger?: boolean) => HTMLElement): HTMLElement[] {
        const made = shown === entry ? undefined : shown as PhotoRender;
        const ask = (kind: "picture" | "stack") => () => { entry.confirming = { kind, of: shown.id }; this.render(); };
        const confirming = entry.confirming;
        if (!confirming) {
            return [
                ...(made ? [row("delete", "Delete this rendering", ask("picture"), true)] : []),
                row("delete", entry.renders.length ? "Delete the photo and its renderings" : "Delete this photo", ask("stack"), true),
            ];
        }
        const whole = confirming.kind === "stack";
        const parts: PhotoPart[] = whole || !made ? [entry, ...entry.renders] : [made];
        const hosted = parts.some(part => part.link || this._uploads.has(part.id));
        const canRemove = !!this.sharer?.canRemove?.() && !!this.sharer.remove;
        const what = whole ? (entry.renders.length ? `this photo and its ${entry.renders.length === 1 ? "rendering" : `${entry.renders.length} renderings`}` : "this photo") : "this rendering";
        const host = !hosted ? "" : canRemove ? " They're also taken off your host, so a link you shared stops working." : " Your host can't remove files, so a link already shared keeps working.";
        const go = () => {
            entry.menu = undefined;
            entry.confirming = undefined;
            void this.remove(entry, whole || !made ? undefined : made).then(message => { if (message && this.current) this.say(this.current, message); });
        };
        return [
            <div class="lscg-photo-warning">{`Delete ${what}?${host}`}</div> as HTMLElement,
            row("delete", "Delete", go, true),
            row("close", "Keep", () => { entry.confirming = undefined; this.render(); }),
        ];
    }

    /** Deletes a picture made from a photo, or with none, the photo and all its pictures: from the flyout, from what this browser
     *  kept and, where the host can do it, from the host. Resolves to something to say if the host couldn't, or can't. */
    async remove(entry: PhotoEntry, render?: PhotoRender): Promise<string> {
        if (!this._entries.includes(entry) || (render && !entry.renders.includes(render))) return "";
        const parts: PhotoPart[] = render ? [render] : [entry, ...entry.renders];
        // Where they were uploaded to, taken before they're gone here; one still going up is waited for.
        const links = parts.map(part => part.link ? Promise.resolve<string | null>(part.link) : (this._uploads.get(part.id) ?? Promise.resolve(null)));
        for (const part of parts) {
            URL.revokeObjectURL(part.url);
            if ((part as PhotoRender).referenceUrl) URL.revokeObjectURL((part as PhotoRender).referenceUrl!);
            void this._store?.remove(part.id).catch(() => undefined);
        }
        if (render) {
            const at = entry.renders.indexOf(render);
            entry.renders.splice(at, 1);
            entry.shown = entry.shown > at ? entry.shown - 1 : Math.min(entry.shown, entry.renders.length - 1);
            this.refresh();
        } else {
            const current = this.current;
            this._entries.splice(this._entries.indexOf(entry), 1);
            if (!this._entries.length) this.dismiss();
            this._index = Math.max(0, current && current !== entry ? this._entries.indexOf(current) : Math.min(this._index, this._entries.length - 1));
            this.refresh();
        }
        const found = (await Promise.all(links.map(link => link.catch(() => null)))).filter((link): link is string => !!link);
        if (!found.length) return "";
        const sharer = this.sharer;
        if (!sharer?.canRemove?.() || !sharer.remove) return "Deleted here. Your host can't remove files, so a link already shared keeps working.";
        const results = await Promise.allSettled(found.map(link => sharer.remove!(link)));
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        if (!failed.length) return "";
        const why = failed[0].reason instanceof Error ? failed[0].reason.message : "something went wrong";
        return `Deleted here, but ${failed.length === 1 ? "one" : failed.length} couldn't be taken off your host: ${why}`;
    }

    /** What a rail button that opens something shows, over the picture, beside the rail. */
    private popover(entry: PhotoEntry, shown: PhotoPart, prompt: string | undefined): HTMLElement {
        const close = () => { entry.menu = undefined; this.render(); };
        const row = (name: IconName, label: string, onClick: () => void, danger = false) =>
            <button type="button" class={`lscg-photo-row-button${danger ? " lscg-photo-danger" : ""}`} role="menuitem" onClick={onClick}>{icon(name)}<span>{label}</span></button> as HTMLElement;
        const title = (text: string) => <div class="lscg-photo-popover-title">{text}</div> as HTMLElement;
        const pop = (label: string, ...children: (HTMLElement | HTMLElement[] | null)[]) =>
            <div class="lscg-photo-popover" role="menu" aria-label={label}>{children.flat().filter(c => !!c)}</div> as HTMLElement;

        if (entry.menu === "share") {
            const people = this.sharer?.people() ?? [];
            const room = row("room", "The room", () => { close(); void this.share(entry, shown); }) as HTMLButtonElement;
            const silenced = this.sharer?.cannotSend?.("room");
            if (silenced) {
                room.disabled = true;
                room.title = silenced;
            }
            return pop("Share", title("Share this picture"),
                room,
                people.length ? people.map(p => { const r = row("person", p.name, () => { close(); void this.share(entry, shown, p); }); if (p.title) r.title = p.title; return r; })
                    : <div class="lscg-photo-popover-empty">No one else is here</div> as HTMLElement,
                <hr class="lscg-photo-popover-rule" /> as HTMLElement,
                row("link", "Copy link", () => { close(); void this.copyLink(entry, shown); }));
        }

        if (entry.menu === "more") {
            const made = shown === entry ? undefined : shown as PhotoRender;
            const reference = made?.reference;
            const shows: (HTMLElement | HTMLElement[] | null)[] = [];
            if (prompt) shows.push([
                row("prompt", entry.promptOpen ? "Hide prompt" : "Show prompt", () => { entry.promptOpen = !entry.promptOpen; this.render(); }),
                ...(entry.promptOpen ? [
                    <textarea class="lscg-photo-sent" readOnly rows={8} aria-label="The prompt that was used">{prompt}</textarea> as HTMLElement,
                    row("copy", "Copy what was sent", () => {
                        void this.copy(() => navigator.clipboard.writeText(prompt))
                            .then(ok => this.say(entry, ok ? "Copied." : "The browser wouldn't copy it. Select the text and press Ctrl+C."));
                    }),
                ] : []),
            ]);
            // The picture the backend was shown as its reference, cropped and padded for it: what it was made from.
            if (made && reference) {
                made.referenceUrl ??= URL.createObjectURL(reference);
                shows.push([
                    row("picture", entry.referenceOpen ? "Hide reference image" : "Show reference image", () => { entry.referenceOpen = !entry.referenceOpen; this.render(); }),
                    ...(entry.referenceOpen ? [<img class="lscg-photo-reference" src={made.referenceUrl} alt="The reference image that was sent" /> as HTMLElement] : []),
                ]);
            }
            if (shows.length) shows.push(<hr class="lscg-photo-popover-rule" /> as HTMLElement);
            shows.push(this.deleteRows(entry, shown, row));
            return pop("More", ...shows);
        }

        return pop("Make a rendering", ...this.makeParts(entry, row, title, () => { entry.menu = undefined; this.render(); }));
    }
    /** What "Make a rendering" offers for a photo: hand it over to somewhere you finish it yourself, or send it to the backends
     *  picked. Empty if it can't be made from. `afterSend` is what to redraw once it's gone. */
    private makeParts(entry: PhotoEntry, row: (name: IconName, label: string, onClick: () => void, danger?: boolean) => HTMLElement,
        title: (text: string) => HTMLElement, afterSend: () => void): (HTMLElement | HTMLElement[] | null)[] {
        const parts: (HTMLElement | HTMLElement[] | null)[] = [];
        const handOff = entry.handOff;
        if (handOff) {
            if (handOff.warning) parts.push(<div class="lscg-photo-warning">{handOff.warning}</div> as HTMLElement);
            if (/^https:\/\//i.test(handOff.link))
                parts.push(row("hand", `Copy photo and open ${isChatGpt(handOff.link) ? "ChatGPT" : "link"}`, () => { void this.open(entry, handOff); }));
            const picker = <input type="file" accept="image/*" aria-label="Add my saved result" onChange={() => {
                const file = picker.files?.[0];
                if (file) this.add(file, "Your saved result", entry);
            }} /> as HTMLInputElement;
            parts.push(
                row("prompt", "Copy prompt", () => {
                    if (!this.allowed(entry)) return this.render();
                    void this.copy(() => navigator.clipboard.writeText(handOff.prompt))
                        .then(ok => this.say(entry, ok ? "Prompt copied." : "The browser wouldn't copy the prompt. Save it as text instead."));
                }),
                row("text", "Save prompt as text", () => downloadBlob(new Blob([handOff.prompt], { type: "text/plain" }), `lscg-brief-${Date.now()}.txt`)),
                row("paste", "Paste a saved result", () => { void this.pasteResult(entry); }),
                <label class="lscg-photo-row-button">{icon("add")}<span>Add a saved result</span>{picker}</label> as HTMLElement,
            );
        }
        const makes = entry.makes ?? [];
        if (makes.length) {
            const send = <button type="button" class="lscg-photo-button lscg-photo-send" /> as HTMLButtonElement;
            const picked = () => makes.filter(m => m.checked && !m.disabled);
            const relabel = () => {
                const ids = picked();
                send.textContent = ids.length > 1 ? `Send to ${ids.length} backends` : ids.length ? `Send to ${ids[0].label}` : "Pick a backend";
                send.disabled = !ids.length;
            };
            send.addEventListener("click", () => {
                const ids = picked().map(m => m.id);
                entry.onMake?.(ids);
                afterSend();
            });
            relabel();
            const pose = entry.pose;
            const poseMenu = pose && <label class="lscg-photo-pose">Pose
                <select aria-label="Pose" onChange={event => pose.pick(Number((event.target as HTMLSelectElement).value))}>
                    <option value="-1" selected={pose.selected < 0}>Random</option>
                    {pose.options.map((label, i) => <option value={String(i)} selected={pose.selected === i}>{label}</option>)}
                </select></label> as HTMLElement;
            parts.push(title("Make a rendering with"), makes.map(m => {
                const box = <input type="checkbox" checked={m.checked && !m.disabled} disabled={m.disabled}
                    onChange={() => { m.checked = box.checked; relabel(); }} /> as HTMLInputElement;
                return <label class="lscg-photo-check" aria-disabled={String(!!m.disabled)}>{box}
                    <span><b>{m.label}</b>{m.note ? <small>{m.note}</small> : null}</span></label> as HTMLElement;
            }), poseMenu ?? null, send);
        }
        if (entry.suite) parts.push(...this.suiteParts(entry.suite, title));
        return parts;
    }

    /** A photo suite: the backend, the parts to send it, and how many requests that is. While it's going, how far it's got. */
    private suiteParts(suite: SuiteMenu, title: (text: string) => HTMLElement): HTMLElement[] {
        const { running } = suite;
        if (running) {
            const stop = <button type="button" class="lscg-photo-button lscg-photo-send" onClick={running.stop}>{running.stopping ? "Stopping after this one…" : "Stop after this one"}</button> as HTMLButtonElement;
            stop.disabled = running.stopping;
            return [title(`Making ${running.at} of ${running.of}: ${running.label}`), stop];
        }
        const label = suite.backends.find(b => b.id === suite.backend)?.label ?? suite.backend;
        const send = <button type="button" class="lscg-photo-button lscg-photo-send" onClick={suite.send} /> as HTMLButtonElement;
        const relabel = () => {
            const count = suite.zones.filter(z => z.checked && !z.disabled).length;
            send.textContent = count ? `Send ${count} ${count === 1 ? "request" : "requests"} to ${label}` : "Pick a part";
            send.disabled = !count;
        };
        relabel();
        const backend = <label class="lscg-photo-pose">Backend
            <select aria-label="Backend" onChange={event => suite.pickBackend((event.target as HTMLSelectElement).value)}>
                {suite.backends.map(b => <option value={b.id} selected={b.id === suite.backend}>{b.label}</option>)}
            </select></label> as HTMLElement;
        const zones = <div class="lscg-photo-suite-zones">{suite.zones.map(zone => {
            const box = <input type="checkbox" checked={zone.checked && !zone.disabled} disabled={zone.disabled}
                onChange={() => { zone.checked = box.checked; suite.tick(zone.id, box.checked); relabel(); }} /> as HTMLInputElement;
            return <label class="lscg-photo-check" aria-disabled={String(!!zone.disabled)} title={zone.note ?? ""}>{box}
                <span><b>{zone.label}</b>{zone.note ? <small>{zone.note}</small> : null}</span></label>;
        })}</div> as HTMLElement;
        const all = <div class="lscg-photo-row">
            <button type="button" class="lscg-photo-button" onClick={() => suite.tickAll(true)}>All</button>
            <button type="button" class="lscg-photo-button" onClick={() => suite.tickAll(false)}>None</button>
        </div> as HTMLElement;
        return [title("Photo suite"), backend, zones, all, send];
    }

    /** The same options for the camera roll's sidebar, for the photo the stack is of. Null where there are none: a photo that was
     *  taken before this session has nothing to send it with. */
    makeFor(stackId: string, changed: () => void): HTMLElement | null {
        const entry = this._entries.find(e => String(e.id) === stackId);
        if (!entry || (!entry.handOff && !entry.makes?.length && !entry.suite)) return null;
        const row = (name: IconName, label: string, onClick: () => void, danger = false) =>
            <button type="button" class={`lscg-photo-row-button${danger ? " lscg-photo-danger" : ""}`} onClick={onClick}>{icon(name)}<span>{label}</span></button> as HTMLElement;
        const title = (text: string) => <div class="lscg-photo-popover-title">{text}</div> as HTMLElement;
        entry.fromRoll = true;
        const parts = this.makeParts(entry, row, title, changed);
        return <div class="lscg-photo-make-side">{parts.flat().filter(c => !!c)}{entry.note ? <div class="lscg-photo-note" role="status">{entry.note}</div> : null}</div> as HTMLElement;
    }

    /** The camera roll has closed: what's made from now on comes up in the flyout again. */
    rollClosed(): void {
        this._entries.forEach(entry => { entry.fromRoll = false; });
        if (this._root) this.render(); // what's picked may have changed there
    }
}

export const photoPanel = new PhotoPanel();

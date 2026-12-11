// The photo flyout: what Take Photo shows, in a corner of the game instead of a new tab. With external processing on it also
// holds that photo's send button or hand-off. Photos live in memory, so a reload drops them.
//
// Hand-off: you attach, submit and save in ChatGPT (or send it to someone) yourself. Nothing here touches the other
// site beyond opening a tab, whose link can carry the prompt.
import { h } from "tsx-dom";
import { PhotoStore, SavedPhoto } from "./store";
import { downloadBlob } from "utils";
import { styleHold } from "./quality";
import { NATURAL_POSE } from "./shot";
import { openHistory } from "./history";
import { slug } from "./share";
import type { HistoryItem, ShareCheck, ShareLabels } from "./share";

export { NATURAL_POSE };
import type { PromptValues } from "./describe";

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
                + "facial features, hairstyle, hair colour, skin tone, body proportions, clothing design, colour palette, accessories "
                + "and other identifying details. Do not redesign, simplify, replace or omit distinctive elements. Copy the clothing "
                + "exactly: each garment's cut, neckline, length and fit, and every print, logo, lettering, patch, rip and trim. Each "
                + "stays on the same garment, in the same place, spelled as shown. Never move, repeat or invent one."
            : "Use the supplied image as a guide to the character; you may reinterpret the design.",
        values.body,
        options.keepBackground
            ? "Keep the recognisable setting and atmosphere of the source, with more environmental detail and depth."
            : "The background is not part of the subject: choose a setting that suits the character.",
        "Keep the same number of characters. Do not introduce unrelated characters, props or story elements.",
        values.posing,
        options.creative
            ? "Use a more deliberate composition and camera angle, richer materials, refined textures and dimensional "
                + "lighting, while the character stays clearly recognisable."
            : values.frame
                ? "Keep the framing asked for above. Improve only materials, textures and lighting."
                : "Keep the source pose and camera framing. Improve only materials, textures and lighting.",
        values.selfie, // after the framing advice, which it overrides
        values.guards,
        styleHold(options.style.trim() || DEFAULT_HANDOFF_STYLE),
        "Depict the character as an adult, with natural, believable proportions and expression. Keep the depiction non-explicit.",
        "Add no captions, speech bubbles, interface elements, borders, watermarks, or any new text or logos. Prints and lettering "
            + "already on the clothing are part of the design: keep them.",
        "Produce exactly one standalone image: no collage, contact sheet, multi-panel layout or grid.",
        "The list below only names what is in the picture. Where they differ the picture is right: add nothing you can't see in it.",
        `For reference, the character: ${values.description}. Position: ${values.pose}. Setting: ${values.background}.`,
        `The character's pronouns are ${values.pronouns}.${values.attitude ? ` Let the expression and body language show their demeanour: ${values.attitude}.` : ""}`,
    ].filter(line => !!line).join("\n\n");
}

export interface HandOff {
    prompt: string;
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

/** ChatGPT reads ?prompt= into its message box. It isn't a documented feature, and a link can't carry the picture. */
export function handOffUrl({ link, prompt, fill }: HandOff): string {
    if (!fill || !isChatGpt(link)) return link;
    const url = new URL(link);
    url.searchParams.set("prompt", prompt);
    return url.href.length > 8000 ? link : url.href; // longer addresses get rejected
}

export interface PanelAction {
    label: string;
    run: () => void;
}

/** A picture made from a photo: it shares the photo's slot rather than taking a new one. */
export interface PhotoRender {
    id: number;
    photo: Blob;
    url: string;
    title: string;
    /** Where it's been uploaded to, if it has. */
    link?: string;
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
    /** Whether there is somewhere to read the uploaded photos from. */
    hasHistory(): boolean;
    history(): Promise<HistoryItem[]>;
    /** Who's in the room besides you. */
    people(): { id: number; name: string }[];
    toRoom(link: string): void;
    /** A message if it couldn't be sent. */
    toPerson(id: number, link: string): string | null;
}

type PhotoPart = PhotoEntry | PhotoRender;

/** What a photo is: whether it may be uploaded, and what to call it there. */
export interface PhotoAbout {
    check: ShareCheck;
    labels: ShareLabels;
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
    /** Whether "Send to someone" is open, and who is chosen in it, kept across redraws. */
    sendOpen?: boolean;
    sendTo?: number;
    note: string;
    actions: PanelAction[];
    handOff?: HandOff;
    /** What was sent to a backend to make this picture or to process this photo, to read under "Advanced". */
    sent?: string;
    /** Whether "Advanced" is open, kept across redraws. */
    advancedOpen?: boolean;
    /** What came back from it, oldest first. */
    renders: PhotoRender[];
    /** Which of the renders is showing, or -1 for the photo itself. */
    shown: number;
}

/** The oldest photos are dropped past this many. */
const MAX_PHOTOS = 10;

/** A square button showing one of the game's icons. Any text is kept for screen readers, but not drawn. */
function iconButton(icon: "Close" | "Minimize" | "Prev" | "Next", label: string, onClick: () => void, text = ""): HTMLButtonElement {
    return <button type="button" class={`lscg-photo-button lscg-photo-icon lscg-photo-icon-${icon.toLowerCase()}`}
        aria-label={label} title={label} onClick={onClick}>{text}</button> as HTMLButtonElement;
}

export function viewImage(url: string, title = "Photo"): void {
    const dialog = <dialog class="lscg-photo-viewer" aria-label="Photo" /> as HTMLDialogElement;
    dialog.append(
        <div class="lscg-photo-header"><b>{title}</b>{iconButton("Close", "Close", () => dialog.close(), "\u2715")}</div> as HTMLElement,
        <img src={url} alt="Photo" /> as HTMLElement,
    );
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
    /** Set by the module while there's somewhere to share to. */
    sharer: PhotoSharer | null = null;

    get current(): PhotoEntry | undefined {
        return this._entries[this._index];
    }

    get count(): number {
        return this._entries.length;
    }

    /** A new photo, or with `of`, a picture made from that one, which joins its slot and is shown in it. */
    add(photo: Blob, title: string, of?: PhotoEntry, about?: PhotoAbout): PhotoEntry {
        const source = of && this._entries.includes(of) ? of : undefined; // gone if it was trimmed meanwhile
        const id = this._nextId++;
        const url = URL.createObjectURL(photo);
        const entry: PhotoEntry = source ?? { id, photo, url, title, check: about?.check, labels: about?.labels, note: "", actions: [], renders: [], shown: -1 };
        let part: PhotoPart = entry;
        if (source) {
            part = { id, photo, url, title: source.title }; // a picture made from a photo keeps its title: "Booty pic of Alice"
            source.renders.push(part);
            source.shown = source.renders.length - 1;
            this.saveRender(source, part);
        } else {
            this._entries.push(entry);
            this.save(entry);
            this.trim();
        }
        this._index = this._entries.indexOf(entry);
        this._minimized = false;
        this.render();
        this.slideUp();
        // Every photo and picture goes to the storage host once there is one: setting it up is what turns this on.
        // It says nothing unless it fails, so it doesn't talk over what's being said about the photo.
        if (this.sharer?.ready()) void this.upload(entry, part, true);
        return entry;
    }

    /** A saved file's name, without the extension: who's in it and what kind of photo, like "alice-booty-pic". A picture made
     *  from the photo adds its number, and the time keeps two saves of the same thing apart. */
    private fileBase(entry: PhotoEntry, shown: PhotoPart): string {
        const { subjects = [], type = "" } = entry.labels ?? {};
        const words = [slug(subjects.join(" ")), slug(type)].filter(Boolean);
        if (!words.length) words.push(slug(entry.title) || "photo");
        const at = entry.renders.indexOf(shown as PhotoRender);
        if (at >= 0) words.push(`picture-${at + 1}`);
        return `${words.join("-")}-${Date.now()}`;
    }

    update(entry: PhotoEntry, changes: Partial<Pick<PhotoEntry, "note" | "actions" | "handOff" | "sent">>): void {
        Object.assign(entry, changes);
        if (changes.sent !== undefined) this.save(entry);
        if (this._root) this.render(); // not reopened if you've closed it
    }

    /** The oldest photos go, here and from the saved ones. */
    private trim(): void {
        while (this._entries.length > MAX_PHOTOS) {
            const old = this._entries.shift()!;
            for (const part of [old, ...old.renders]) {
                URL.revokeObjectURL(part.url);
                void this._store?.remove(part.id).catch(() => undefined);
            }
        }
    }

    private save(entry: PhotoEntry): void {
        void this._store?.put({ id: entry.id, title: entry.title, photo: entry.photo, sent: entry.sent, savedAt: entry.id, link: entry.link, check: entry.check, labels: entry.labels })
            .catch(error => console.warn("LSCG: Photolab couldn't save a photo", error)); // a full disk or a private window
    }

    private saveRender(entry: PhotoEntry, render: PhotoRender): void {
        void this._store?.put({ id: render.id, title: render.title, photo: render.photo, of: entry.id, savedAt: render.id, link: render.link })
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
            const entry: PhotoEntry = { id: s.id, photo: s.photo, url: URL.createObjectURL(s.photo), title: s.title, note: "", actions: [], sent: s.sent, link: s.link, check: s.check, labels: s.labels, renders: [], shown: -1 };
            slots.set(entry.id, entry);
            return entry;
        });
        for (const s of fresh.filter(isRender)) {
            const slot = slots.get(s.of!);
            if (!slot) continue;
            slot.renders.push({ id: s.id, photo: s.photo, url: URL.createObjectURL(s.photo), title: slot.title, link: s.link }); // pictures saved before this kept their own title
            slot.shown = slot.renders.length - 1;
        }
        const current = this.current;
        this._entries = [...restored, ...this._entries].sort((a, b) => a.id - b.id);
        this._nextId = Math.max(this._nextId, ...this._entries.map(entry => entry.id + 1));
        this.trim();
        this._index = current ? Math.max(0, this._entries.indexOf(current)) : this._entries.length - 1;
        if (this._root) this.render();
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
    private readonly onKey = (event: KeyboardEvent): void => {
        if (event.key !== "Escape" || event.repeat || this._minimized || !this._root?.isConnected) return;
        const viewer = document.querySelector<HTMLDialogElement>(".lscg-photo-viewer");
        const menu = this._root.querySelector<HTMLDetailsElement>("details[open]");
        // Another dialog over the game has the first claim on it.
        if (!viewer && document.querySelector("dialog[open]")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (viewer) viewer.close();
        else if (menu) menu.open = false;
        else this.minimize();
    };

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
        this.say(entry, filled ? "" : "Photo copied: press Ctrl+V there to attach it. Then paste the prompt.");
    }

    /** Opens the photos uploaded before, read from the host. False if there's nowhere to read them from. */
    showHistory(): boolean {
        if (!this.sharer?.hasHistory()) return false;
        openHistory(this.sharer, viewImage);
        return true;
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
        const job = sharer.upload(part.photo, entry.labels).then(link => {
            part.link = link;
            this.saveLink(entry, part);
            if (!quiet) this.say(entry, "Uploaded.");
            return link;
        }, (error: unknown) => {
            this.say(entry, `Couldn't upload it: ${error instanceof Error ? error.message : "something went wrong."}`);
            return null;
        }).finally(() => {
            this._uploads.delete(part.id);
            if (this._root) this.render();
        });
        this._uploads.set(part.id, job);
        if (quiet) {
            if (this._root) this.render(); // the buttons show it's under way
        } else {
            this.say(entry, "Uploading…");
        }
        return job;
    }

    /** Uploads it first if it hasn't been, then posts the link in the room, or to one person. One click either way. */
    private async share(entry: PhotoEntry, part: PhotoPart, to?: { id: number; name: string }): Promise<void> {
        const sharer = this.sharer;
        if (!sharer) return;
        const why = sharer.blocked(entry.check);
        if (why) return this.say(entry, why);
        const link = await this.upload(entry, part);
        if (!link) return;
        // The room can change while it uploads.
        const failed = to ? sharer.toPerson(to.id, link) : (sharer.toRoom(link), null);
        this.say(entry, failed ?? (to ? `Sent to ${to.name}.` : "Shared with the room."));
    }

    private shareContent(entry: PhotoEntry, part: PhotoPart, button: (label: string, onClick: () => void) => HTMLButtonElement): HTMLElement[] {
        const busy = this._uploads.has(part.id);
        const act = (label: string, run: () => void) => {
            const b = button(busy ? "Uploading…" : label, run);
            b.disabled = busy;
            return b;
        };
        const people = this.sharer!.people();
        const chosen = people.find(p => p.id === entry.sendTo) ?? people[0];
        const picker = <select aria-label="Who to send it to" disabled={!people.length} onChange={() => { entry.sendTo = Number(picker.value); }}>
            {people.length ? people.map(p => <option value={p.id} selected={p === chosen}>{p.name}</option>) : <option>No one else is here</option>}
        </select> as HTMLSelectElement;
        const menu = <details class="lscg-photo-menu" open={!!entry.sendOpen}>
            <summary class="lscg-photo-button">Send to someone</summary>
            {picker}
            {button("Send", () => { if (chosen) void this.share(entry, part, chosen); })}
        </details> as HTMLDetailsElement;
        (menu.lastElementChild as HTMLButtonElement).disabled = busy || !chosen;
        menu.addEventListener("toggle", () => { entry.sendOpen = menu.open; });
        return [
            <div class="lscg-photo-row">
                {part.link
                    ? button("Copy link", () => {
                        void this.copy(() => navigator.clipboard.writeText(part.link!)).then(ok => this.say(entry, ok ? "Link copied." : "The browser wouldn't copy it."));
                    })
                    : act("Upload", () => { void this.upload(entry, part); })}
                {act("Share to room", () => { void this.share(entry, part); })}
                {this.sharer!.hasHistory() ? button("History", () => this.showHistory()) : null}
            </div> as HTMLElement,
            menu,
        ];
    }

    /** Asks for the passphrase that opens the keys saved with the account, for a browser that has none yet. */
    private askPassphrase(): void {
        const sharer = this.sharer;
        if (!sharer) return;
        const dialog = <dialog class="lscg-photo-viewer lscg-photo-unlock" aria-label="Unlock sharing" /> as HTMLDialogElement;
        const input = <input type="password" autocomplete="off" aria-label="Passphrase" placeholder="Passphrase" /> as HTMLInputElement;
        const note = <div class="lscg-photo-note" role="status" /> as HTMLElement;
        const go = <button type="button" class="lscg-photo-button" onClick={() => submit()}>Unlock</button> as HTMLButtonElement;
        const submit = () => {
            go.disabled = true;
            note.textContent = "Unlocking…";
            sharer.unlock(input.value).then(() => { dialog.close(); this.render(); }, (error: unknown) => {
                note.textContent = error instanceof Error ? error.message : "Couldn't unlock it.";
                go.disabled = false;
            });
        };
        input.addEventListener("keydown", event => { if (event.key === "Enter") submit(); });
        dialog.append(
            <div class="lscg-photo-header"><b>Unlock sharing</b>{iconButton("Close", "Close", () => dialog.close(), "✕")}</div> as HTMLElement,
            <p>Your keys are saved with your account, locked. Enter your passphrase to use them in this browser.</p> as HTMLElement,
            input, go, note,
        );
        dialog.addEventListener("close", () => dialog.remove());
        document.body.append(dialog);
        dialog.showModal();
        input.focus();
    }

    /** Comes up from below like a print out of an instant camera. */
    private slideUp(): void {
        if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
        this._root?.animate?.([{ transform: "translateY(calc(100% + 8px))" }, { transform: "none" }],
            { duration: 900, easing: "ease-out" });
    }

    private render(): void {
        if (!this._root?.isConnected) {
            this._root = <div role="dialog" aria-label="Photos" class="lscg-photo-panel" /> as HTMLElement;
            document.body.append(this._root);
            window.addEventListener("keydown", this.onKey, true); // ahead of the game's own keys
        }
        this._root.classList.toggle("lscg-photo-minimized", this._minimized);
        this._root.replaceChildren(...this.content());
    }

    private content(): HTMLElement[] {
        const button = (label: string, onClick: () => void) =>
            <button type="button" class="lscg-photo-button" onClick={onClick}>{label}</button> as HTMLButtonElement;
        const row = (...children: HTMLElement[]) => <div class="lscg-photo-row">{children}</div> as HTMLElement;
        if (this._minimized)
            return [
                button(`Show photos (${this.count})`, () => { this._minimized = false; this.render(); }),
                iconButton("Close", "Close", () => this.dismiss(), "\u2715"),
            ];

        const entry = this.current!;
        this.allowed(entry);
        // The photo, or the picture made from it that's showing in its slot.
        const shown = entry.renders[entry.shown] ?? entry;
        const parts: HTMLElement[] = [
            <div class="lscg-photo-header">
                <b>{shown.title}</b>
                {iconButton("Minimize", "Minimize", () => this.minimize(), "\u2013")}
                {iconButton("Close", "Close until the next photo", () => this.dismiss(), "\u2715")}
            </div> as HTMLElement,
        ];
        parts.push(<img class="lscg-photo-picture" src={shown.url} alt={shown.title} title="View full size"
            onClick={() => viewImage(shown.url, shown.title)} /> as HTMLElement);
        // The photo and what was made from it share this slot.
        if (entry.renders.length) {
            const pick = (label: string, at: number) => {
                const choice = button(label, () => { entry.shown = at; this.render(); });
                choice.setAttribute("aria-pressed", String(entry.shown === at));
                return choice;
            };
            parts.push(row(pick("Photo", -1), ...entry.renders.map((_, at) => pick(entry.renders.length > 1 ? `Picture ${at + 1}` : "Picture", at))));
        }
        parts.push(row(
            button("Save", () => {
                downloadBlob(shown.photo, `${this.fileBase(entry, shown)}.${shown.photo.type.split("/")[1] || "png"}`);
                this.say(entry, "Download started.");
            }),
            button("Copy", () => {
                void this.copyPhoto(shown.photo).then(ok => this.say(entry, ok ? "Photo copied." : "The browser wouldn't copy the photo."));
            }),
        ));
        if (this.sharer?.ready()) parts.push(...this.shareContent(entry, shown, button));
        else if (this.sharer?.locked()) parts.push(button("Unlock sharing", () => this.askPassphrase()));
        parts.push(<div class="lscg-photo-note" role="status">{entry.note}</div> as HTMLElement,
            ...entry.actions.map(action => button(action.label, action.run)));
        if (entry.handOff) parts.push(...this.handOffContent(entry, entry.handOff, button));
        if (entry.sent) parts.push(this.sentContent(entry, entry.sent, button));
        // Last, and the panel sits on the bottom of the screen: they stay where they are when the notes and buttons above change.
        if (this.count > 1) {
            const step = (by: number) => () => { this._index = (this._index + by + this.count) % this.count; this.render(); };
            parts.push(<div class="lscg-photo-pager">
                {iconButton("Prev", "Previous photo", step(-1), "‹")}
                <span>{`${this._index + 1} of ${this.count}`}</span>
                {iconButton("Next", "Next photo", step(1), "›")}
            </div> as HTMLElement);
        }
        return parts;
    }

    /** The prompt that was sent, for checking what a picture was asked for. */
    private sentContent(entry: PhotoEntry, sent: string, button: (label: string, onClick: () => void) => HTMLButtonElement): HTMLElement {
        const box = <textarea class="lscg-photo-sent" readOnly rows={10} aria-label="What was sent" /> as HTMLTextAreaElement;
        box.value = sent;
        const menu = <details class="lscg-photo-menu" open={!!entry.advancedOpen}>
            <summary class="lscg-photo-button">Advanced</summary>
            {box}
            {button("Copy what was sent", () => {
                void this.copy(() => navigator.clipboard.writeText(sent))
                    .then(ok => this.say(entry, ok ? "Copied." : "The browser wouldn't copy it. Select the text and press Ctrl+C."));
            })}
        </details> as HTMLDetailsElement;
        menu.addEventListener("toggle", () => { entry.advancedOpen = menu.open; });
        return menu;
    }

    private handOffContent(entry: PhotoEntry, handOff: HandOff, button: (label: string, onClick: () => void) => HTMLButtonElement): HTMLElement[] {
        const parts: HTMLElement[] = [<hr /> as HTMLElement];
        if (handOff.warning) parts.push(<div class="lscg-photo-warning">{handOff.warning}</div> as HTMLElement);
        if (/^https:\/\//i.test(handOff.link))
            parts.push(button(`Copy photo and open ${isChatGpt(handOff.link) ? "ChatGPT" : "link"}`, () => { void this.open(entry, handOff); }));
        const picker = <input type="file" accept="image/*" aria-label="Add my saved result" onChange={() => {
            const file = picker.files?.[0];
            if (file) this.add(file, "Your saved result", entry);
        }} /> as HTMLInputElement;
        // What's only needed now and then.
        parts.push(<details class="lscg-photo-menu">
            <summary class="lscg-photo-button">More</summary>
            {button("Copy prompt", () => {
                if (!this.allowed(entry)) return this.render();
                void this.copy(() => navigator.clipboard.writeText(handOff.prompt))
                    .then(ok => this.say(entry, ok ? "Prompt copied." : "The browser wouldn't copy the prompt. Save it as text instead."));
            })}
            {button("Save prompt as text", () => downloadBlob(new Blob([handOff.prompt], { type: "text/plain" }), `lscg-brief-${Date.now()}.txt`))}
            <label class="lscg-photo-button">Add a saved result{picker}</label>
        </details> as HTMLElement);
        return parts;
    }
}

export const photoPanel = new PhotoPanel();

// The camera roll: past photos as stacks, each a photo with everything made from it. One tab is what this browser kept, and
// one is what's on the player's own host (grouped by the name a photo and its pictures share). It only lists and posts:
// nothing here is downloaded, changed or deleted.
import { h } from "tsx-dom";
import { galleryLink, linkMessages } from "./gallery";
import { icon } from "./icons";
import type { HistoryItem } from "./share";

export interface StackItem {
    /** What to show: an address the page can draw. */
    url: string;
    /** "Photo", "Rendering 2". */
    label: string;
    /** What it's called instead of its number, where it's of a part of its own: a photo suite's "Foot pic (2)". */
    name?: string;
    /** Where it's been uploaded to, if it has. */
    link?: string;
    /** Kept by this browser, so it can be opened in the flyout. Without this it's only on the host. */
    local?: boolean;
    /** Uploads it if it hasn't been, then resolves to the link, or null if it can't be. */
    ensure?: () => Promise<string | null>;
}

/** A photo and the pictures made from it, the photo first. */
export interface Stack {
    id: string;
    /** What a photo and its renderings are uploaded under, which is how this browser's stack and the host's are the same one. */
    ref?: string;
    title: string;
    subjects: string[];
    type?: string;
    room?: string;
    date?: number;
    items: StackItem[];
}

/** What the browser needs from the flyout and the game. */
export interface StackHost {
    /** What this browser kept. */
    local(): Stack[];
    /** What's on the host, if there's a way to read it. */
    bucket?(): Promise<Stack[]>;
    /** Whether the host can take an upload back off. */
    hostRemoves(): boolean;
    people(): { id: number; name: string; title?: string }[];
    /** Why a link couldn't be posted there now, if it couldn't. */
    cannotSend?(to: number | "room"): string | null;
    toRoom(link: string): void;
    /** A message if it couldn't be sent. */
    toPerson(id: number, link: string): string | null;
    /** Whether a stack, or one picture of it (by its place), can be deleted: what this browser kept always, and what's only on the
     *  host where it can remove files. */
    canDelete(stack: Stack, item?: number): boolean;
    /** Deletes one picture of a stack (by its place in it), or with none the whole stack. Resolves to something to say if it
     *  couldn't all be done. */
    remove(stack: Stack, item?: number): Promise<string>;
    /** Brings a stack of this browser's back to the flyout, at one of its pictures. */
    open(stack: Stack, item: number): void;
    view(url: string, title?: string): void;
    /** The options to make another rendering of a stack's photo, for a sidebar: null if this browser can't make from it. `changed`
     *  is called once they have been sent, to redraw. */
    makeFor?(stack: Stack, changed: () => void): HTMLElement | null;
    /** What's picked for a gallery, where the flyout picks too: without it the roll keeps its own. */
    picks?: Map<string, StackItem>;
    /** Calls back when a photo, or what's made from it, changes. Returns how to stop. */
    watch?(callback: () => void): () => void;
    /** The roll has closed. */
    closed?(): void;
}

/** Everything uploaded, as stacks: a photo and its pictures share a ref. Newest first, where there are dates. */
export function stacksFromHistory(items: HistoryItem[]): Stack[] {
    const groups = new Map<string, HistoryItem[]>();
    for (const item of items) {
        const key = item.ref ?? item.url; // one from before they were named together is a stack of its own
        const list = groups.get(key);
        if (list) list.push(item);
        else groups.set(key, [item]);
    }
    const stacks = [...groups].map(([id, list]): Stack => {
        const sorted = [...list].sort((a, b) => (a.n ?? 0) - (b.n ?? 0));
        // Only the newest files have their labels read from the host: for the rest, a picture may say more than the photo does.
        const say = <K extends "title" | "type" | "room" | "date">(key: K) => sorted.find(i => !!i[key])?.[key];
        return {
            ref: sorted.find(i => i.ref)?.ref,
            // The words in a file's name are the weakest title, so one that came with other labels is preferred.
            id, title: (sorted.find(i => i.title && (i.type || i.room)) ?? sorted.find(i => i.title))?.title ?? "Photo",
            subjects: sorted.find(i => i.subjects.length)?.subjects ?? [], type: say("type"), room: say("room"),
            date: say("date"),
            items: sorted.map(i => {
                // A photo suite's pictures are each of a part, which their labels say.
                const name = sorted[0].type === "photo suite" && i.n && i.type ? `${i.type.charAt(0).toUpperCase()}${i.type.slice(1)} (${i.n})` : undefined;
                return { url: i.url, link: i.url, label: name ?? (i.n ? `Rendering ${i.n}` : "Photo"), name };
            }),
        };
    });
    return stacks.some(s => s.date) ? stacks.sort((a, b) => (b.date ?? 0) - (a.date ?? 0)) : stacks;
}

/** What this browser kept and what's on the host, as one list. A stack is the same one in both if it was uploaded under the same ref
 *  (or one of its pictures is the other's link): then it has this browser's pictures, and any that are only on the host after them. */
export function mergeStacks(local: Stack[], remote: Stack[]): Stack[] {
    const taken = new Set<Stack>();
    const merged = local.map((stack): Stack => {
        const links = new Set(stack.items.map(i => i.link).filter((l): l is string => !!l));
        const twin = remote.find(r => !taken.has(r) && ((!!r.ref && r.ref === stack.ref) || r.items.some(i => links.has(i.url))));
        if (!twin) return stack;
        taken.add(twin);
        // The twin's photo is the one here, even if this browser hasn't an address for it yet.
        const more = twin.items.filter(i => !links.has(i.url) && i.label !== "Photo");
        const items = [...stack.items, ...more].map((item, i) => ({ ...item, label: item.name ?? (i ? `Rendering ${i}` : "Photo") }));
        return {
            ...stack, items,
            subjects: stack.subjects.length ? stack.subjects : twin.subjects, type: stack.type ?? twin.type, room: stack.room ?? twin.room,
        };
    });
    const all = [...merged, ...remote.filter(r => !taken.has(r))];
    return all.some(s => s.date) ? all.sort((a, b) => (b.date ?? 0) - (a.date ?? 0)) : all;
}

/** What a search looks in: every label of a stack. */
function stackText(stack: Stack): string {
    return [stack.title, ...stack.subjects, stack.type, stack.room, stack.date ? new Date(stack.date).toLocaleDateString() : ""]
        .filter(v => !!v).join(" ").toLowerCase();
}

/** Stacks whose labels contain every word typed, and have the person in them if one is picked. */
export function filterStacks(stacks: Stack[], query: string, who = ""): Stack[] {
    const words = query.toLowerCase().split(/\s+/).filter(w => !!w);
    return stacks.filter(s => (!who || s.subjects.includes(who)) && words.every(w => stackText(s).includes(w)));
}

/** Where a stack goes in the list: "Today", "Yesterday", or its date. */
export function dayOf(date: number | undefined, now = Date.now()): string {
    if (!date) return "Earlier";
    const start = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const days = Math.round((start(now) - start(date)) / 86_400_000);
    if (days === 0) return "Today";
    if (days === 1) return "Yesterday";
    return new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Which of a stack's pictures stands for it: the first rendering, in the order the backends are listed (a stack keeps its
 *  renderings in that order), since the photos themselves all look alike (it's the game's own picture of the character). The
 *  photo, if nothing has been made from it. */
export function coverOf(stack: Stack): number {
    return Math.min(1, stack.items.length - 1);
}

// The camera roll draws only the rows in view, with a little either side: a long roll is hundreds of full-size pictures, and
// a browser decodes each one it is showing. Rows have fixed heights (in em) so where each goes is known without drawing it.
const CARD_WIDTH = 8.5;
const COLUMN_GAP = 0.8;
const CARD_ROW = 14.8;
const DAY_ROW = 2.6;
/** How far past the edge of the view a row is still drawn, so it is there before it scrolls into sight. */
const OVERSCAN = CARD_ROW / 2;

export interface StackRow {
    kind: "day" | "cards";
    /** From the top of the roll, and how tall it is, in em. */
    top: number;
    height: number;
    day?: string;
    stacks?: Stack[];
}

/** The roll's rows for `stacks` laid out `cols` to a row, under a heading for each day, and how tall it all is. */
export function layoutStacks(stacks: Stack[], cols: number, now = Date.now()): { rows: StackRow[]; height: number } {
    const rows: StackRow[] = [];
    let top = 0;
    let day = "";
    for (let i = 0; i < stacks.length;) {
        const today = dayOf(stacks[i].date, now);
        if (today !== day) {
            day = today;
            rows.push({ kind: "day", top, height: DAY_ROW, day });
            top += DAY_ROW;
        }
        let end = i + 1;
        while (end < stacks.length && end - i < cols && dayOf(stacks[end].date, now) === day) end++;
        rows.push({ kind: "cards", top, height: CARD_ROW, stacks: stacks.slice(i, end) });
        top += CARD_ROW;
        i = end;
    }
    return { rows, height: top };
}

/** The labels of a stack on a line: "Foot pic · Cozy Room · 3 renderings". */
export function stackCaption(stack: Stack): string {
    const count = stack.items.length - 1;
    return [stack.type, stack.room, count > 0 ? `${count} ${count === 1 ? "rendering" : "renderings"}` : ""].filter(v => !!v).join(" · ");
}

/** The most pictures picked for one gallery. */
export const MAX_GALLERY = 50;

/** Picks a picture for the gallery, if there's room for it. */
export function addPick(picks: Map<string, StackItem>, item: StackItem): boolean {
    if (!picks.has(item.url) && picks.size >= MAX_GALLERY) return false;
    picks.set(item.url, item);
    return true;
}

/** What sending takes from the game. */
export type PhotoSender = Pick<StackHost, "people" | "cannotSend" | "toRoom" | "toPerson">;

/** A list of where to send something: the room first, then each of the others in it, as the flyout's Share menu has them. */
export function sendList(host: PhotoSender, label: string, send: (to: number | "room", name: string) => void): HTMLSelectElement {
    const here = host.people();
    const menu = <select class="lscg-photo-send-to" aria-label={label} title="Post in the room, or send to someone in it">
        <option value="">{label}</option>
        <option value="room">The room</option>
        {here.length
            ? here.map(p => <option value={String(p.id)} title={p.title}>{p.name}</option>)
            : <option value="none" disabled>No one else is here</option>}
    </select> as HTMLSelectElement;
    // Whether the room can be posted in is looked at again as the list is opened.
    const room = menu.querySelector<HTMLOptionElement>('option[value="room"]')!;
    const check = () => {
        const why = host.cannotSend?.("room");
        room.disabled = !!why;
        room.textContent = why ? "The room (you can't post there now)" : "The room";
        room.title = why ?? "";
    };
    check();
    menu.addEventListener("pointerdown", check);
    menu.addEventListener("focus", check);
    menu.addEventListener("change", () => {
        const picked = menu.value;
        const name = menu.selectedOptions[0]?.textContent ?? "";
        menu.value = "";
        const to = picked === "room" ? picked : Number(picked);
        if (to) send(to, name);
    });
    return menu;
}

/** Posts in the room or to one person, saying how it went. */
function postTo(host: PhotoSender, to: number | "room", name: string, messages: string[], say: (text: string) => void): boolean {
    const why = host.cannotSend?.(to); // it may have changed while the links were got
    if (why) {
        say(why);
        return false;
    }
    let failed: string | null = null;
    for (const message of messages) {
        if (to === "room") host.toRoom(message);
        else if ((failed = host.toPerson(to, message))) break;
    }
    say(failed ?? (to === "room" ? "Shared with the room." : `Sent to ${name}.`));
    return !failed;
}

/** The picked pictures go as ordinary links, in as few messages as hold them, which LSCG shows as one gallery. Any not
 *  uploaded yet is first. Resolves to whether they went. */
export async function postGallery(host: PhotoSender, items: StackItem[], to: number | "room", name: string, say: (text: string) => void): Promise<boolean> {
    const why = host.cannotSend?.(to);
    if (why) {
        say(why);
        return false;
    }
    const max = typeof ServerChatMessageMaxLength === "number" ? ServerChatMessageMaxLength : 1000;
    const links: string[] = [];
    for (const item of items) {
        say(`Getting link ${links.length + 1} of ${items.length}…`);
        const link = item.link ?? (await item.ensure?.()) ?? null;
        if (!link || link.length > max || !galleryLink(link)) {
            say(!link ? "One of them has no link and can't be uploaded, so nothing was sent."
                : "One link can't be shown in a gallery (it needs https, a domain name and a picture's file name), so nothing was sent.");
            return false;
        }
        links.push(link);
    }
    return links.length > 0 && postTo(host, to, name, linkMessages(links, max), say);
}

export function openStacks(host: StackHost): void {
    const dialog = <dialog class="lscg-photo-viewer lscg-photo-stacks" aria-label="Camera roll" /> as HTMLDialogElement;
    const note = <div class="lscg-photo-note" role="status" /> as HTMLElement;
    const grid = <div class="lscg-photo-stack-grid" /> as HTMLElement;
    const canvas = <div class="lscg-photo-stack-canvas" /> as HTMLElement;
    grid.append(canvas);
    const detail = <div class="lscg-photo-stack-detail" /> as HTMLElement;
    const search = <input type="search" placeholder="Names, rooms, dates…" aria-label="Search the camera roll" /> as HTMLInputElement;
    const chips = <div class="lscg-photo-chips" /> as HTMLElement;

    let remote: Stack[] = []; // what the host listed, last time it was asked
    let stacks: Stack[] = [];
    let who = "";
    let chosen: Stack | undefined;
    let at = 0;
    let loading = 0; // which load is the latest, so a slow one can't land after a newer one
    let asking: "item" | "stack" | undefined; // a delete waiting to be confirmed, for the stack and picture showing
    let makeOpen = false; // the sidebar for making another rendering of the stack picked
    const side = <div class="lscg-photo-stack-side" hidden /> as HTMLElement;
    const picks = host.picks ?? new Map<string, StackItem>(); // picked for a gallery, by address, in the order they were picked
    const tray = <div class="lscg-photo-row lscg-photo-gallery-tray" hidden /> as HTMLElement;
    let sending = false;
    // Outside the tray of what's picked, which is short and clips what hangs out of it.
    const menu = <div class="lscg-photo-delete-menu" role="menu" aria-label="Delete" hidden /> as HTMLElement;
    let opener: HTMLElement | undefined; // the button the menu came from

    const button = (label: string, onClick: () => void, glyph?: Parameters<typeof icon>[0]) =>
        <button type="button" class="lscg-photo-button" onClick={onClick}>{glyph ? icon(glyph) : null}{label}</button> as HTMLButtonElement;

    const sendMenu = (label: string, send: (to: number | "room", name: string) => void) => sendList(host, label, send);

    /** Says why, if nothing can be sent there now. */
    const refused = (to: number | "room"): boolean => {
        const why = host.cannotSend?.(to);
        if (why) note.textContent = why;
        return !!why;
    };

    const post = (to: number | "room", name: string, link: string) => postTo(host, to, name, [link], text => { note.textContent = text; });

    const sendTo = (item: StackItem) => sendMenu("Send to…", (to, name) => {
        if (!refused(to)) withLink(item, link => post(to, name, link));
    });

    const linkOf = async (item: StackItem) => item.link ?? (await item.ensure?.()) ?? null;
    const withLink = (item: StackItem, then: (link: string) => void) => {
        void linkOf(item).then(link => {
            if (link) then(link);
            else note.textContent = "There's no link for it: it hasn't been uploaded, and can't be.";
        });
    };

    const sendGallery = async (to: number | "room", name: string) => {
        if (sending) return;
        sending = true;
        try {
            if (await postGallery(host, [...picks.values()], to, name, text => { note.textContent = text; })) {
                picks.clear();
                drawTray();
                markChosen();
                drawDetail();
            }
        } finally {
            sending = false;
        }
    };

    const drawTray = () => {
        tray.hidden = !picks.size;
        tray.replaceChildren(...(picks.size ? [
            <span>{`${picks.size} picked`}</span> as HTMLElement,
            sendMenu("Send gallery to…", (to, name) => { void sendGallery(to, name); }),
            button("Clear", () => { picks.clear(); drawTray(); markChosen(); drawDetail(); }),
        ] : []));
    };

    /** The box in a picture's corner to take it in or out of the gallery. Nothing else is redrawn, so a strip stays scrolled. */
    const pickBox = (item: StackItem) => {
        const box = <input type="checkbox" class="lscg-photo-pick" aria-label={`${item.label} in the gallery`} title="Add to the gallery" /> as HTMLInputElement;
        box.checked = picks.has(item.url);
        box.addEventListener("change", () => {
            if (!picks.delete(item.url) && !addPick(picks, item)) note.textContent = `A gallery holds up to ${MAX_GALLERY}.`;
            box.checked = picks.has(item.url);
            drawTray();
            markChosen();
        });
        return box;
    };

    const closeMenu = () => {
        menu.hidden = true;
        menu.replaceChildren();
        opener?.setAttribute("aria-expanded", "false");
        opener = undefined;
    };

    /** Opens the menu just above the button for it, or shuts it if it's already open. */
    const toggleMenu = (from: HTMLElement, rows: HTMLElement[]) => {
        if (opener === from) return closeMenu();
        closeMenu();
        opener = from;
        from.setAttribute("aria-expanded", "true");
        rows.forEach(row => row.setAttribute("role", "menuitem"));
        menu.replaceChildren(...rows);
        menu.hidden = false;
        const at = from.getBoundingClientRect();
        menu.style.left = `${Math.max(0, Math.min(at.left, window.innerWidth - menu.offsetWidth))}px`;
        menu.style.bottom = `${window.innerHeight - at.top}px`;
    };

    const drawDetail = () => {
        closeMenu(); // its button is about to be replaced
        if (!chosen || !stacks.includes(chosen)) {
            chosen = undefined;
            side.hidden = true;
            side.replaceChildren();
            detail.replaceChildren(<span>Pick a stack to open it, copy a link to it or share it.</span> as HTMLElement);
            return;
        }
        const stack = chosen;
        const item = stack.items[at] ?? stack.items[0];
        const whole = stack.items.length < 2;
        const deletable = host.canDelete(stack);
        const deletableItem = at > 0 && host.canDelete(stack, at); // the photo goes with its stack, not alone
        if (asking === "item" && at < 1) asking = undefined;
        const remove = async (kind: "item" | "stack") => {
            asking = undefined;
            const picture = kind === "item" ? at : undefined;
            const gone = (picture === undefined ? stack.items : [stack.items[picture]]).flatMap(i => i.link ? [i.link] : []);
            note.textContent = "Deleting…";
            const message = await host.remove(stack, picture);
            gone.concat((picture === undefined ? stack.items : [stack.items[picture]]).map(i => i.url)).forEach(url => picks.delete(url));
            drawTray();
            // What the host listed has what was taken off it left out, if all of it was. Anything it kept is still there.
            if (!message) remote = remote.map(s => ({ ...s, items: s.items.filter(i => !gone.includes(i.url)) })).filter(s => s.items.length);
            rebuild();
            if (picture === undefined) chosen = undefined;
            at = Math.max(0, Math.min(at, (chosen?.items.length ?? 1) - 1));
            draw();
            note.textContent = message || "Deleted.";
        };
        if (asking) {
            const what = asking === "stack" ? (whole ? "this photo" : "this photo and its renderings") : "this rendering";
            const hosted = stack.items.some(i => i.link || !i.local);
            detail.replaceChildren(
                <div class="lscg-photo-warning">{`Delete ${what}?${hosted ? (host.hostRemoves() ? " They're also taken off your host, so a link you shared stops working." : " Your host can't remove files, so a link already shared keeps working.") : ""}`}</div> as HTMLElement,
                <div class="lscg-photo-row">
                    {button("Delete", () => { void remove(asking!); }, "delete")}
                    {button("Keep", () => { asking = undefined; drawDetail(); })}
                </div> as HTMLElement,
            );
            return;
        }
        // Only a photo this browser can still send somewhere can have another made of it.
        const make = host.makeFor?.(stack, () => drawDetail());
        if (!make) makeOpen = false;
        side.hidden = !makeOpen;
        side.replaceChildren(...(makeOpen && make ? [
            <div class="lscg-photo-header"><b>Make a rendering</b>
                <button type="button" class="lscg-photo-button lscg-photo-icon lscg-photo-icon-close" aria-label="Close" title="Close"
                    onClick={() => { makeOpen = false; drawDetail(); }}>{"✕"}</button>
            </div> as HTMLElement,
            make,
        ] : []));
        const deleteOne = button("Delete rendering", () => { asking = "item"; drawDetail(); }, "delete");
        const deleteAll = button(whole ? "Delete photo" : "Delete stack", () => { asking = "stack"; drawDetail(); }, "delete");
        // Two ways to delete share one button, so the row fits.
        let remover: HTMLButtonElement | null = deletableItem ? deleteOne : deletable ? deleteAll : null;
        if (deletableItem && deletable) {
            const more = button("Delete…", () => toggleMenu(more, [deleteOne, deleteAll]), "delete");
            more.setAttribute("aria-haspopup", "menu");
            more.setAttribute("aria-expanded", "false");
            remover = more;
        }
        detail.replaceChildren(
            <div class="lscg-photo-strip">{stack.items.map((it, i) =>
                <span class="lscg-photo-pickable">
                    <button type="button" class="lscg-photo-thumb" aria-label={it.label} aria-pressed={String(i === at)} title={it.label}
                        onClick={() => { at = i; asking = undefined; drawDetail(); }}><img src={it.url} alt="" /></button>
                    {pickBox(it)}
                </span>)}
            </div> as HTMLElement,
            <div class="lscg-photo-stack-info"><b>{stack.title}</b><br />{[stack.subjects.join(", "), stackCaption(stack), dayOf(stack.date)].filter(v => !!v).join(" · ")}</div> as HTMLElement,
            <div class="lscg-photo-row">
                {button(item.local ? "Open" : "View", () => {
                    if (item.local) { dialog.close(); host.open(stack, at); } else host.view(item.url, `${stack.title}: ${item.label}`);
                })}
                {button("Copy link", () => {
                    if (item.link) {
                        void navigator.clipboard.writeText(item.link).then(() => { note.textContent = "Link copied."; }, () => { note.textContent = "The browser wouldn't copy it."; });
                    } else {
                        withLink(item, link => { void navigator.clipboard.writeText(link).then(() => { note.textContent = "Link copied."; }, () => { note.textContent = "The browser wouldn't copy it."; }); });
                    }
                }, "link")}
                {sendTo(item)}
                {make ? button(makeOpen ? "Hide making" : "Make a rendering", () => { makeOpen = !makeOpen; drawDetail(); }, "add") : null}
                {remover}
            </div> as HTMLElement,
        );
    };

    const card = (stack: Stack) => {
        const cover = stack.items[coverOf(stack)];
        const made = stack.items.length - 1; // what's been made from the photo, which is shown small if there's any
        const layers = Math.max(1, Math.min(made, 3));
        return <button type="button" class="lscg-photo-stack" aria-pressed={String(stack === chosen)}
            aria-label={made ? `${stack.title}, ${made} ${made === 1 ? "rendering" : "renderings"}` : stack.title}
            onClick={() => { chosen = stack; at = coverOf(stack); asking = undefined; markChosen(); drawDetail(); }}>
            <span class="lscg-photo-pile" data-layers={String(layers)}>
                <img src={cover.url} alt="" loading="lazy" />
                {made ? <span class="lscg-photo-inset" title="The photo it was made from"><img src={stack.items[0].url} alt="" loading="lazy" /></span> : null}
                {made > 1 ? <span class="lscg-photo-count" title={`${made} renderings`}>{made}</span> : null}
                {stack.items.some(i => i.link || !i.local) ? <span class="lscg-photo-uploaded" title="Uploaded">{icon("cloud")}</span> : null}
            </span>
            <span class="lscg-photo-stack-who">{stack.subjects.join(", ") || stack.title}</span>
            <span class="lscg-photo-stack-what">{stackCaption(stack) || stack.title}</span>
        </button> as HTMLElement;
    };

    // Only the rows in view are in the page; `mounted` are those, by row, and `drawn` their cards.
    let shown: Stack[] = [];
    let columns = 0;
    let layout: ReturnType<typeof layoutStacks> = { rows: [], height: 0 };
    const mounted = new Map<number, HTMLElement>();
    const drawn = new Map<Stack, HTMLElement>();

    const emPx = () => parseFloat(getComputedStyle(grid).fontSize) || 16;
    /** How many cards fit across. Where nothing has been laid out (hidden, or no layout engine) it's a window's worth. */
    const columnsFor = () => {
        const style = getComputedStyle(grid);
        const width = (grid.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)) / emPx();
        return Math.max(1, Math.floor(((width > 0 ? width : 50) + COLUMN_GAP) / (CARD_WIDTH + COLUMN_GAP)));
    };

    const rowElement = (row: StackRow): HTMLElement => {
        const element = (row.kind === "day"
            ? <h3 class="lscg-photo-day"><span>{row.day}</span></h3>
            : <div class="lscg-photo-stack-row">{row.stacks!.map(stack => { const c = card(stack); markCard(c, stack); drawn.set(stack, c); return c; })}</div>) as HTMLElement;
        element.style.top = `${row.top}em`;
        element.style.height = `${row.height}em`;
        if (row.kind === "cards") element.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
        return element;
    };

    /** Brings the rows in view into the page, and takes out the ones that have left it. */
    const mount = () => {
        const em = emPx();
        const top = grid.scrollTop / em;
        const from = top - OVERSCAN;
        const to = top + (grid.clientHeight || 40 * em) / em + OVERSCAN;
        layout.rows.forEach((row, i) => {
            const inView = row.top + row.height > from && row.top < to;
            const element = mounted.get(i);
            if (inView && !element) {
                const made = rowElement(row);
                mounted.set(i, made);
                canvas.append(made);
            } else if (!inView && element) {
                element.remove();
                mounted.delete(i);
                row.stacks?.forEach(stack => drawn.delete(stack));
            }
        });
    };

    /** Works the rows out again, for new stacks or a new width, and draws the ones in view. */
    const relayout = () => {
        columns = columnsFor();
        layout = layoutStacks(shown, columns);
        canvas.style.height = `${layout.height}em`;
        mounted.forEach(element => element.remove());
        mounted.clear();
        drawn.clear();
        mount();
    };

    const markCard = (element: HTMLElement, stack: Stack) => {
        element.setAttribute("aria-pressed", String(stack === chosen));
        element.setAttribute("data-picked", String(stack.items.some(i => picks.has(i.url))));
    };
    const markChosen = () => drawn.forEach(markCard);

    grid.addEventListener("scroll", mount);
    const resizing = typeof ResizeObserver === "function" ? new ResizeObserver(() => { closeMenu(); if (columnsFor() !== columns) relayout(); else mount(); }) : undefined;
    resizing?.observe(grid);

    const draw = () => {
        // Whoever's in the stacks, the most often first, to pick between.
        const counts = new Map<string, number>();
        stacks.forEach(s => s.subjects.forEach(n => counts.set(n, (counts.get(n) ?? 0) + 1)));
        const names = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name]) => name);
        if (who && !names.includes(who)) who = "";
        const chip = (label: string, name: string) =>
            <button type="button" class="lscg-photo-button lscg-photo-chip" aria-pressed={String(who === name)} onClick={() => { who = name; draw(); }}>{label}</button> as HTMLElement;
        chips.replaceChildren(...(names.length > 1 ? [chip("Everyone", ""), ...names.map(n => chip(n, n))] : []));

        drawTray(); // what's picked may have changed in the flyout
        shown = filterStacks(stacks, search.value, who);
        if (loading === 0) note.textContent = stacks.length ? `${shown.length} of ${stacks.length}` : host.bucket ? "No photos here or on your host yet." : "No photos kept in this browser yet.";
        if (chosen && !shown.includes(chosen)) chosen = undefined;
        relayout();
        drawDetail();
    };

    /** The list as it is now: what this browser kept, with what the host listed. Whatever was picked stays picked. */
    const rebuild = () => {
        const keep = chosen?.id;
        stacks = mergeStacks(host.local(), remote);
        chosen = stacks.find(s => s.id === keep);
    };

    /** Shows what this browser kept at once, and what's on the host when it answers. */
    const load = () => {
        const mine = ++loading;
        asking = undefined;
        remote = [];
        rebuild();
        if (!host.bucket) {
            loading = 0;
            draw();
            return;
        }
        note.textContent = "Loading your host…";
        draw();
        host.bucket().then(found => {
            if (mine !== loading) return;
            loading = 0;
            remote = found;
            rebuild();
            draw();
        }, (error: unknown) => {
            if (mine !== loading) return;
            loading = 0;
            draw();
            note.textContent = `Couldn't read your host: ${error instanceof Error ? error.message : "something went wrong."}`;
        });
    };

    search.addEventListener("input", draw);

    dialog.append(
        <div class="lscg-photo-header"><b>Camera roll</b>
            <button type="button" class="lscg-photo-button" onClick={load}>Refresh</button>
            <button type="button" class="lscg-photo-button lscg-photo-icon lscg-photo-icon-close" aria-label="Close" title="Close" onClick={() => dialog.close()}>{"✕"}</button>
        </div> as HTMLElement,
        <div class="lscg-photo-row">{search}</div> as HTMLElement,
        chips,
        note,
        <div class="lscg-photo-stack-body">
            <div class="lscg-photo-stack-main">{grid}{tray}{detail}</div>
            {side}
        </div> as HTMLElement,
        menu,
    );
    // What's made from the roll comes back here, so follow it.
    const unwatch = host.watch?.(() => { if (loading >= 0) { rebuild(); draw(); } });
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    // A click off the menu shuts it, and so does Esc, which leaves the roll open.
    dialog.addEventListener("click", event => {
        const target = event.target as Node;
        if (opener && !menu.contains(target) && !opener.contains(target)) closeMenu();
    }, true);
    dialog.addEventListener("cancel", event => {
        if (menu.hidden) return;
        event.preventDefault();
        closeMenu();
    });
    dialog.addEventListener("close", () => { loading = -1; unwatch?.(); host.closed?.(); resizing?.disconnect(); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
    load();
}

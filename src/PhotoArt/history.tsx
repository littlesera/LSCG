// The photos uploaded before, read back from the player's own host, so they can be looked through, found by who and
// where and when, and posted again. It lists what the host says it has: nothing is downloaded or changed there.
import { h } from "tsx-dom";
import type { PhotoSharer } from "./panel";
import type { HistoryItem } from "./share";

/** The text a search looks in: every label of a photo. */
export function searchText(item: HistoryItem): string {
    return [item.title, ...item.subjects, item.type, item.room, item.date ? new Date(item.date).toLocaleDateString() : ""]
        .filter(v => !!v).join(" ").toLowerCase();
}

/** Photos whose labels contain every word typed. */
export function filterHistory(items: HistoryItem[], query: string): HistoryItem[] {
    const words = query.toLowerCase().split(/\s+/).filter(w => !!w);
    return words.length ? items.filter(item => words.every(w => searchText(item).includes(w))) : items;
}

/** The labels of one photo on a line: "Alice, Bea · chest photo · Cozy Room · 10 Dec 2026". */
export function captionOf(item: HistoryItem): string {
    const date = item.date ? new Date(item.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
    return [item.subjects.join(", "), item.type, item.room, date].filter(v => !!v).join(" · ");
}

export function openHistory(sharer: PhotoSharer, view: (url: string, title?: string) => void): void {
    const dialog = <dialog class="lscg-photo-viewer lscg-photo-history" aria-label="Photo history" /> as HTMLDialogElement;
    const note = <div class="lscg-photo-note" role="status" /> as HTMLElement;
    const grid = <div class="lscg-photo-history-grid" /> as HTMLElement;
    const search = <input type="search" placeholder="Search names, rooms, dates…" aria-label="Search the history" /> as HTMLInputElement;
    const people = <select aria-label="Who to send to" /> as HTMLSelectElement;
    let items: HistoryItem[] = [];

    const button = (label: string, onClick: () => void) =>
        <button type="button" class="lscg-photo-button" onClick={onClick}>{label}</button> as HTMLButtonElement;
    const fillPeople = () => {
        const who = sharer.people();
        people.replaceChildren(...(who.length ? who.map(p => <option value={p.id}>{p.name}</option>) : [<option>No one else is here</option>]) as HTMLElement[]);
        people.disabled = !who.length;
    };
    const send = (item: HistoryItem, id?: number) => {
        const failed = id === undefined ? (sharer.toRoom(item.url), null) : sharer.toPerson(id, item.url);
        note.textContent = failed ?? (id === undefined ? "Shared with the room." : `Sent to ${people.selectedOptions[0]?.textContent}.`);
    };
    const draw = () => {
        const shown = filterHistory(items, search.value);
        note.textContent = items.length ? `${shown.length} of ${items.length}` : "Nothing in the history yet.";
        grid.replaceChildren(...shown.map(item => <figure class="lscg-photo-history-item">
            <img src={item.url} alt={item.title ?? "Photo"} loading="lazy" title="View full size"
                onClick={() => view(item.url, item.title ?? "Photo")} />
            <figcaption>{item.title ? <b>{item.title}</b> : null}<br />{captionOf(item)}</figcaption>
            <div class="lscg-photo-row">
                {button("Share to room", () => send(item))}
                {button("Send", () => { if (!people.disabled) send(item, Number(people.value)); })}
                {button("Copy link", () => {
                    navigator.clipboard.writeText(item.url).then(
                        () => { note.textContent = "Link copied."; }, () => { note.textContent = "The browser wouldn't copy it."; });
                })}
            </div>
        </figure>) as HTMLElement[]);
    };
    const load = () => {
        note.textContent = "Loading…";
        grid.replaceChildren();
        fillPeople();
        sharer.history().then(found => { items = found; draw(); }, (error: unknown) => {
            note.textContent = `Couldn't read the history: ${error instanceof Error ? error.message : "something went wrong."}`;
        });
    };
    search.addEventListener("input", draw);

    dialog.append(
        <div class="lscg-photo-header"><b>Photo history</b>{button("Refresh", load)}{button("✕", () => dialog.close())}</div> as HTMLElement,
        <div class="lscg-photo-row">{search}{people}</div> as HTMLElement,
        note,
        grid,
    );
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    load();
}

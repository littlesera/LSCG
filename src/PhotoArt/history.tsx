// Finding photos in what the player's own host lists: the words a search looks in, and one photo on a line. (The camera roll
// itself is in stacks.tsx.)
import type { HistoryItem } from "./share";

/** The text a search looks in: every label of a photo. */
export function searchText(item: HistoryItem): string {
    return [item.title, ...item.subjects, item.type, item.room, item.ref, item.date ? new Date(item.date).toLocaleDateString() : ""]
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
    return [item.subjects.join(", "), item.type, item.n ? `rendering ${item.n}` : "", item.room, date].filter(v => !!v).join(" · ");
}

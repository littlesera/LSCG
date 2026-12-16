// The flyout's pictures on buttons. Where the game has one for the job it's the game's own, so Photolab looks like it
// belongs; where it doesn't, ours is drawn as a line icon in the text colour.

/** The game's own, by the name of its picture in Icons/. */
const GAME = {
    save: "Download",
    copy: "Copy",
    share: "Chat",
    make: "Magic",
    add: "Plus",
    upload: "Upload",
    search: "Search",
    prev: "Prev",
    next: "Next",
    delete: "Trash",
} as const;

/** Ours: the inside of a 24 x 24 line icon. */
const DRAWN = {
    link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    more: "M5 12h.01M12 12h.01M19 12h.01",
    stacks: "M12 4l9 4-9 4-9-4zM3 12l9 4 9-4M3 16l9 4 9-4",
    prompt: "M6 3h9l4 4v14H6zM9 12h7M9 16h7",
    picture: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
    text: "M6 4h12v16H6zM9 9h6M9 13h6",
    paste: "M9 4h6v3H9zM9 5H6v16h12V5h-3M9 12h6M9 16h4",
    hand: "M7 11V5a2 2 0 0 1 4 0v5m0-1V4a2 2 0 0 1 4 0v6m0-3a2 2 0 0 1 4 0v7a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-3-5a2 2 0 0 1 3-2l2 2",
    room: "M4 11l8-7 8 7v9H4z",
    person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4-6 8-6s7 2 8 6",
    cloud: "M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9a4.5 4.5 0 0 1 0 9z",
    lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
    tick: "M5 12l5 5 9-10",
    minimize: "M6 12h12",
    close: "M6 6l12 12M18 6L6 18",
    cog: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
} as const;

export type IconName = keyof typeof GAME | keyof typeof DRAWN;

/** A small element showing the icon, hidden from screen readers: the button it's on has the words. */
export function icon(name: IconName): HTMLElement {
    const glyph = document.createElement("span");
    glyph.className = "lscg-photo-glyph";
    glyph.setAttribute("aria-hidden", "true");
    if (name in GAME) {
        glyph.style.backgroundImage = `url("Icons/${GAME[name as keyof typeof GAME]}.png")`;
    } else {
        // Our own markup and path data, never anything typed in.
        glyph.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${DRAWN[name as keyof typeof DRAWN]}"/></svg>`;
    }
    return glyph;
}

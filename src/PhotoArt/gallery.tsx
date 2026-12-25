// Image links in chat, two or more of them shown as a slider: whoever posted them, and however they were typed. A link on its
// own is left to whatever else shows pictures in chat, unless the player asks for those here too. The messages themselves are
// ordinary links, so players without LSCG still get them. Nothing is loaded until Show is clicked, and then only the
// picture on screen.
import { h } from "tsx-dom";
import { viewImage } from "./panel";

/** The link as it may be shown, or null: https, a picture by its name, and on a domain name (not localhost or a bare IP). */
export function galleryLink(text: string): string | null {
    let url: URL;
    try {
        url = new URL(text);
    } catch {
        return null;
    }
    // The parser has already written any form of an IPv4 address as dotted numbers, and put IPv6 ones in brackets.
    const host = url.hostname.replace(/\.$/, "");
    if (url.protocol !== "https:" || host === "localhost" || host.endsWith(".localhost") || host.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return /\.(png|jpe?g|webp|gif)$/i.test(url.pathname) ? url.href : null;
}

/** The picture links in a message, and whether there's nothing else in it. */
export function galleryLinks(message: string): { links: string[]; only: boolean } {
    const links: string[] = [];
    let only = true;
    for (const word of message.split(/\s+/)) {
        // Brackets and punctuation around a link aren't part of it: some add-ons put links in brackets to keep gags off them.
        const bare = word.replace(/^[(<[{"'（]+|[)>\]}"'.,;:!?）]+$/g, "");
        if (!bare) continue;
        const link = galleryLink(bare);
        if (!link) only = false;
        else if (!links.includes(link)) links.push(link);
    }
    return { links, only: only && links.length > 0 };
}

const LOG = "TextAreaChatLog";

/** Keeps the chat at its end, if it was there, while what's in it grows. */
function keepingEnd(): () => void {
    const atEnd = typeof ElementIsScrolledToEnd === "function" && ElementIsScrolledToEnd(LOG);
    return () => { if (atEnd) ElementScrollToEnd(LOG); };
}

/** The element holding a message's text, making one where the game put the text straight into the line. */
function textOf(line: HTMLElement, message: string): HTMLElement | null {
    const content = line.querySelector<HTMLElement>(":scope > .chat-room-message-content");
    if (content) return content;
    const node = Array.from(line.childNodes).find(n => n.nodeType === Node.TEXT_NODE && n.textContent === message);
    if (!node) return null;
    const wrapper = <span /> as HTMLElement;
    node.replaceWith(wrapper);
    wrapper.append(node);
    return wrapper;
}

/** Who a line is from and where it went: only lines alike in all of it share a gallery. */
export interface GalleryFrom {
    Type: string;
    Sender?: number;
    Target?: number;
}

/** How soon after the last one a message of links must come to join its gallery. */
const JOIN_MS = 60_000;

interface Gallery {
    from: string;
    at: number;
    /** Takes in the links of the line that followed. */
    join(line: HTMLElement, links: string[]): void;
}

/** The gallery each line of the chat is part of. */
const galleries = new WeakMap<Element, Gallery>();

/** Adds a gallery to a chat line with more than one picture link in it, or with one if `single`. Where the message is nothing
 *  but links they're put away behind "Links", so a long run of them doesn't fill the chat, and one right after another of the
 *  same sender's joins its gallery, even with only one link: a long run is split over several messages. */
export function attachGallery(line: HTMLElement, message: string, from: GalleryFrom, single = false): void {
    const { links, only } = galleryLinks(message);
    if (!links.length) return;
    const key = `${from.Type}:${from.Sender}:${from.Target ?? ""}`;
    const last = line.previousElementSibling ? galleries.get(line.previousElementSibling) : undefined;
    if (only && last?.from === key && Date.now() - last.at < JOIN_MS) {
        last.join(line, links);
        galleries.set(line, last);
        return;
    }
    if (links.length < 2 && !single) return;

    const all = [...links];
    const hidden: HTMLElement[] = []; // what "Links" brings back: this line's text, and the lines that joined
    let at = 0;
    const summary = <span /> as HTMLElement;
    const show = <button type="button" class="lscg-chat-gallery-button" aria-expanded="false">Show</button> as HTMLButtonElement;
    const reveal = <button type="button" class="lscg-chat-gallery-button" aria-pressed="false" hidden>Links</button> as HTMLButtonElement;
    const counter = <span class="lscg-chat-gallery-count" /> as HTMLElement;
    const slide = <button type="button" class="lscg-chat-gallery-slide" /> as HTMLButtonElement;
    const arrow = (label: string, glyph: string, by: number) =>
        <button type="button" class="lscg-chat-gallery-arrow" aria-label={label} title={label}
            onClick={() => { at = (at + by + all.length) % all.length; draw(); }}>{glyph}</button> as HTMLButtonElement;
    const previous = arrow("Previous photo", "\u2039", -1);
    const next = arrow("Next photo", "\u203A", 1);
    const slider = <div class="lscg-chat-gallery-slider" hidden>{previous}{slide}{next}{counter}</div> as HTMLElement;

    const describe = () => {
        const count = all.length === 1 ? "1 photo" : `${all.length} photos`;
        summary.textContent = `${count} from ${[...new Set(all.map(link => new URL(link).hostname))].join(", ")}`;
        previous.hidden = next.hidden = counter.hidden = all.length < 2;
        counter.textContent = `${at + 1} / ${all.length}`;
    };
    const draw = () => {
        describe();
        const link = all[at];
        const name = `Photo ${at + 1} of ${all.length}`;
        const image = <img src={link} alt={name} referrerPolicy="no-referrer" /> as HTMLImageElement;
        const settle = keepingEnd();
        image.addEventListener("load", settle);
        image.addEventListener("error", () => { if (slide.contains(image)) slide.textContent = "Couldn't load"; });
        slide.title = link;
        slide.setAttribute("aria-label", name);
        slide.replaceChildren(image);
    };
    slide.addEventListener("click", () => viewImage(all[at], `Photo ${at + 1} of ${all.length}`, all));
    show.addEventListener("click", () => {
        const opening = slider.hidden;
        const settle = keepingEnd();
        slider.hidden = !opening;
        show.textContent = opening ? "Hide" : "Show";
        show.setAttribute("aria-expanded", String(opening));
        if (opening) draw();
        else slide.replaceChildren();
        settle();
    });
    reveal.addEventListener("click", () => {
        const showing = reveal.getAttribute("aria-pressed") !== "true";
        const settle = keepingEnd();
        reveal.setAttribute("aria-pressed", String(showing));
        hidden.forEach(element => { element.hidden = !showing; });
        settle();
    });
    const putAway = (element: HTMLElement) => {
        element.classList.add("lscg-chat-gallery-text");
        element.hidden = reveal.getAttribute("aria-pressed") !== "true";
        hidden.push(element);
        reveal.hidden = false;
    };

    const card = <div class="lscg-chat-gallery"><div class="lscg-chat-gallery-bar">{summary}{show}{reveal}</div>{slider}</div> as HTMLElement;
    const text = only ? textOf(line, message) : null;
    if (text) {
        putAway(text);
        text.after(card);
    } else {
        line.append(card);
    }
    describe();

    const gallery: Gallery = {
        from: key, at: Date.now(),
        join: (joined, more) => {
            const settle = keepingEnd();
            more.filter(link => !all.includes(link)).forEach(link => all.push(link));
            putAway(joined);
            gallery.at = Date.now();
            describe();
            settle();
        },
    };
    galleries.set(line, gallery);
}

/** As many messages as it takes to post these links, each within `max` characters. A link longer than that is left out. */
export function linkMessages(links: string[], max: number): string[] {
    const messages: string[] = [];
    for (const link of links.filter(l => l.length <= max)) {
        const last = messages[messages.length - 1];
        if (last !== undefined && last.length + 1 + link.length <= max) messages[messages.length - 1] = `${last}\n${link}`;
        else messages.push(link);
    }
    return messages;
}

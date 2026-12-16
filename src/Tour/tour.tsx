// A card that points at part of LSCG's settings, for guided tours and the offer of one. Nothing is blocked: the player
// can use the screen under it, and going anywhere else closes it.
import { h } from "tsx-dom";
import { DomOverlayHost } from "Dom/host";
import { Button, revealSetting } from "Dom/kit";
import { markTourOffered, shouldOfferTour } from "changelog/updateState";
import { goToScreen, settingsLockReason } from "changelog/navigate";
import { GUI } from "Settings/settingUtils";
import { GuiSubscreen } from "Settings/settingBase";
import { featureButton } from "Settings/menuAreas";
import { SCREEN_TOURS, TOURS, TourStep, TourTarget } from "./tours";

interface Card {
    /** The screen it belongs to. */
    screen: string;
    title: string;
    body: string;
    footer: HTMLElement[];
    /** Part of the canvas, or an element, to outline. A function finds it again each frame, for an element that is
     *  built a moment after the screen opens. */
    target?: RectTuple | HTMLElement | (() => HTMLElement | undefined);
    /** Where to put the card, instead of beside its target. */
    at?: RectTuple;
    /** Carry on from the card, with this, once the player opens this screen. */
    advanceOn?: { screen: string; then: () => void };
    /** What the keyboard does while the card is up: the arrows go back and forward, space takes the way on. */
    keys?: { back?: () => void; next?: () => void; space?: () => void };
}

const GAP = 12;

let open: { card: Card; host: DomOverlayHost; frame: number } | undefined;
/** Set while a tour is moving between screens or showing, so the main menu doesn't offer one over it. */
let touring = false;

/** Arrow keys and space drive a tour card, unless the player is typing somewhere. The game doesn't also get a key used. */
function onKey(event: KeyboardEvent): void {
    const keys = open?.card.keys;
    if (!keys || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const action = event.key === "ArrowLeft" ? keys.back : event.key === "ArrowRight" ? keys.next : event.key === " " ? keys.space : undefined;
    const target = event.target instanceof HTMLElement ? event.target : undefined;
    if (!action || target?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // A focused button would otherwise be pressed by the space as well, when it is let go.
    if (target?.closest("button, a")) target.blur();
    action();
}

function close(): void {
    if (!open) return;
    window.removeEventListener("keydown", onKey, true);
    cancelAnimationFrame(open.frame);
    open.host.unmount();
    open = undefined;
}

export function endTour(): void {
    touring = false;
    close();
}

interface Box { left: number; top: number; width: number; height: number }

/** Where a card of this size goes: under its target, else over it, else beside it, always on screen. */
export function placeCard(area: { width: number; height: number }, card: { width: number; height: number }, target?: Box): { left: number; top: number } {
    const clamp = (value: number, size: number, max: number) => Math.max(0, Math.min(value, max - size));
    let left = (area.width - card.width) / 2;
    let top = (area.height - card.height) / 2;
    if (target) {
        left = target.left;
        top = target.top + target.height + GAP;
        if (top + card.height > area.height) {
            top = target.top - card.height - GAP;
            if (top < 0) {
                top = target.top;
                left = target.left + target.width + GAP;
                if (left + card.width > area.width) left = target.left - card.width - GAP;
            }
        }
    }
    return { left: clamp(left, card.width, area.width), top: clamp(top, card.height, area.height) };
}

/** Moves the outline and the card to where their target is now (it scrolls, and the window resizes). */
function place(): void {
    const root = open?.host.root;
    if (!open || !root) return;
    const spot = root.querySelector<HTMLElement>(".lscg-tour-spot")!;
    const el = root.querySelector<HTMLElement>(".lscg-tour-card")!;
    const area = root.getBoundingClientRect();
    const toBox = ([x, y, width, height]: RectTuple): Box =>
        ({ left: x * area.width / 2000, top: y * area.height / 1000, width: width * area.width / 2000, height: height * area.height / 1000 });

    const { target, at } = open.card;
    let box: Box | undefined;
    if (Array.isArray(target)) box = toBox(target);
    else {
        const element = typeof target === "function" ? target() : target;
        const r = element?.isConnected ? element.getBoundingClientRect() : undefined;
        if (r && r.width > 0)
            box = { left: r.left - area.left, top: r.top - area.top, width: r.width, height: r.height };
    }
    spot.hidden = !box;
    if (box) Object.assign(spot.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    const position = at ? toBox(at) : placeCard(area, { width: el.offsetWidth, height: el.offsetHeight }, box);
    Object.assign(el.style, { left: `${position.left}px`, top: `${position.top}px` });
}

function follow(): void {
    if (!open) return;
    if (CurrentScreen !== "Preference") return endTour();
    const here = GUI.instance?.currentSubscreen?.name;
    const { advanceOn } = open.card;
    if (advanceOn && here === advanceOn.screen) return advanceOn.then();
    if (here !== open.card.screen || GUI.instance?.currentSubscreen?.awayFromTour) return endTour();
    place();
    open.frame = requestAnimationFrame(follow);
}

function show(card: Card): void {
    close();
    const host = new DomOverlayHost("lscg-tour", [0, 0, 2000, 1000], () => [
        <div class="lscg-tour-spot" />,
        <div class="lscg-tour-card" role="dialog" aria-label={card.title}>
            <h2>{card.title}</h2>
            <p>{card.body}</p>
            <div class="lscg-tour-actions">{card.footer}</div>
        </div>,
    ], { className: "lscg-kit lscg-tour" });
    host.mount();
    open = { card, host, frame: 0 };
    if (card.keys) window.addEventListener("keydown", onKey, true); // ahead of the game's own keys
    follow();
}

const visible = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).find(el => !el.closest("[hidden]"));

/** What to outline for a step: the first of its targets that is there. */
function resolve(target: TourStep["target"]): Card["target"] {
    const list = target ? ([] as TourTarget[]).concat(target) : [];
    const root = document.querySelector<HTMLElement>(".lscg-screen");
    for (const t of list) {
        if ("area" in t) return t.area;
        if ("menuButton" in t) {
            const index = GUI.instance?.subscreens.filter(s => s.name !== "MainMenu" && !s.hidden).findIndex(s => s.name === t.menuButton) ?? -1;
            if (index >= 0) return featureButton(index);
        } else if ("reveal" in t) {
            const element = root ? revealSetting(root, t.reveal) : undefined;
            if (element) return element;
        } else if (visible(t.selector))
            return () => visible(t.selector);
    }
    // Nothing yet: a selector may match once the screen has finished building.
    const late = list.find((t): t is { selector: string } => "selector" in t);
    return late ? () => visible(late.selector) : undefined;
}

/** Starts a tour from one of LSCG's settings screens. With `returnTo`, finishing or ending it goes back there.
 *  False if there is no such tour, or the settings are locked. */
export function startTour(id: string, opts: { returnTo?: string } = {}): boolean {
    const steps = TOURS[id];
    if (!steps || settingsLockReason()) return false;
    // Backing out of a screen goes where it would have, which a tour started from one that was reached by a link keeps.
    const back = opts.returnTo ?? GUI.instance?.returnTo ?? undefined;
    const leave = () => {
        endTour();
        if (opts.returnTo) goToScreen(opts.returnTo);
    };
    /** Shows a step. A step that has nothing to point at, and can be left out, is passed over in the direction going. */
    const step = (index: number, direction: 1 | -1 = 1): void => {
        const { screen, title, body, target, section, optional, awaits } = steps[index];
        close();
        touring = true;
        if (!goToScreen(screen, { returnTo: back })) return endTour();
        const pointer = resolve(target);
        if (optional && !pointer) {
            const next = index + direction;
            return next >= 0 && next < steps.length ? step(next, direction) : direction > 0 ? leave() : step(index + 1);
        }
        const last = index === steps.length - 1;
        // Where the part of a longer tour this step belongs to ends, if there is more after it.
        const skipTo = section ? steps.findIndex((s, i) => i > index && s.section !== section) : -1;
        const goBack = index > 0 ? () => step(index - 1, -1) : undefined;
        const goNext = awaits ? undefined : () => last ? leave() : step(index + 1);
        const goSkip = skipTo > index ? () => step(skipTo) : undefined;
        show({
            screen, title, body,
            target: pointer,
            advanceOn: awaits ? { screen: awaits, then: () => step(index + 1) } : undefined,
            keys: { back: goBack, next: goNext, space: goNext ?? goSkip },
            footer: [
                <small>{`${index + 1} of ${steps.length}`}</small> as HTMLElement,
                ...(goBack ? [Button("Back", goBack)] : []),
                ...(goSkip ? [Button("Skip section", goSkip)] : []),
                ...(goNext ? [Button(last ? "Done" : "Next", goNext)] : []),
                ...(last ? [] : [Button("End tour", leave)]),
            ],
        });
    };
    step(0);
    return true;
}

/** The one-time offer on a new player's first visit to the main menu. Either answer is the end of it. */
export function offerTour(): void {
    if (touring || !shouldOfferTour() || settingsLockReason()) return;
    show({
        screen: "MainMenu",
        at: [1150, 280, 750, 200],
        title: "New to LSCG?",
        body: "Want a tour of the settings? You can skip any part you don't need.",
        footer: [
            Button("Take the tour", () => { markTourOffered(); startTour("welcome"); }),
            Button("No thanks", () => { markTourOffered(); close(); }),
        ],
    });
}

GuiSubscreen.tour = {
    has: screen => screen in SCREEN_TOURS && !settingsLockReason(),
    start: screen => { startTour(SCREEN_TOURS[screen]); },
};

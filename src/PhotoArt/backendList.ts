// The backends a photo is offered to, as one list: the main one first, then the others in the order they were added. It is
// kept as `backend` and `alsoSend` so accounts from before there was a list still read right.
import type { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { BACKENDS, isBackend } from "./providers";

type Listed = Pick<PhotoArtSettingsModel, "backend" | "alsoSend">;

const known = (id: PhotoBackend | undefined): id is PhotoBackend => isBackend(id);

/** The main backend, then the rest: each once, and none the game has never heard of. */
export function backendList(s: Listed): PhotoBackend[] {
    const main: PhotoBackend = known(s.backend) ? s.backend : "manual";
    return [main, ...new Set((s.alsoSend ?? []).filter(id => known(id) && id !== main))];
}

/** Puts a backend at the end of the list. */
export function addBackend(s: Listed, id: PhotoBackend): void {
    if (!known(id) || backendList(s).includes(id)) return;
    s.alsoSend = [...backendList(s).slice(1), id];
}

/** Takes one out of the list, and the next becomes the main one if it was that. The last can't be taken out. */
export function removeBackend(s: Listed, id: PhotoBackend): void {
    const list = backendList(s);
    if (list.length < 2 || !list.includes(id)) return;
    const [main, ...rest] = list.filter(other => other !== id);
    s.backend = main;
    s.alsoSend = rest;
}

/** Moves a backend to the front, and the one that was there to the front of the rest. */
export function makeMain(s: Listed, id: PhotoBackend): void {
    const list = backendList(s);
    if (!list.includes(id) || list[0] === id) return;
    s.backend = id;
    s.alsoSend = [list[0], ...list.slice(1).filter(other => other !== id)];
}

/** Puts the backends in this order, the first being the main one. Any left out stay, after those given; ones not in the list are ignored. */
export function reorderBackends(s: Listed, order: PhotoBackend[]): void {
    const list = backendList(s);
    const next = [...new Set([...order.filter(id => list.includes(id)), ...list])];
    s.backend = next[0];
    s.alsoSend = next.slice(1);
}

/** What could still be added. */
export function unlisted(s: Listed): PhotoBackend[] {
    const list = backendList(s);
    return (Object.keys(BACKENDS) as PhotoBackend[]).filter(id => !list.includes(id));
}

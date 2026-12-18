// Where a photo may go: which backends are listed, switched off or set up, how explicit a photo each takes, and why one can't have
// this photo. Asked by Photolab when it sends and by the settings screen when it shows the list, so both answer alike.
import type { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";
import { backendList } from "./backendList";
import { CONTENT_LEVEL_NAMES, ContentLevel } from "./describe";
import { backendConfig, backendDisabled } from "./localConfig";
import { BACKENDS } from "./providers";

/** What the account's settings say of where photos go. */
export type BackendSettings = Pick<PhotoArtSettingsModel, "backend" | "alsoSend" | "confirm">;

/** The most explicit photo a backend is sent: the player's choice, never past what the service allows. */
export function contentLimit(backend: PhotoBackend): ContentLevel {
    const info = BACKENDS[backend];
    return Math.min(info.maxLimit, backendConfig(backend).limit ?? info.defaultLimit);
}

export interface BackendState {
    /** First in the list: the one a photo goes to even if it isn't set up, so its own error says what's missing. */
    main: boolean;
    /** Switched off: its settings are kept, but nothing is sent to it. */
    off: boolean;
    /** Enough is filled in to try it. */
    setUp: boolean;
    /** Sends a picture back. A hand-off only readies a tab. */
    generates: boolean;
}

export function backendState(id: PhotoBackend, s: BackendSettings): BackendState {
    const info = BACKENDS[id];
    return { main: backendList(s)[0] === id, off: backendDisabled(id), setUp: info.configured(backendConfig(id)), generates: !!info.generate };
}

/** Where each photo may go: the main backend first, then the others in the list, leaving out any switched off. */
export function targetsOf(s: BackendSettings): PhotoBackend[] {
    return backendList(s).filter(id => !backendDisabled(id));
}

const canSend = (id: PhotoBackend, s: BackendSettings) => {
    const state = backendState(id, s);
    return state.generates && !state.off && state.setUp;
};

/** The backends a suite can go to, which are the ones that send a picture back: those in the player's list, or with none set
 *  up there, any other that is. */
export function suiteBackends(s: BackendSettings): PhotoBackend[] {
    const listed = targetsOf(s).filter(id => canSend(id, s));
    return listed.length ? listed : (Object.keys(BACKENDS) as PhotoBackend[]).filter(id => canSend(id, s));
}

/** Backends outside the list that could take a photo of this level, to pick instead when none in the list can. */
export function otherBackends(level: ContentLevel, s: BackendSettings): PhotoBackend[] {
    const listed = targetsOf(s);
    return (Object.keys(BACKENDS) as PhotoBackend[]).filter(id => canSend(id, s) && !listed.includes(id) && level <= contentLimit(id));
}

/** Whether a photo waits for the player's say-so before it's sent there. A hand-off only readies a tab: nothing leaves. */
export function asksFirst(id: PhotoBackend, s: BackendSettings): boolean {
    return !!BACKENDS[id].generate && (!!s.confirm || !!BACKENDS[id].alwaysAsk);
}

export type CannotGo = "over-limit" | "not-set-up";

/** Why a photo of this level can't go to this backend now, if it can't. The main one is tried regardless, so its own error says
 *  what's missing. */
export function cannotGo(level: ContentLevel, id: PhotoBackend, main: PhotoBackend): CannotGo | null {
    if (level > contentLimit(id)) return "over-limit";
    if (id !== main && !BACKENDS[id].configured(backendConfig(id))) return "not-set-up";
    return null;
}

/** The reason in full, for the one who took the photo to read beside the backend. */
export function cannotGoText(reason: CannotGo, level: ContentLevel, id: PhotoBackend, why?: string): string {
    return reason === "over-limit"
        ? `This photo is "${CONTENT_LEVEL_NAMES[level]}"${why ? ` (${why})` : ""}, over its limit of "${CONTENT_LEVEL_NAMES[contentLimit(id)]}". `
            + "Raise \"Send up to\" on Photolab's Backend tab."
        : "It isn't set up on Photolab's Backend tab.";
}

/** The reason in a few words, to follow "Not sent to <backend>:". */
export const cannotGoShort = (reason: CannotGo): string => reason === "over-limit" ? "over its limit" : "it isn't set up";

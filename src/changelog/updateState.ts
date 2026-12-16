import { gt, lte, valid } from "semver";
import { settingsSave } from "utils";
import { Release, RELEASES } from "./releaseNotes";

/** What the player has been told about, kept with their settings so it follows them between devices. */
export interface GuideState {
    /** The newest version whose update notice was shown. */
    announced: string;
    /** The newest version whose notes were opened under What's New. */
    read: string;
    /** False until a new player has answered the offer of a tour. */
    tourOffered: boolean;
}

function state(): GuideState {
    return Player.LSCG.Guide ??= { announced: LSCG_VERSION, read: LSCG_VERSION, tourOffered: true };
}

let newInstall = false;
/** Whether this is the session LSCG was first set up in. */
export const isNewInstall = () => newInstall;

/** Sets up the record on a first run. Call before `Player.LSCG.Version` is moved on from `previousVersion`.
 *  A new install starts up to date; someone updating starts at the version they had. True if it needs saving. */
export function initGuideState(previousVersion: string | undefined): boolean {
    if (Player.LSCG.Guide) return false;
    newInstall = !previousVersion;
    const from = previousVersion && valid(previousVersion) ? previousVersion : LSCG_VERSION;
    Player.LSCG.Guide = { announced: from, read: from, tourOffered: !newInstall };
    return true;
}

/** Releases with something to announce that are newer than `since`, up to the version running. Newest first. */
export function releasesSince(since: string, releases: Release[] = RELEASES): Release[] {
    return releases.filter(r => r.items.length > 0 && lte(r.version, LSCG_VERSION) && (!valid(since) || gt(r.version, since)));
}

export const unannouncedReleases = () => releasesSince(state().announced);
export const unreadReleases = () => releasesSince(state().read);
export const readVersion = () => state().read;

/** Only ever raised, so going back to an older build (dev to stable, say) doesn't announce things again. */
function raise(key: "announced" | "read"): void {
    const s = state();
    if (valid(s[key]) && !gt(LSCG_VERSION, s[key])) return;
    s[key] = LSCG_VERSION;
    settingsSave(true);
}

export const markAnnounced = () => raise("announced");
export const markRead = () => raise("read");

export const shouldOfferTour = () => state().tourOffered === false;

export function markTourOffered(): void {
    state().tourOffered = true;
    settingsSave(true);
}

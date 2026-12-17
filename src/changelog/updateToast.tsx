import { h } from "tsx-dom";
import { rankNotes, Release } from "./releaseNotes";
import { isNewInstall, markAnnounced, unannouncedReleases } from "./updateState";
import { canLeaveForSettings, openLscgScreen, WHATS_NEW_SCREEN } from "./navigate";

/** How long after leaving the login screen the notice appears, so the notices that come with logging in are mostly gone. */
export const NOTICE_DELAY_MS = 5000;
const NOTICE_MS = 20000;
const MAX_TITLES = 3;

const SETTINGS_PATH = "Preferences > Extensions > LSCG Settings";

function show(releases: Release[]): void {
    // The most important first, whichever release it came in: a fix in the latest patch doesn't take a feature's place.
    const titles = rankNotes(releases).map(note => note.title);
    const more = titles.length - MAX_TITLES;
    const message = <span>
        {titles.slice(0, MAX_TITLES).map(title => <span style="display: block">{`• ${title}`}</span>)}
        {more > 0 ? <span style="display: block">{`and ${more} more`}</span> : null}
    </span> as HTMLElement;
    ToastManager.info(message, {
        title: `LSCG updated to ${LSCG_VERSION}`,
        duration: NOTICE_MS,
        category: "lscg-update",
        clampMessage: false,
        onShow: () => markAnnounced(),
        buttons: [{
            label: "What's new",
            onClick: (_ev, toast) => {
                toast._dismiss?.("click");
                if (canLeaveForSettings()) void openLscgScreen(WHATS_NEW_SCREEN);
                else ToastManager.info(`Find it later under ${SETTINGS_PATH} > ${WHATS_NEW_SCREEN}.`, { duration: 8000 });
            },
        }],
    });
}

/** Runs `run` once the player is past the login screen, `delay` later. */
export function afterLogin(run: () => void, delay = NOTICE_DELAY_MS): void {
    if (CurrentScreen && CurrentScreen !== "Login") setTimeout(run, delay);
    else setTimeout(() => afterLogin(run, delay), 500);
}

/** The one notice LSCG shows on loading: what is new after an update that has something to announce, else that it loaded.
 *  An update is only marked as announced once its notice is on screen. */
export function announceLoaded(extensionCount: number): void {
    if (typeof ToastManager === "undefined") return;
    const releases = unannouncedReleases();
    if (releases.length > 0)
        return afterLogin(() => show(releases));
    const loaded = `LSCG ${LSCG_VERSION} loaded` + (extensionCount > 0 ? ` with ${extensionCount} extension(s)` : "");
    if (isNewInstall())
        ToastManager.success(`${loaded}. New here? Take the tour in LSCG Settings.`, { duration: 10000 });
    else
        ToastManager.success(loaded);
}

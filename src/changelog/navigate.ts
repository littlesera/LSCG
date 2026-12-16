import { revealSetting } from "Dom/kit";
import { setSubscreen } from "Settings/setting_definitions";
import { GUI } from "Settings/settingUtils";

export const WHATS_NEW_SCREEN = "What's New";

/** Screens that can be left for the settings without losing anything the player is doing. */
const SAFE_SCREENS = new Set(["MainHall", "ChatSearch", "ChatRoom", "InformationSheet", "Preference"]);

export function canLeaveForSettings(): boolean {
    return SAFE_SCREENS.has(CurrentScreen) && !CurrentCharacter;
}

/** Why settings can't be changed right now, if they can't. */
export function settingsLockReason(): string | undefined {
    const menu = GUI.instance?.mainMenu;
    if (menu?.restrainedBlock) return "Settings are disabled while restrained.";
    if (menu?.immersiveBlock) return "Settings are disabled while incapacitated and immersive.";
    return undefined;
}

/** Opens LSCG's settings from anywhere in the game, on `screen`. BC brings the player back to where they were. */
export async function openLscgScreen(screen: string, reveal?: string): Promise<void> {
    // From the preference screens themselves, keep the way back they already had.
    const inPreferences = CurrentScreen === "Preference" || CurrentScreen === "InformationSheet";
    await PreferenceSubscreenExtensionsOpen("LSCG", (inPreferences && InformationSheetReturnScreen) || CommonGetScreen());
    goToScreen(screen, { reveal });
}

/** Switches from the LSCG screen that is open to another, highlighting `reveal` on it. With `returnTo`, backing out of
 *  it goes there instead of to the main menu. Settings screens stay shut while the settings are locked. */
export function goToScreen(screen: string, opts: { reveal?: string; returnTo?: string } = {}): boolean {
    const gui = GUI.instance;
    if (!gui || (screen !== WHATS_NEW_SCREEN && screen !== "MainMenu" && settingsLockReason())) return false;
    gui.returnTo = null;
    const current = gui.currentSubscreen;
    // Leaving through Exit saves the screen's inputs and removes them. The main menu's Exit leaves LSCG instead.
    if (current && current.name !== "MainMenu" && current.name !== screen) current.Exit();
    if (gui.currentSubscreen?.name !== screen) setSubscreen(screen);
    gui.returnTo = opts.returnTo ?? null;
    if (opts.reveal) {
        const root = document.querySelector<HTMLElement>(".lscg-screen");
        if (root) revealSetting(root, opts.reveal);
    }
    return true;
}

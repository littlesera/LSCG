// What Photolab keeps with the account, in a block of its own: the sharing settings that aren't secret, and the locked copy of
// everything that is (see secrets.ts). It's beside the mod's settings, as the outfit collection is, so those, saved whenever anything
// in them changes, don't carry it along each time, and it's only sent when it changes. The room never sees it, and neither do the
// mod's settings exports. This is also the one place that reads Photolab's own settings for it: whether the player keeps it all in
// this browser.
import type { PhotoArtSettingsModel } from "Settings/Models/photoArt";
import { SYNCED_SHARE_FIELDS, SyncedShare } from "./share";
import type { Vault } from "./vault";

let save: () => void = () => undefined;

/** What saves the mod's own settings: given by the module, as this file stays free of the rest of the mod. Only for the one flag
 *  there (keeping everything in this browser); the rest of what goes with the account has a block of its own. */
export function bindSettingsSave(saveSettings: () => void): void {
    save = saveSettings;
}

export const saveSettings = (): void => save();

export const isSynced = (field: string): field is keyof SyncedShare => (SYNCED_SHARE_FIELDS as readonly string[]).includes(field);

/** Photolab's settings, with the sharing setup an earlier version kept in them (see migrateShare). */
export type PhotoSettings = PhotoArtSettingsModel & { share?: SyncedShare };

export function photoSettings(): PhotoSettings | undefined {
    return Player.LSCG?.PhotoArtModule as PhotoSettings | undefined;
}

/** Whether the player has chosen to keep all of it in this browser, and none with the account. */
export function keepsLocal(): boolean {
    return !!photoSettings()?.keepLocal;
}

const ACCOUNT_KEY = "LSCG_Photolab";

export interface AccountStore {
    share?: SyncedShare;
    vault?: Vault;
    /** When the locked copy was made. Not secret, and shown so a new browser can say how old the copy it can unlock is. */
    savedAt?: number;
}

export function readAccount(): AccountStore {
    try {
        return JSON.parse(Player.ExtensionSettings?.[ACCOUNT_KEY] || "{}") ?? {};
    } catch {
        return {};
    }
}

export function writeAccount(store: AccountStore): void {
    Player.ExtensionSettings ??= {} as ExtensionSettings;
    Player.ExtensionSettings[ACCOUNT_KEY] = Object.keys(store).length ? JSON.stringify(store) : "";
    if (typeof ServerPlayerExtensionSettingsSync === "function") ServerPlayerExtensionSettingsSync(ACCOUNT_KEY);
}

/** Whether anything can be kept with the account now: the settings are there, and the player hasn't chosen to keep it all here. */
export function accountOn(): boolean {
    const settings = photoSettings();
    return !!settings && !settings.keepLocal;
}

export function updateAccount(change: (store: AccountStore) => void): void {
    const store = readAccount();
    change(store);
    writeAccount(store);
}

/** The part of the setup kept with the account, if there is one. */
export function accountShare(): SyncedShare | undefined {
    return accountOn() ? readAccount().share : undefined;
}

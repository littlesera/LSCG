// Photolab's backend and sharing settings: keys, endpoints and workflows, kept in this browser only: never in Player.LSCG, so not in the
// account's server data, exports or room messages. Keys and the addresses they're sent to stay together, so importing settings can't
// point a saved key somewhere else. Any other script on the page can still read localStorage.
// The exception is the part of the sharing setup that holds nothing secret (see SYNCED_SHARE_FIELDS), which goes with the account (see
// accountBlock.ts). A copy of everything here locked with a passphrase, if the player asks, is secrets.ts. Never in the room-wide
// public settings.
import type { PhotoBackend } from "Settings/Models/photoArt";
import { accountOn, accountShare, isSynced, photoSettings, saveSettings, updateAccount } from "./accountBlock";
import { BackendConfig, BACKENDS } from "./providers";
import { SHARE_DEFAULTS, ShareConfig, SYNCED_SHARE_FIELDS } from "./share";

export type Stored = Partial<Record<PhotoBackend, BackendConfig>>;

/** Whether the last thing Photolab tried to keep in this browser found no room, and nothing has been kept since. */
let noRoom = false;

export const storageFull = (): boolean => noRoom;

/** Keeps a value in this browser, and says whether it could. The browser's storage is one small space shared by every mod on the
 *  page, and when it's full, nothing of Photolab's may throw into the login or a click; the caller decides what a miss means. What
 *  was being kept is never logged: it may be a key. */
export function writeLocal(key: string, value: string): boolean {
    try {
        localStorage.setItem(key, value);
        noRoom = false;
        return true;
    } catch {
        console.warn(`LSCG: Photolab couldn't keep ${key.replace(/^LSCG_\d+_/, "")} in this browser; its storage is full.`);
        noRoom = true;
        return false;
    }
}

const storageKey = () => `LSCG_${Player.MemberNumber}_PhotoArt`;

function load(): Stored {
    try {
        return JSON.parse(localStorage.getItem(storageKey()) ?? "{}") ?? {};
    } catch {
        return {};
    }
}

/** The backend's saved values over its defaults. */
export function backendConfig(backend: PhotoBackend): BackendConfig {
    return { ...BACKENDS[backend].defaults, ...load()[backend] };
}

/** Whether it's switched off: its settings are kept, but nothing is sent to it. */
export const backendDisabled = (backend: PhotoBackend): boolean => !!backendConfig(backend).disabled;

/** An empty value goes back to the default. */
export function setBackendValue<K extends keyof BackendConfig>(backend: PhotoBackend, field: K, value: BackendConfig[K]): void {
    const stored = load();
    const config: BackendConfig = { ...stored[backend], [field]: value };
    if (value === "" || value === undefined) delete config[field];
    stored[backend] = config;
    saveStoredBackends(stored);
}


const shareKey = () => `LSCG_${Player.MemberNumber}_PhotoShare`;

function loadShare(): ShareConfig {
    try {
        return JSON.parse(localStorage.getItem(shareKey()) ?? "{}") ?? {};
    } catch {
        return {};
    }
}

/** Where photos are uploaded to share them: the defaults, then what's kept here (the keys, the endpoint, a custom host), then
 *  what goes with the account. */
export function shareConfig(): ShareConfig {
    return { ...SHARE_DEFAULTS, ...loadShare(), ...accountShare() };
}

/** An empty value goes back to the default. What's synced goes with the account; the rest, and the keys, stay in this browser. */
export function setShareValue<K extends keyof ShareConfig>(field: K, value: ShareConfig[K]): void {
    const unset = value === "" || value === undefined || value === SHARE_DEFAULTS[field];
    const synced = isSynced(field) && accountOn();
    if (synced) updateAccount(store => {
        const share: Record<string, unknown> = store.share ??= {};
        if (unset) delete share[field];
        else share[field] = value;
        if (!Object.keys(share).length) delete store.share;
    });
    const stored = loadShare();
    // A value an older version kept here must not shadow the one that's moved.
    if (unset || synced) delete stored[field];
    else stored[field] = value;
    saveStoredShare(stored);
}

/** Moves what an earlier version kept elsewhere, and which now goes with the account, into its block: the browser's own copy, and a
 *  copy in the mod's settings. Where the account already has a value, it stays. */
export function migrateShare(): void {
    if (!accountOn()) return;
    const stored = loadShare();
    const legacy = photoSettings()?.share;
    const fromBrowser = SYNCED_SHARE_FIELDS.filter(field => field in stored);
    if (!fromBrowser.length && !legacy) return;
    updateAccount(store => {
        const share: Record<string, unknown> = store.share ??= {};
        for (const [field, value] of Object.entries({ ...legacy, ...Object.fromEntries(fromBrowser.map(f => [f, stored[f]])) }))
            if (!(field in share) && isSynced(field)) share[field] = value;
    });
    if (fromBrowser.length) {
        for (const field of fromBrowser) delete stored[field];
        saveStoredShare(stored);
    }
    if (legacy) {
        delete photoSettings()!.share;
        saveSettings();
    }
}

// For secrets.ts, which locks what is stored here and puts it back: nothing else needs them.

/** Every backend's saved values, as stored. */
export const storedBackends = (): Stored => load();

/** The sharing settings kept in this browser, as stored. */
export const storedShare = (): ShareConfig => loadShare();

export function saveStoredBackends(stored: Stored): boolean {
    return writeLocal(storageKey(), JSON.stringify(stored));
}

export function saveStoredShare(stored: Partial<ShareConfig>): boolean {
    return writeLocal(shareKey(), JSON.stringify(stored));
}

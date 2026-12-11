// Keys, endpoints and workflows, kept in this browser only: never in Player.LSCG, so not in the account's server
// data, exports or room messages. Keys and the addresses they're sent to stay together, so importing settings can't
// point a saved key somewhere else. Any other script on the page can still read localStorage.
// The exceptions are the part of the sharing setup that holds nothing secret (see SYNCED_SHARE_FIELDS), and a copy of everything
// here locked with a passphrase if the player asks (see vault.ts). They go with the account, in a block of their own, so a new
// browser needs only the passphrase. Never in the room-wide public settings.
import type { PhotoBackend } from "Settings/Models/photoArt";
import { ContentLevel } from "./describe";
import { BackendConfig, BACKENDS } from "./providers";
import { SHARE_DEFAULTS, ShareConfig, SYNCED_SHARE_FIELDS, SyncedShare } from "./share";
import { PhotoError } from "./providers";
import { openVault, sealVault, Vault, VaultSecrets, VaultValues } from "./vault";

type Stored = Partial<Record<PhotoBackend, BackendConfig>>;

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

/** An empty value goes back to the default. */
export function setBackendValue<K extends keyof BackendConfig>(backend: PhotoBackend, field: K, value: BackendConfig[K]): void {
    const stored = load();
    const config: BackendConfig = { ...stored[backend], [field]: value };
    if (value === "" || value === undefined) delete config[field];
    stored[backend] = config;
    localStorage.setItem(storageKey(), JSON.stringify(stored));
}

const shareKey = () => `LSCG_${Player.MemberNumber}_PhotoShare`;

function loadShare(): ShareConfig {
    try {
        return JSON.parse(localStorage.getItem(shareKey()) ?? "{}") ?? {};
    } catch {
        return {};
    }
}

/** What saves the mod's own settings: given by the module, as this file stays free of the rest of the mod. Only for the one flag
 *  there (keeping everything here); the rest of what goes with the account has a block of its own. */
let saveSettings: () => void = () => undefined;
export function onSettingsChange(save: () => void): void {
    saveSettings = save;
}

const isSynced = (field: string): field is keyof SyncedShare => (SYNCED_SHARE_FIELDS as readonly string[]).includes(field);

function photoSettings(): { keepLocal?: boolean; share?: SyncedShare } | undefined {
    return (Player.LSCG as { PhotoArtModule?: { keepLocal?: boolean; share?: SyncedShare } } | undefined)?.PhotoArtModule;
}

/** Whether the player has chosen to keep all of it in this browser, and none with the account. */
export function keepsLocal(): boolean {
    return !!photoSettings()?.keepLocal;
}

/** What goes with the account for Photolab: the sharing settings that aren't secret, and the locked copy of everything that is.
 *  It's a block of its own beside the mod's settings (as the outfit collection is), so the mod's settings, saved whenever
 *  anything in them changes, don't carry it along each time, and it's only sent when it changes. The room never sees it, and
 *  neither do the mod's settings exports. */
const ACCOUNT_KEY = "LSCG_Photolab";

interface AccountStore {
    share?: SyncedShare;
    vault?: Vault;
}

function readAccount(): AccountStore {
    try {
        return JSON.parse(Player.ExtensionSettings?.[ACCOUNT_KEY] || "{}") ?? {};
    } catch {
        return {};
    }
}

function writeAccount(store: AccountStore): void {
    Player.ExtensionSettings ??= {} as ExtensionSettings;
    Player.ExtensionSettings[ACCOUNT_KEY] = Object.keys(store).length ? JSON.stringify(store) : "";
    if (typeof ServerPlayerExtensionSettingsSync === "function") ServerPlayerExtensionSettingsSync(ACCOUNT_KEY);
}

/** Whether anything can be kept with the account now: the settings are there, and the player hasn't chosen to keep it all here. */
function accountOn(): boolean {
    const settings = photoSettings();
    return !!settings && !settings.keepLocal;
}

function updateAccount(change: (store: AccountStore) => void): void {
    const store = readAccount();
    change(store);
    writeAccount(store);
}

/** The part of the setup kept with the account, if there is one. */
function accountShare(): SyncedShare | undefined {
    return accountOn() ? readAccount().share : undefined;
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
    localStorage.setItem(shareKey(), JSON.stringify(stored));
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
        localStorage.setItem(shareKey(), JSON.stringify(stored));
    }
    if (legacy) {
        delete photoSettings()!.share;
        saveSettings();
    }
}

/** Turns keeping everything in this browser on or off. On, what the account held (the bucket and the other synced settings, and the
 *  locked copy of the keys) comes into this browser and is taken off the account. Off, the synced settings go back to the account;
 *  the locked copy is made again with Save. */
export function setKeepLocal(on: boolean): void {
    const settings = photoSettings();
    if (!settings || !!settings.keepLocal === on) return;
    if (on) {
        // What's here already is what's in use, so it stays.
        localStorage.setItem(shareKey(), JSON.stringify({ ...readAccount().share, ...loadShare() }));
        writeAccount({});
        settings.keepLocal = true;
    } else {
        settings.keepLocal = false;
        migrateShare();
    }
    saveSettings();
}

/** What's locked with a passphrase and kept with the account, if anything is. */
export function accountVault(): Vault | undefined {
    return accountOn() ? readAccount().vault : undefined;
}

const plainValues = (source: object | undefined): VaultValues =>
    Object.fromEntries(Object.entries(source ?? {}).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))) as VaultValues;

/** Everything this browser keeps for Photolab, as it would be locked: each backend's settings (a style example picture is left out:
 *  it's too big to keep with the account), and the sharing settings that don't go with the account anyway. */
export function localSecrets(): VaultSecrets {
    const backends: Record<string, VaultValues> = {};
    for (const [id, cfg] of Object.entries(load())) {
        const { styleImage: _picture, ...rest } = cfg as BackendConfig;
        const values = plainValues(rest);
        if (Object.keys(values).length) backends[id] = values;
    }
    const share = plainValues(Object.fromEntries(Object.entries(loadShare()).filter(([k]) => !isSynced(k))));
    return { backends, share };
}

function hasLocalSecrets(): boolean {
    const { backends, share } = localSecrets();
    return Object.keys(backends ?? {}).length > 0 || Object.keys(share ?? {}).length > 0;
}

/** Something is saved with the account and this browser has nothing of its own: the case of a new browser or a private window. */
export function needsUnlock(): boolean {
    return !!accountVault() && !hasLocalSecrets();
}

/** The sharing keys are saved with the account, and this browser has none yet: a passphrase unlocks them. */
export function shareLocked(): boolean {
    const cfg = shareConfig();
    return cfg.host !== "custom" && !!accountVault()?.share && !(cfg.accessKey && cfg.secretKey);
}

/** A locked copy bigger than this isn't kept with the account. A saved block can hold 180 KB, as the outfit collection's limit
 *  has it; this leaves room for the rest of the block. */
export const MAX_VAULT_SIZE = 150_000;

/** Locks everything this browser keeps for Photolab with the passphrase, and keeps it with the account. It opens the result once
 *  before keeping it, so a failure to lock can't leave keys nobody can unlock. */
export async function saveSecrets(passphrase: string): Promise<void> {
    const secrets = localSecrets();
    if (!hasLocalSecrets()) throw new PhotoError("There are no keys or settings in this browser to save.");
    if (keepsLocal()) throw new PhotoError("Photolab is set to keep everything in this browser only. Turn that off to keep a locked copy with your account.");
    if (!accountOn()) throw new PhotoError("Your settings aren't loaded, so they can't be saved yet.");
    const vault = await sealVault(secrets, passphrase);
    if (vault.data.length > MAX_VAULT_SIZE)
        throw new PhotoError(`Your saved settings are too big to keep with your account (${Math.round(vault.data.length / 1000)} KB, up to ${MAX_VAULT_SIZE / 1000}). A long ComfyUI workflow is the usual cause.`);
    await openVault(vault, passphrase);
    updateAccount(store => { store.vault = { ...vault, share: !!(secrets.share?.accessKey && secrets.share?.secretKey) }; });
}

/** Opens what's kept with the account into this browser, over what's here. Throws if the passphrase is wrong. */
export async function unlockSecrets(passphrase: string): Promise<void> {
    const vault = accountVault();
    if (!vault) throw new PhotoError("Nothing is saved with your account.");
    const { backends, share } = await openVault(vault, passphrase);
    const stored = load();
    for (const [id, cfg] of Object.entries(backends ?? {}))
        if (id in BACKENDS) stored[id as PhotoBackend] = { ...stored[id as PhotoBackend], ...plainValues(cfg) } as BackendConfig;
    localStorage.setItem(storageKey(), JSON.stringify(stored));
    const kept = Object.fromEntries(Object.entries(plainValues(share)).filter(([k]) => !isSynced(k)));
    localStorage.setItem(shareKey(), JSON.stringify({ ...loadShare(), ...kept }));
}

/** Takes the locked copy off the account. What's in this browser stays. */
export function forgetSecrets(): void {
    if (!accountVault()) return;
    updateAccount(store => { delete store.vault; });
}

export function contentLimit(backend: PhotoBackend): ContentLevel {
    const info = BACKENDS[backend];
    return Math.min(info.maxLimit, backendConfig(backend).limit ?? info.defaultLimit);
}

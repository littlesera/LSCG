// The locked copy of everything Photolab keeps in this browser (see vault.ts), kept with the account so a new browser needs only the
// passphrase: what's locked and what's changed since, saving, opening and forgetting it, and whether to ask for the passphrase on logging in.
import type { PhotoBackend } from "Settings/Models/photoArt";
import { accountOn, photoSettings, readAccount, saveSettings, updateAccount, writeAccount, isSynced, keepsLocal } from "./accountBlock";
import { migrateShare, saveStoredBackends, saveStoredShare, shareConfig, storedBackends, storedShare, writeLocal } from "./localConfig";
import { BackendConfig, BACKENDS, PhotoError } from "./providers";
import { openVault, sealVault, Vault, VaultSecrets, VaultValues } from "./vault";

/** Turns keeping everything in this browser on or off. On, what the account held (the bucket and the other synced settings, and the
 *  locked copy of the keys) comes into this browser and is taken off the account. Off, the synced settings go back to the account;
 *  the locked copy is made again with Save. */
export function setKeepLocal(on: boolean): void {
    const settings = photoSettings();
    if (!settings || !!settings.keepLocal === on) return;
    if (on) {
        // What's here already is what's in use, so it stays. Nothing comes off the account until it's safely here.
        if (!saveStoredShare({ ...readAccount().share, ...storedShare() })) return;
        writeAccount({});
        setSavedMark(undefined);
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
    for (const [id, cfg] of Object.entries(storedBackends())) {
        const { styleImage: _picture, ...rest } = cfg as BackendConfig;
        const values = plainValues(rest);
        if (Object.keys(values).length) backends[id] = values;
    }
    const share = plainValues(Object.fromEntries(Object.entries(storedShare()).filter(([k]) => !isSynced(k))));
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

const noAskKey = () => `LSCG_${Player.MemberNumber}_PhotoNoAsk`;

/** Whether to ask for the passphrase on logging in: there's something to unlock, and they haven't said not to ask here. */
export const asksToUnlock = (): boolean => needsUnlock() && !localStorage.getItem(noAskKey());

/** If there's no room to remember it, it's asked again next time. */
export function stopAskingToUnlock(): void {
    writeLocal(noAskKey(), "1");
}

/** The sharing keys are saved with the account, and this browser has none yet: a passphrase unlocks them. */
export function shareLocked(): boolean {
    const cfg = shareConfig();
    return cfg.host !== "custom" && !!accountVault()?.share && !(cfg.accessKey && cfg.secretKey);
}

/** A short fingerprint of some values, to tell whether they've changed: not for secrecy (it stays in this browser, beside the values),
 *  and it can't be taken back to them. Keys are sorted, so the order values were set in doesn't matter. (cyrb53) */
function fingerprint(values: VaultValues): number {
    const text = JSON.stringify(Object.keys(values).sort().map(k => [k, values[k]]));
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return 4294967296 * (2097151 & b) + (a >>> 0);
}

/** One fingerprint for each part of the setup: "backend:<id>" for each backend, and "share". */
function fingerprints(secrets: VaultSecrets): { [part: string]: number } {
    const signs: { [part: string]: number } = {};
    for (const [id, values] of Object.entries(secrets.backends ?? {})) if (Object.keys(values).length) signs[`backend:${id}`] = fingerprint(values);
    if (Object.keys(secrets.share ?? {}).length) signs.share = fingerprint(secrets.share!);
    return signs;
}

const markKey = () => `LSCG_${Player.MemberNumber}_PhotoSaved`;

/** What the locked copy held when this browser last saved it or opened it, part by part: what to compare with, to say what has
 *  changed since. It can't be read from the copy itself without the passphrase. */
function savedMark(): { [part: string]: number } {
    try {
        return (JSON.parse(localStorage.getItem(markKey()) ?? "{}") ?? {}) as { [part: string]: number };
    } catch {
        return {};
    }
}

function setSavedMark(secrets: VaultSecrets | undefined): void {
    if (secrets) writeLocal(markKey(), JSON.stringify(fingerprints(secrets)));
    else localStorage.removeItem(markKey());
}

/** Where one part of the setup stands: kept here by choice, not in the locked copy, the same as it, changed since, or only in the
 *  copy (taken away here since). */
export type KeyItemState = "here" | "unsaved" | "saved" | "changed" | "missing";

export interface KeyItem {
    name: string;
    state: KeyItemState;
}

/** Where all of it stands. "locked": the account has a locked copy, and this browser has none of its own yet. */
export type KeyState = "empty" | "local" | "unsaved" | "locked" | "saved" | "changed";

export interface KeyStatus {
    state: KeyState;
    items: KeyItem[];
    /** When the locked copy was made, if it's known. */
    savedAt?: number;
}

const partName = (part: string) => part === "share" ? "Sharing" : BACKENDS[part.slice("backend:".length) as PhotoBackend]?.label ?? part.slice("backend:".length);

/** What this browser keeps, and how it compares with the locked copy kept with the account. */
export function keyStatus(): KeyStatus {
    const now = fingerprints(localSecrets());
    const vault = accountVault();
    const here = Object.keys(now);
    const name = (part: string) => ({ name: partName(part) });
    if (keepsLocal()) return { state: here.length ? "local" : "empty", items: here.map(part => ({ ...name(part), state: "here" as const })) };
    if (!vault) return { state: here.length ? "unsaved" : "empty", items: here.map(part => ({ ...name(part), state: "unsaved" as const })) };
    const savedAt = readAccount().savedAt;
    if (!here.length) return { state: "locked", items: [], savedAt };
    const mark = savedMark();
    const items: KeyItem[] = here.map(part => ({ ...name(part), state: !(part in mark) ? "unsaved" : mark[part] === now[part] ? "saved" : "changed" }));
    for (const part of Object.keys(mark)) if (!(part in now)) items.push({ ...name(part), state: "missing" });
    return { state: items.every(item => item.state === "saved") ? "saved" : "changed", items, savedAt };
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
    updateAccount(store => {
        store.vault = { ...vault, share: !!(secrets.share?.accessKey && secrets.share?.secretKey) };
        store.savedAt = Date.now();
    });
    setSavedMark(secrets);
}

/** Opens what's kept with the account into this browser, over what's here. Throws if the passphrase is wrong. */
export async function unlockSecrets(passphrase: string): Promise<void> {
    const vault = accountVault();
    if (!vault) throw new PhotoError("Nothing is saved with your account.");
    const { backends, share } = await openVault(vault, passphrase);
    // What the copy holds, as this browser would list it, to compare against from now on.
    const held: Record<string, VaultValues> = {};
    for (const [id, cfg] of Object.entries(backends ?? {})) if (id in BACKENDS) held[id] = plainValues(cfg);
    const stored = storedBackends();
    for (const [id, cfg] of Object.entries(backends ?? {}))
        if (id in BACKENDS) stored[id as PhotoBackend] = { ...stored[id as PhotoBackend], ...plainValues(cfg) } as BackendConfig;
    const kept = Object.fromEntries(Object.entries(plainValues(share)).filter(([k]) => !isSynced(k)));
    if (!saveStoredBackends(stored) || !saveStoredShare({ ...storedShare(), ...kept }))
        throw new PhotoError("Your keys were unlocked, but this browser has no room to keep them: its storage is full. Free some space (other mods' data, or sites you don't use) and unlock again.");
    setSavedMark({ backends: held, share: Object.fromEntries(Object.entries(plainValues(share)).filter(([k]) => !isSynced(k))) });
}

/** Takes the locked copy off the account. What's in this browser stays. */
export function forgetSecrets(): void {
    if (!accountVault()) return;
    updateAccount(store => { delete store.vault; delete store.savedAt; });
    setSavedMark(undefined);
}

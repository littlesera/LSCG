// Everything Photolab keeps in this browser (API keys, endpoints, workflows, the sharing keys), locked with one passphrase so a copy
// can go with the account without the server, an export file or anyone reading either being able to use it. The lock is
// authenticated, so a key and the address it's sent to can't be changed separately: the whole lot opens, or none of it. The passphrase is never kept anywhere: it's stretched into an AES key, and only the
// ciphertext, with the salt and settings needed to try a passphrase again, is stored. How strong it is, is how strong the
// passphrase is: anyone with a copy can try guesses against it offline, which the slow key stretching only makes costlier.
import { PhotoError } from "./providers";

/** What's locked: each backend's saved settings by name, and the sharing settings that stay in the browser. Values are plain
 *  strings, numbers and booleans. */
export type VaultValues = Record<string, string | number | boolean>;

export interface VaultSecrets {
    backends?: Record<string, VaultValues>;
    share?: VaultValues;
}

export interface Vault {
    /** The layout, so a later version can read this one. */
    v: 1;
    /** PBKDF2 with SHA-256, this many rounds. */
    iter: number;
    salt: string;
    iv: string;
    data: string;
    /** Whether it holds sharing keys. Said outright, so the unlock prompt shows only where it would help; it's not checked. */
    share?: boolean;
}

/** Rounds of key stretching: about a third of a second on a current computer. A vault records its own, so this can go up. */
export const VAULT_ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 10;

const encoder = new TextEncoder();

/** In pieces: spreading a long array into one call overflows the stack. */
function toBase64(bytes: Uint8Array): string {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function keyFrom(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
    const base = await crypto.subtle.importKey("raw", encoder.encode(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base,
        { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function sealVault(secrets: VaultSecrets, passphrase: string, iterations = VAULT_ITERATIONS): Promise<Vault> {
    if (passphrase.length < MIN_PASSPHRASE) throw new PhotoError(`Use a passphrase of at least ${MIN_PASSPHRASE} characters: a few words is best.`);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await keyFrom(passphrase, salt, iterations);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(secrets)));
    return { v: 1, iter: iterations, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** What a vault holds, or an error that says the passphrase is wrong (or the vault damaged: the two can't be told apart). */
export async function openVault(vault: Vault, passphrase: string): Promise<VaultSecrets> {
    if (vault?.v !== 1 || !vault.salt || !vault.iv || !vault.data || !(vault.iter > 0))
        throw new PhotoError("The saved keys are in a form this version can't read.");
    try {
        const key = await keyFrom(passphrase, fromBase64(vault.salt), vault.iter);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(vault.iv) as BufferSource }, key, fromBase64(vault.data) as BufferSource);
        const secrets = JSON.parse(new TextDecoder().decode(plain)) as VaultSecrets;
        if (typeof secrets !== "object" || !secrets) throw new Error("shape");
        return secrets;
    } catch {
        throw new PhotoError("That passphrase doesn't open the saved keys.");
    }
}

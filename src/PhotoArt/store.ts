// Where photos are kept between sessions: IndexedDB, in this browser only. A picture is far too big for localStorage,
// whose 5 MB would hold two or three. Nothing here is sent anywhere, and each account has a store of its own.

import type { ContentLevel, PromptValues } from "./describe";
import type { Duo } from "./duo";
import type { PhotoZone } from "./framing";
import type { ShareCheck, ShareLabels } from "./share";

/** What a photo was taken as, kept with it so more can be made from it after a reload, when the character it was built from
 *  may be gone: the prompt and what decides where it may go. Plain data only (it's stored with the photo). */
export interface SavedJob {
    memberNumber: number;
    level: ContentLevel;
    why?: string;
    barred?: string;
    values: PromptValues;
    zone?: PhotoZone;
    duo?: Duo;
}

export interface SavedPhoto {
    id: number;
    title: string;
    photo: Blob;
    /** What was sent to make it, or to process it, if anything. */
    sent?: string;
    /** The backend that made it, if it's a picture made from a photo. */
    from?: string;
    /** The reference picture the backend was shown, if it was sent one made for it (cropped and padded). */
    reference?: Blob;
    /** Where its backend was in the player's order when it was made: pictures sit in the strip in that order. */
    rank?: number;
    /** Its number among the pictures made from the photo, which stays with it (it's part of the file's name on upload). */
    n?: number;
    /** The photo this is a picture made from, if it is one: they share a slot. */
    of?: number;
    savedAt: number;
    /** Where it's been uploaded to, if it has. */
    link?: string;
    /** What it shows, to decide whether it may be uploaded: kept on the photo itself, not its pictures. */
    check?: ShareCheck;
    labels?: ShareLabels;
    /** What it was taken as, to make more from it: kept on the photo itself, not its pictures. */
    job?: SavedJob;
    /** For a photo suite, what it was taken as for each part. */
    suiteJobs?: Partial<Record<PhotoZone, SavedJob>>;
    /** What a picture is of, where that differs from its photo: a suite's are each of a part. */
    type?: string;
}

export interface PhotoStore {
    load(): Promise<SavedPhoto[]>;
    put(photo: SavedPhoto): Promise<void>;
    remove(id: number): Promise<void>;
    clear(): Promise<void>;
}

const TABLE = "photos";

/** A store in this browser's IndexedDB, or none where there isn't one. */
export function indexedDbStore(name: string): PhotoStore | null {
    if (typeof indexedDB === "undefined") return null;
    let opened: Promise<IDBDatabase> | undefined;
    const database = () => opened ??= new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(TABLE, { keyPath: "id" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => { opened = undefined; reject(request.error); };
    });
    const run = async <T>(mode: IDBTransactionMode, use: (table: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
        const db = await database();
        return new Promise<T>((resolve, reject) => {
            const request = use(db.transaction(TABLE, mode).objectStore(TABLE));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    };
    return {
        load: async () => ((await run("readonly", table => table.getAll())) as SavedPhoto[]).sort((a, b) => a.savedAt - b.savedAt || a.id - b.id),
        put: async photo => { await run("readwrite", table => table.put(photo)); },
        remove: async id => { await run("readwrite", table => table.delete(id)); },
        clear: async () => { await run("readwrite", table => table.clear()); },
    };
}

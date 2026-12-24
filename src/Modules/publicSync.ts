// How a player's public settings travel to the room.
//
// The settings are big and rarely change, and most of the time the room already has them (a player who leaves and comes back, a player
// who changes one thing). So a player entering a room only says who they are and a hash of their settings ("hello"), and whoever
// already holds that exact copy needs nothing more; whoever does not asks for it ("want") and is sent it compressed ("psync"). A later
// change is sent as only the parts that changed, with the hash of the whole they add up to, so a receiver that missed something notices.
//
// Clients from before this had no such messages and sent the whole settings object in every packet. They are still read, and
// answered in their own form (see CoreModule): they ignore message types they do not know, which is what keeps these from
// being misread by them.

/** Marks a packet from a client that speaks this: the one before it sent none. */
export const WIRE_PROTO = 2;

/** What a compressed packet may weigh coming in, in characters. A whole copy of someone's public settings is a few KB. */
export const PACKED_MAX = 12_000;
/** The same, unpacked. */
export const JSON_MAX = 200_000;
/** The most parts the settings have. */
export const PARTS_MAX = 64;

/** The settings as text, one entry per part (module), so that what changed and what two copies add up to can be told by comparing text. */
export type Parts = Record<string, string>;

export function partsOf(settings: object): Parts {
    return Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, JSON.stringify(value ?? null)]));
}

/** A short hash of a set of parts: the same for the same settings whichever order they were built in. Not secret and not for security:
 *  it tells two copies apart, and a player can only ever pick which of their own earlier copies it names. */
export function hashOf(parts: Parts): string {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    const feed = (text: string) => {
        for (let i = 0; i < text.length; i++) {
            const ch = text.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
    };
    for (const key of Object.keys(parts).sort()) {
        feed(key);
        feed("\u0000");
        feed(parts[key]);
        feed("\u0001");
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The parts, or only the named ones, compressed for a packet: or nothing if that is more than a packet should carry. */
export function pack(parts: Parts, keys: string[] = Object.keys(parts)): string | undefined {
    const json = `{${keys.map(key => `${JSON.stringify(key)}:${parts[key]}`).join(",")}}`;
    const packed = LZString.compressToBase64(json);
    return packed.length <= PACKED_MAX ? packed : undefined;
}

const UNSAFE_KEYS = ["__proto__", "constructor", "prototype"];

/** The settings out of a packet that came from another player: nothing unless it is within the limits and shaped like settings. */
export function unpack(packed: unknown): Record<string, unknown> | undefined {
    if (typeof packed !== "string" || !packed || packed.length > PACKED_MAX) return undefined;
    let settings: unknown;
    try {
        const json = LZString.decompressFromBase64(packed);
        if (!json || json.length > JSON_MAX) return undefined;
        settings = JSON.parse(json);
    } catch {
        return undefined;
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return undefined;
    const keys = Object.keys(settings);
    if (keys.length > PARTS_MAX || keys.some(key => key.length > 64 || UNSAFE_KEYS.includes(key))) return undefined;
    return settings as Record<string, unknown>;
}

/** A player's settings as we last had them from them. */
export interface PeerCopy {
    hash: string;
    parts: Parts;
    /** When each part came, as the drug and breath bars count their time from it. */
    at: Record<string, number>;
}

const PEERS_KEPT = 256;
/** How soon we may ask the same player again, and how soon we answer the same player again. */
export const ASK_AGAIN_MS = 10_000;
export const ANSWER_AGAIN_MS = 3_000;

/** What one client knows of the room's settings traffic. The copies of other players last for the session, and are what makes a player coming
 *  back cost a hash; the rest is about the room we are in and is forgotten on leaving it. */
export class PublicSyncSession {
    private peers = new Map<number, PeerCopy>();
    /** What the room last had of our own settings, part by part: none until it has been told them all. */
    roomHas: Parts | null = null;
    /** Players here who speak the form from before this one. */
    legacy = new Set<number>();
    askedAt = new Map<number, number>();
    answeredAt = new Map<number, number>();
    /** Players whose messages we dropped, and so hold changes of that we never saw (for the old form, which has no hash to tell). */
    missedFrom = new Set<number>();
    askedForAll = new Set<number>();

    copyOf(member: number): PeerCopy | undefined {
        const copy = this.peers.get(member);
        if (copy) { // most recently used last
            this.peers.delete(member);
            this.peers.set(member, copy);
        }
        return copy;
    }

    keep(member: number, copy: PeerCopy) {
        this.peers.delete(member);
        this.peers.set(member, copy);
        if (this.peers.size > PEERS_KEPT) this.peers.delete(this.peers.keys().next().value as number);
    }

    drop(member: number) {
        this.peers.delete(member);
    }

    forgetRoom() {
        this.roomHas = null;
        this.legacy.clear();
        this.askedAt.clear();
        this.answeredAt.clear();
        this.missedFrom.clear();
        this.askedForAll.clear();
    }
}

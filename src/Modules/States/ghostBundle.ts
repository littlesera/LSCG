// The outfit of an astral projection's ghost, as it travels to the room: only what is needed to draw it, compressed. The ghost is a whole
// appearance, by far the largest thing a state carries, and the other clients only ever draw it.

/** What a ghost's packed outfit may weigh coming in, in characters. A real one is a few KB: this stops someone else's client from handing
 *  ours something that unpacks into megabytes. */
export const GHOST_MAX_PACKED = 12_000;
/** The same, unpacked. */
export const GHOST_MAX_JSON = 120_000;
export const GHOST_MAX_ITEMS = 250;

/** Item fields that decide nothing about how an item is drawn. */
const ITEM_UNDRAWN = ["Craft", "Difficulty"];
/** Lock and timer details inside an item's properties: not drawn, and not for the room to see (a lock's password most of all). */
const PROPERTY_UNDRAWN = [
    "Password", "CombinationNumber", "Hint", "LockMemberNumber", "MemberNumberList", "MemberNumberListKeys",
    "RemoveTimer", "ShowTimer", "EnableRandomInput", "LockPickSeed", "RemoveItem",
];

/** The outfit without what only the wearer's own client uses. */
export function slimBundle(bundle: AppearanceBundle): AppearanceBundle {
    return bundle.map(item => {
        const slim: Record<string, unknown> = { ...item };
        for (const key of ITEM_UNDRAWN) delete slim[key];
        const property = slim.Property as Record<string, unknown> | undefined;
        if (property && typeof property === "object") {
            const kept = { ...property };
            for (const key of PROPERTY_UNDRAWN) delete kept[key];
            if (Object.keys(kept).length) slim.Property = kept;
            else delete slim.Property;
        }
        return slim as unknown as AppearanceBundle[number];
    });
}

/** The outfit as it goes in the packet, or nothing if it is more than a packet should carry. */
export function packGhostBundle(bundle: AppearanceBundle): string | undefined {
    const packed = LZString.compressToBase64(JSON.stringify(slimBundle(bundle)));
    return packed.length <= GHOST_MAX_PACKED ? packed : undefined;
}

const unpacked = new Map<string, AppearanceBundle>();
const UNPACKED_KEPT = 32;

/** The outfit out of a packet that came from another player: nothing unless it is within the limits and shaped like an outfit. */
export function unpackGhostBundle(packed: unknown): AppearanceBundle | undefined {
    if (typeof packed !== "string" || !packed || packed.length > GHOST_MAX_PACKED) return undefined;
    const cached = unpacked.get(packed);
    if (cached) return cached;
    let bundle: unknown;
    try {
        const json = LZString.decompressFromBase64(packed);
        if (!json || json.length > GHOST_MAX_JSON) return undefined;
        bundle = JSON.parse(json);
    } catch {
        return undefined;
    }
    if (!Array.isArray(bundle) || bundle.length > GHOST_MAX_ITEMS) return undefined;
    if (!(bundle as Record<string, unknown>[]).every(item => !!item && typeof item === "object" && typeof item.Group === "string" && typeof item.Name === "string")) return undefined;
    if (unpacked.size >= UNPACKED_KEPT) unpacked.delete(unpacked.keys().next().value as string);
    unpacked.set(packed, bundle as AppearanceBundle);
    return bundle as AppearanceBundle;
}

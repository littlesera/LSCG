// Face and ear piercings. BC keeps most of them as options inside another item (the Piercing Set, the lips, the eyebrows),
// so the item's name says nothing of what's pierced: it's read from the options chosen.

/** Where a piercing is, for what a close shot has in frame. "upper" is the bridge of the nose and under the eyes. */
export type PiercingSpot = "ear" | "brow" | "upper" | "cheek" | "nose" | "lip" | "tongue";
export interface Piercing { spot: PiercingSpot; said: string; tags: string[] }

const piercing = (spot: PiercingSpot, said: string, ...tags: string[]): Piercing => ({ spot, said, tags });

// Each list is a module's options in BC's order, from its first real one (option 0 is none).
const EARS = ["a stud", "a ring", "a hoop", "an industrial bar", "a large stud", "two studs", "three studs", "two rings",
    "three rings", "a cartilage piercing", "an industrial bar and other piercings"];
const earTag = (said: string) => /hoop/.test(said) ? "hoop earrings" : /stud/.test(said) ? "stud earrings" : "earrings";

const NOSE_STUD = piercing("nose", "a nose stud", "nose piercing");
const NOSE_RING = piercing("nose", "a nose ring", "nose ring");
const NOSE = [piercing("nose", "a septum ring", "nose ring", "septum piercing"), NOSE_STUD, NOSE_STUD, NOSE_RING, NOSE_RING];

const DERMAL = piercing("upper", "a dermal stud on one side of the face", "facial piercing");
const DERMALS = piercing("upper", "a dermal stud on each side of the face", "facial piercing");
const BRIDGE = piercing("upper", "a bridge piercing between the eyes", "bridge piercing");
const CHEEKS = piercing("cheek", "a stud in each cheek", "cheek piercing");
const ABOVE_LIP = piercing("lip", "a stud above the lip", "facial piercing");
const FACE = [[DERMALS], [DERMAL], [DERMAL], [BRIDGE], [ABOVE_LIP], [ABOVE_LIP], [CHEEKS], [CHEEKS, BRIDGE], [BRIDGE, DERMALS],
    [DERMALS, CHEEKS], [CHEEKS, BRIDGE, DERMALS]];

const SIDE_RING = piercing("lip", "a lip ring at one side", "lip piercing");
const LIPS = [piercing("lip", "a lip ring in the middle", "lip piercing"), SIDE_RING, SIDE_RING,
    piercing("lip", "a lip ring on each side", "lip piercing"), piercing("lip", "three lip rings", "lip piercing"),
    piercing("lip", "a labret stud", "labret piercing"), piercing("lip", "a labret stud and a lip ring on each side", "labret piercing", "lip piercing")];
// No tag for the tongue: a tag model would stick the tongue out to show it.
const TONGUE = [piercing("tongue", "a tongue stud"), piercing("tongue", "two tongue studs")];
/** The mouths the game draws a tongue stud in, where it shows clearly. Named with any other, a model pushes the tongue out
 *  to show it. Lip rings are drawn with every mouth but ahegao. */
const TONGUE_SHOWS = ["HalfOpen", "Open", "Moan", "Ahegao", "Laughing"];

const BROW = ["a bar", "two bars", "a ring", "two rings"];

/** The same thing on both sides is said once. No left or right: the game and the person don't agree which is which, and
 *  the reference shows it. */
function pair(spot: PiercingSpot, options: string[], first: number, second: number, what: [one: string, each: string, other: string], tags: (said: string) => string[]): Piercing[] {
    const [a, b] = [options[first - 1], options[second - 1]];
    const [one, each, other] = what;
    if (a && a === b) return [piercing(spot, `${a} ${each}`, ...tags(a))];
    return [a, b].filter(said => !!said).map((said, at) => piercing(spot, `${said} ${at ? other : one}`, ...tags(said)));
}

export const isPiercingSet = (item: Item): boolean => item.Asset.Name === "JewelrySet";

/** The piercings chosen on an item; `slot` is the slot it's worn in. */
export function piercingsOf(item: Item, slot: string): Piercing[] {
    const chosen = (item.Property?.TypeRecord ?? {}) as Record<string, number>;
    const at = (key: string) => chosen[key] ?? 0;
    if (isPiercingSet(item)) return [
        ...pair("ear", EARS, at("e"), at("a"), ["in one ear", "in each ear", "in the other ear"], said => [earTag(said), "ear piercing"]),
        ...[NOSE[at("n") - 1]].filter(found => !!found),
        ...FACE[at("f") - 1] ?? [],
    ];
    if (slot === "Mouth") {
        const mouth: string = item.Property?.Expression ?? "";
        return [mouth === "Ahegao" ? undefined : LIPS[at("l") - 1], TONGUE_SHOWS.includes(mouth) ? TONGUE[at("t") - 1] : undefined]
            .filter((found): found is Piercing => !!found);
    }
    if (item.Asset.Name === "Eyebrows2")
        return pair("brow", BROW, at("p"), at("r"), ["through one eyebrow", "through each eyebrow", "through the other eyebrow"], () => ["eyebrow piercing"]);
    return [];
}

/** Jewellery for the face or ears that's an item of its own, add-ons' especially. The Chinese is for earrings, nose rings and
 *  studs, lip rings and studs and tongue studs. */
const JEWELRY = /pierc|septum|labret|\bear ?ring|\b(nose|lip|tongue) ?(ring|stud|chain)|耳环|耳钉|耳坠|鼻环|鼻钉|唇环|唇钉|舌钉/i;
const NOT_ON_THE_FACE = /gag|nipple|clit|vulva|navel|belly|乳|阴|脐/i;

export const isFaceJewelry = (item: Item, slot: string): boolean => {
    const name = `${slot} ${item.Asset.Name} ${item.Asset.Description ?? ""}`;
    return !NOT_ON_THE_FACE.test(name) && (JEWELRY.test(name) || piercingsOf(item, slot).length > 0);
};

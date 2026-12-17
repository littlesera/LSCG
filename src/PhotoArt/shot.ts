// What each kind of shot needs said, in one place. A whole-body photo needs a pose, a demeanour and the full set of
// guards; a close one of a hand needs none of that and is only confused by it. The prompt builders (the default template,
// the hand-off and the selfie with someone) arrange what this gives them, rather than each deciding it for themselves.

import { ANATOMY_GUARD } from "./anatomy";
import { PhotoZone } from "./framing";
import { ONE_CHARACTER, PERSPECTIVE_GUARD, PERSPECTIVE_GUARD_CLOSE, QUALITY_GUARD } from "./quality";

/** Said for every shot, whole or close: how the body sits is what makes a picture look like a moment rather than a pose. */
const CANDID = "Keep it natural and candid, as if caught in a moment rather than posed: the body's weight makes sense for the position "
    + "(weight settling on one leg or both, a hip shifting to match, a shoulder dropping, the spine relaxed, balanced over what "
    + "supports it), and nothing is held stiffly or balanced impossibly.";

/** Without this, models copy the game render's stance and draw a posed figurine. */
export const NATURAL_POSE = "The reference is a flat game render: its stiff, front-on stance is a placeholder, not the pose to draw. "
    + "Give the character a natural, lived-in pose that suits their build, outfit and demeanour: balanced and grounded, doing "
    + "something with intent, with life in the face and gaze. Not a mannequin or figurine, and not a coy fashion-model pose. "
    + "Where the outfit or position holds part of the body in place (such as kneeling, or arms behind the back), keep that, "
    + "drawn as a living person holding it. "
    + "The reference's arm and hand positions, such as hands held at the waist, are placeholders too: do not copy them, and take "
    + "any pose named below instead. Do not default to a hand resting on the chest. " + CANDID;

/** Where on the body something is worn. A close shot shows only some of these, and says only what is worn there. "jaw" is the
 *  lower face, which a picture of the neck still shows; "shoulders", what a portrait shows below the head. */
export type Region = "head" | "jaw" | "neck" | "shoulders" | "chest" | "arms" | "hands" | "waist" | "back" | "hips" | "thighs" | "shins" | "feet";

const HAIR: Region[] = ["head", "jaw"];
const TOP: Region[] = ["shoulders", "chest", "arms", "waist", "back"];
/** BC's own slots, by where they're worn. A slot not here (one the game or a mod adds later) is placed by its name, and if
 *  that says nothing, it's left to the whole-body photo: listed as worn on a hand, it's drawn there. */
const SLOT_REGIONS: Record<string, Region[] | ((name: string) => Region[])> = {
    HairFront: HAIR, HairBack: HAIR, FacialHair: HAIR, Mouth: HAIR, ItemMouth: HAIR, ItemMouth2: HAIR, ItemMouth3: HAIR, ItemEars: HAIR,
    Eyes: ["head"], Eyes2: ["head"], Eyebrows: ["head"], EyeShadow: ["head"], Head: ["head"], Hat: ["head"], Glasses: ["head"], Mask: ["head"],
    FaceMarkings: ["head"], HairAccessory1: ["head"], HairAccessory2: ["head"], HairAccessory3: ["head"], ItemHead: ["head"], ItemHood: ["head"], ItemNose: ["head"],
    // Mostly earrings and face piercings, and one anklet.
    Jewelry: name => /anklet/i.test(name) ? ["feet"] : HAIR,
    Necklace: ["neck", "chest"], ItemNeck: ["neck"], ItemNeckAccessories: ["neck"], ItemNeckRestraints: ["neck"],
    Cloth: TOP, ClothOuter: TOP, Decals: ["chest"], Suit: [...TOP, "hips"],
    // Scarves, collars, cuffs, capes, hoods and aprons.
    ClothAccessory: name => /piercing|jewelryset/i.test(name) ? HAIR : /tiara|circlet|diadem|forehead|crown|headband|veil/i.test(name) ? ["head"] : /cuff/i.test(name) ? ["arms", "hands"] : /cape|cloak|bolero|shoulder/i.test(name) ? ["shoulders", "back", "arms"]
        : /hood/i.test(name) ? ["head", "back"] : /apron|ruffle|layer/i.test(name) ? ["waist", "hips"] : ["neck", "shoulders", "chest"],
    Bra: ["shoulders", "chest"], ItemBreast: ["chest"], ItemNipples: ["chest"], ItemNipplesPiercings: ["chest"],
    Corset: ["chest", "waist", "back"], ItemTorso: ["chest", "waist", "back"], ItemTorso2: ["chest", "waist", "back"],
    ItemArms: ["arms", "hands", "back"], Gloves: ["arms", "hands"], Bracelet: ["hands"], HandAccessoryLeft: ["hands"], HandAccessoryRight: ["hands"], ItemHands: ["hands"],
    ClothLower: ["waist", "hips", "thighs"], Panties: ["hips"], ItemPelvis: ["waist", "hips"], ItemVulva: ["hips"], ItemVulvaPiercings: ["hips"],
    // A tail hangs behind, and wings rise from the shoulder blades: neither is in a picture of the thighs, or of the hips from behind.
    ItemButt: ["hips"], ItemAddon: ["waist", "hips"], TailStraps: ["back"], Wings: ["shoulders"],
    // Tights may or may not cover the foot: shown with the feet, but not insisted on there.
    Garters: ["hips", "thighs"], SuitLower: ["hips", "thighs", "shins"], ItemLegs: ["thighs", "shins"],
    // Stockings reach the thighs; socks stop below the knee.
    Socks: name => /stocking|thigh|pantyhose|tights|over.?knee/i.test(name) ? ["thighs", "shins", "feet"] : ["shins", "feet"],
    AnkletLeft: ["feet"], AnkletRight: ["feet"], Shoes: ["feet"], ItemBoots: ["feet", "shins"], ItemFeet: ["feet", "shins"],
    // Most markings could be anywhere: only a womb tattoo says where.
    BodyMarkings: name => /womb/i.test(name) ? ["waist"] : [],
    Nipples: ["chest"],
    // Held, furniture, or not worn at all: only the whole-body photo has them.
    ItemHandheld: [], ItemDevices: [], ItemMisc: [], ItemScript: [], Pronouns: [], Height: [], BodyStyle: [], BodyUpper: [], BodyLower: [],
    ArmsLeft: [], ArmsRight: [], HandsLeft: [], HandsRight: [], Pussy: [], Blush: [], Fluids: [], Emoticon: [],
};
SLOT_REGIONS.SocksLeft = SLOT_REGIONS.SocksRight = SLOT_REGIONS.Socks;

/** For a slot BC doesn't have, what its name says. Feet first, so "Toe Rings" are on the feet; the head before the hands, so
 *  "Earrings" are on the ears. */
const GUESSED: [RegExp, Region[]][] = [
    [/ankle|anklet|\btoe|foot|feet|shoe|boot|sock|heel/i, ["feet", "shins"]],
    [/\bear|hair|eye|brow|\blip|mouth|face|head|\bhat\b|mask|glass|nose/i, ["head"]],
    [/neck|collar|choker/i, ["neck"]],
    [/glove|hand|finger|nail|ring|wrist|bracelet/i, ["hands"]],
    [/thigh|garter|stocking|\bleg/i, ["thighs", "shins"]],
    [/tail/i, ["back"]],
    [/wing/i, ["shoulders"]],
    [/\bbra\b|breast|chest|nipple/i, ["chest"]],
];

/** Where something is worn: `slot` is its group's name (without a mod's suffix), `name` its own name and description, and
 *  `label` the group's description, read for a slot BC doesn't have. */
export function regionsOf(slot: string, name = "", label = ""): Region[] {
    const known = SLOT_REGIONS[slot];
    if (known) return typeof known === "function" ? known(name) : known;
    return GUESSED.find(([pattern]) => pattern.test(`${slot} ${label}`))?.[1] ?? [];
}

export interface ShotNeeds {
    /** A pose for the whole body. Close shots are posed by their framing, and only asked to be candid. */
    posing: boolean;
    /** How they carry themselves, in expression and body language: shown where a face or a body is. */
    demeanour: boolean;
    /** Build and bust size, where the chest is in the picture. */
    build: boolean;
    /** Whether footwear (or the lack of it) is worth saying. */
    footwear: boolean;
    /** Anatomy to watch for. The feet, legs and hand framings carry their own. */
    anatomy: string;
    /** Whether the whole scene is in view, with a floor and furniture to share a perspective with. */
    scene: boolean;
    /** Where on the body the picture shows; none for the whole of them. What is worn anywhere else isn't said, since it only
     *  invites drawing more than the frame. */
    shows?: Region[];
    /** Of those, what the shot is of and must keep, said outright (default: none), and where it is worn. */
    keeps?: Region[];
    keepWhere?: string;
    /** Whether a garment that reaches the legs or feet (a long dress or gown) is part of the shot, as it hangs over them. */
    reaches?: boolean;
    /** Whether the face is in the picture, so the reference's face, hair and eyes are kept, and there's someone to recognise. */
    face: boolean;
    /** Of what is worn where the shot shows, the only slots and names worth saying (default: all). */
    only?: RegExp;
}

const FACE_ANATOMY = "Anatomy for this shot: one face with two eyes, a nose and a mouth, natural symmetry and proportions, and ears or "
    + "other features only as described. Nothing is duplicated or merged. A hand in view has five fingers and is the character's own.";
/** What the face's anatomy says of features that are covered: asked for "two eyes", a model draws them over a blindfold. */
const faceParts = (covered: { eyes?: boolean; mouth?: boolean; closed?: boolean }): string =>
    `${covered.eyes ? "its eyes covered as described" : covered.closed ? "two closed eyes" : "two eyes"}, a nose and ${covered.mouth ? "its mouth covered as described" : "a mouth"}`;
const EYE_ANATOMY = "Anatomy for this shot: two eyes of matching size set level with each other, with round irises and pupils and natural "
    + "lids, lashes and brows. Nothing is duplicated or merged.";
const MOUTH_ANATOMY = "Anatomy for this shot: one mouth with natural, even lips, and any teeth that show straight and correctly "
    + "placed. Nothing is duplicated or merged.";
const NECK_ANATOMY = "Anatomy for this shot: one neck of natural length and width, joined smoothly to the jaw and shoulders, the collarbones "
    + "symmetrical, and nothing stretched or doubled, with no extra folds or doubled chin. A hand in view has five fingers and is the character's own.";
const TORSO_ANATOMY = "Anatomy for this shot: one torso with natural, symmetrical proportions and a believable waist and shoulders. "
    + "Any arm in view is one of two, ending in a hand of five fingers, and nothing is duplicated or merged.";

const NEEDS: Record<PhotoZone, ShotNeeds> = {
    body: { posing: true, demeanour: true, build: true, footwear: true, anatomy: ANATOMY_GUARD, scene: true, face: true },
    eyes: { posing: false, demeanour: true, build: false, footwear: false, anatomy: EYE_ANATOMY, scene: false, face: true, shows: ["head"], keeps: ["head"], keepWhere: "and around the eyes",
        // Hats, ears and hair are on the head too, and naming them has a model pull back to draw them.
        only: /eye|brow|lash|glass|mask|marking|blindfold|^ItemHead |^ItemHood |^ItemNose |jewelryset|septum|nose ?(ring|stud|chain)|鼻环|鼻钉/i },
    mouth: { posing: false, demeanour: true, build: false, footwear: false, anatomy: MOUTH_ANATOMY, scene: false, face: true, shows: ["head", "jaw"], keeps: ["head", "jaw"], keepWhere: "and around the mouth",
        only: /^(Mouth|ItemMouth\d?|ItemNose|Mask|FaceMarkings) |lipstick|gag|teeth|tongue|fang|jewelryset|septum|labret|(nose|lip) ?(ring|stud|chain)|鼻环|鼻钉|唇环|唇钉/i },
    face: { posing: false, demeanour: true, build: false, footwear: false, anatomy: FACE_ANATOMY, scene: false, face: true, shows: ["head", "jaw", "neck", "shoulders"] },
    neck: { posing: false, demeanour: false, build: false, footwear: false, anatomy: NECK_ANATOMY, scene: false, face: false, shows: ["jaw", "neck", "shoulders"], keeps: ["neck"], keepWhere: "the neck" },
    torso: { posing: false, demeanour: false, build: true, footwear: false, anatomy: TORSO_ANATOMY, scene: false, face: false, shows: ["neck", "shoulders", "chest", "arms", "hands"] },
    tummy: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, face: false, shows: ["waist", "hips", "arms", "hands"], keeps: ["waist"], keepWhere: "the waist" },
    butt: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, face: false, shows: ["back", "hips", "thighs"], keeps: ["back", "hips", "thighs"], keepWhere: "the lower back and hips", reaches: true },
    thighs: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, face: false, shows: ["hips", "thighs"], keeps: ["hips", "thighs"], keepWhere: "the thighs and legs", reaches: true },
    feet: { posing: false, demeanour: false, build: false, footwear: true, anatomy: "", scene: false, face: false, shows: ["shins", "feet"], keeps: ["feet"], keepWhere: "the legs and feet", reaches: true },
    toes: { posing: false, demeanour: false, build: false, footwear: true, anatomy: "", scene: false, face: false, shows: ["feet"], keeps: ["feet"], keepWhere: "the toes and feet",
        // Anklets and ankle restraints are on the feet too, and naming them has a model pull back to draw them.
        only: /^(Shoes|Socks(Left|Right)?|ItemBoots) |toe|nail|polish/i },
    hands: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, face: false, shows: ["hands"], keeps: ["hands"], keepWhere: "the hand and wrist" },
};

/** Gloves, cuffs and the like on the hands: left out of shots where the hands aren't, and kept where they are. */
export const isHandSlot = (slot: string, name = "", label = ""): boolean => regionsOf(slot, name, label).includes("hands");

/** A dress, gown or robe that hangs to the legs and feet. BC says how long a garment is only in its name. */
const LONG_GARMENT = /dress|gown|robe|qipao|maxi|long|cloak|cape|kimono|yukata|sari|abaya|kaftan|jumpsuit/i;
export const reachesLegs = (slot: string, name: string): boolean =>
    /^(Cloth|ClothOuter|Suit|ClothLower|SuitLower)$/.test(slot) && LONG_GARMENT.test(name);

export const shotNeeds = (zone: PhotoZone): ShotNeeds => NEEDS[zone];

/** Whether a shot of `zone` shows what is worn in `regions`, and whether it must keep it. */
export const zoneShows = (zone: PhotoZone, regions: Region[]): boolean => !NEEDS[zone].shows || regions.some(r => NEEDS[zone].shows!.includes(r));
/** Whether a shot of `zone` says what is worn in `slot` at all, wherever it is worn. */
export const zoneSays = (zone: PhotoZone, slot: string, name: string): boolean => !NEEDS[zone].only || NEEDS[zone].only!.test(`${slot} ${name}`);
export const zoneKeeps = (zone: PhotoZone, regions: Region[]): boolean => regions.some(r => !!NEEDS[zone].keeps?.includes(r));

/** The pose advice for the shot: the whole of it for a whole body, and the candid part for a close one, which its framing poses. */
export const posingFor = (zone: PhotoZone): string => NEEDS[zone].posing ? NATURAL_POSE : CANDID;

/** Perspective, anatomy and quality: the ones that matter for this shot, one to a line. */
export const guardsFor = (zone: PhotoZone, covered: { eyes?: boolean; mouth?: boolean; closed?: boolean } = {}): string =>
    [NEEDS[zone].scene ? PERSPECTIVE_GUARD : PERSPECTIVE_GUARD_CLOSE, (zone === "eyes" && (covered.eyes || covered.closed)) || (zone === "mouth" && covered.mouth) ? "" : NEEDS[zone].anatomy.replace("two eyes, a nose and a mouth", faceParts(covered)),
        ONE_CHARACTER, QUALITY_GUARD].filter(line => !!line).join("\n");

/** Which source wins, said the same way by every prompt: the picture is what the model sees, and the item list only names what's
 *  in it. Names are guesses at looks (a "Long Dress" may be worn short, faded or moved in the game), so a model that takes the list
 *  as orders draws what the name suggests over what's there. The list still decides where the picture can't show something. */
export const referenceFirst = (two = false): string => [
    `The reference image is the primary source for how ${two ? "each character" : "the character"} looks and what ${two ? "each wears" : "they wear"}.`,
    `The ${two ? "lists" : "list"} of what is worn, further down, ${two ? "are" : "is"} only notes on what the reference shows, to help read it: names, not descriptions.`,
    "Where a note and the picture differ (something missing or extra, or its colour, shape, length, size, position or how see-through it is), follow the picture,",
    "and draw nothing from the notes that the picture doesn't show. Only a part of the body out of the reference's view (such as the back, or hands held behind it) is drawn from the notes alone.",
    "What is under clothing stays under it: something noted as under another garment shows only as far as the reference shows it, or not at all. Never lift, hike up, open, shorten or move a garment to reveal what is under it, whatever the pose.",
    "The instructions on framing, pose, camera, setting and demeanour, and anything said outright to override the reference, still apply.",
].join(" ");

/** Said after a worn thing that's drawn under another. */
export const ONLY_AS_SHOWN = ": only as much as the reference shows";

/** The heading the list of what's worn goes under, wherever it goes. */
export const NOTES_LABEL = "Character, as seen in the reference (notes only: where they differ, the picture is right)";

/** What the reference decides. A shot without the face doesn't ask for the face, hair or eyes kept: told to keep them, a
 *  model draws them. */
export const fidelityFor = (zone: PhotoZone, blind = false): string => (NEEDS[zone].face
    ? `Treat the reference as authoritative for who the character is and what they wear: keep the same face, hairstyle, hair colour, ${blind ? "" : "eye colour, "}skin tone, `
        + "distinctive features, proportions, clothing, accessories, gear and colours."
    : "Treat the reference as authoritative for what the character wears and how they look: keep the same skin tone, distinctive features, "
        + "proportions, clothing, accessories, gear and colours.")
    + " Do not redesign, replace, omit or add details. Every print, logo, lettering and rip stays on the same garment, in the same place, as shown.";

/** For a close shot of a part that wears things, says what must be on it: the reference is small and models drop what they
 *  can't make out, or invent what isn't there. `worn` are the descriptions of what's on it. */
export function keepFor(zone: PhotoZone, worn: string[]): string {
    const where = NEEDS[zone].keepWhere;
    if (!where) return "";
    const nothing = "Add no decoration of your own: no faces, charms, emblems, patterns, lettering or trim that the reference doesn't show, "
        + "and where a detail is too small to make out in it, keep that item plain.";
    return worn.length
        ? ` On ${where} the reference shows: ${worn.join("; ")}. Each of these is in the reference, so draw every one as it looks there, on the correct side, and leave none out; where one looks different from its name, the picture is right. ${nothing}`
        : ` Nothing is listed as worn on ${where}: draw only what the reference shows there. ${nothing}`;
}

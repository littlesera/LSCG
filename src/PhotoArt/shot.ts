// What each kind of shot needs said, in one place. A whole-body photo needs a pose, a demeanour and the full set of
// guards; a close one of a hand needs none of that and is only confused by it. The prompt builders (the default template,
// the hand-off and the selfie with someone) arrange what this gives them, rather than each deciding it for themselves.

import { ANATOMY_GUARD } from "./anatomy";
import { PhotoZone } from "./framing";
import { PERSPECTIVE_GUARD, PERSPECTIVE_GUARD_CLOSE, QUALITY_GUARD } from "./quality";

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
    /** What is worn there: false for what can't be in the picture, which only invites drawing more than the frame. */
    shows: (slot: string) => boolean;
    /** Of those, what the shot is of and must keep, said outright (default: all of them), and where it is worn. */
    keeps?: (slot: string) => boolean;
    /** Whether a garment that reaches the legs or feet (a long dress or gown) is part of the shot, as it hangs over them. */
    reaches?: boolean;
    keepWhere?: string;
}

const HEAD = /^(Hair|Eyes|Eyebrows|Mouth|Hat|Glasses|Mask|Head|Blindfold|ItemHead|ItemHood|ItemMouth|ItemEars|ItemNose)/;
const HANDS = /^(Gloves|Bracelet|HandAccessory|ItemHands)/;
/** Gloves, cuffs and the like on the hands: left out of shots where the hands aren't, and kept where they are. */
export const isHandSlot = (slot: string): boolean => HANDS.test(slot);
const FEET = /^(Shoes|ItemBoots|ItemFeet|Socks|Garters)/;
const LEGS = /^(ItemLegs|ClothLower|Panties|SuitLower)/;

// What can't be in a picture of a foot or a hand, said as what to leave out: a slot the game or a mod adds later, such as
// an anklet or a ring, is then kept rather than lost.
const UPPER = /^(Cloth|ClothOuter|ClothAccessory|Bra|Suit|Necklace|ItemNeck\w*|ItemBreast|ItemTorso2?|ItemNipples\w*|ItemHandheld|ItemMisc)$/;
const ARMS = /^ItemArms$/;
const PELVIS = /^(Panties|ItemPelvis|ItemVulva\w*|ItemButt)$/;
const except = (...patterns: RegExp[]) => (slot: string) => !patterns.some(pattern => pattern.test(slot));

const FACE_ANATOMY = "Anatomy for this shot: one face with two eyes, a nose and a mouth, natural symmetry and proportions, and ears or "
    + "other features only as described. Nothing is duplicated or merged. A hand in view has five fingers and is the character's own.";
const NECK_ANATOMY = "Anatomy for this shot: one neck, with the jaw, shoulders and collarbones natural, symmetrical and in proportion, "
    + "and nothing stretched or doubled. A hand in view has five fingers and is the character's own.";
const TORSO_ANATOMY = "Anatomy for this shot: one torso with natural, symmetrical proportions and a believable waist and shoulders. "
    + "Any arm in view is one of two, ending in a hand of five fingers, and nothing is duplicated or merged.";

const NEEDS: Record<PhotoZone, ShotNeeds> = {
    body: { posing: true, demeanour: true, build: true, footwear: true, anatomy: ANATOMY_GUARD, scene: true, shows: () => true },
    face: { posing: false, demeanour: true, build: false, footwear: false, anatomy: FACE_ANATOMY, scene: false, shows: except(FEET, LEGS, HANDS) },
    neck: { posing: false, demeanour: false, build: false, footwear: false, anatomy: NECK_ANATOMY, scene: false, shows: except(FEET, LEGS, HANDS), keeps: slot => /^(ItemNeck|Necklace|Collar|Scarf)/.test(slot), keepWhere: "the neck" },
    torso: { posing: false, demeanour: false, build: true, footwear: false, anatomy: TORSO_ANATOMY, scene: false, shows: except(HEAD, FEET, LEGS) },
    tummy: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, shows: except(HEAD, FEET, HANDS) },
    butt: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, shows: except(HEAD, FEET, HANDS), keepWhere: "the lower back and hips", keeps: () => true, reaches: true },
    thighs: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, shows: except(HEAD, FEET, HANDS), keepWhere: "the thighs and legs", keeps: () => true, reaches: true },
    feet: { posing: false, demeanour: false, build: false, footwear: true, anatomy: "", scene: false, shows: except(HEAD, HANDS, UPPER, ARMS, PELVIS), keeps: except(/^(ClothLower|SuitLower)$/), keepWhere: "the legs and feet", reaches: true },
    hands: { posing: false, demeanour: false, build: false, footwear: false, anatomy: "", scene: false, shows: except(HEAD, FEET, LEGS, UPPER, PELVIS), keepWhere: "the hand and wrist", keeps: () => true },
};

/** The upper-body pose to draw the reference in, for shots where the arms would hide what is being photographed: the
 *  hands go behind the back, so the front of the outfit is clear. Only where the arms are free: a restraint's own pose is
 *  part of the picture, and is kept. */
export function referencePose(zone: PhotoZone, upper?: string): string | undefined {
    return zone === "tummy" && (!upper || upper === "BaseUpper") ? "BackElbowTouch" : undefined;
}

/** A dress, gown or robe that hangs to the legs and feet. BC says how long a garment is only in its name. */
const LONG_GARMENT = /dress|gown|robe|qipao|maxi|long|cloak|cape|kimono|yukata|sari|abaya|kaftan|jumpsuit/i;
export const reachesLegs = (slot: string, name: string): boolean =>
    /^(Cloth|ClothOuter|Suit|ClothLower|SuitLower)$/.test(slot) && LONG_GARMENT.test(name);

export const shotNeeds = (zone: PhotoZone): ShotNeeds => NEEDS[zone];

/** The pose advice for the shot: the whole of it for a whole body, and the candid part for a close one, which its framing poses. */
export const posingFor = (zone: PhotoZone): string => NEEDS[zone].posing ? NATURAL_POSE : CANDID;

/** Perspective, anatomy and quality: the ones that matter for this shot, one to a line. */
export const guardsFor = (zone: PhotoZone): string =>
    [NEEDS[zone].scene ? PERSPECTIVE_GUARD : PERSPECTIVE_GUARD_CLOSE, NEEDS[zone].anatomy, QUALITY_GUARD].filter(line => !!line).join("\n");

/** For a close shot of a part that wears things, says what must be on it: the reference is small and models drop what they
 *  can't make out, or invent what isn't there. `worn` are the descriptions of what's on it. */
export function keepFor(zone: PhotoZone, worn: string[]): string {
    const where = NEEDS[zone].keepWhere;
    if (!where) return "";
    const nothing = "Add no decoration of your own: no faces, charms, emblems, patterns, lettering or trim that the reference doesn't show, "
        + "and where a detail is too small to make out in it, keep that item plain.";
    return worn.length
        ? ` On ${where} the character wears exactly: ${worn.join("; ")}. Draw every one of these as shown, on the correct side, and leave none out. ${nothing}`
        : ` Nothing is listed as worn on ${where}: draw only what the reference shows there. ${nothing}`;
}

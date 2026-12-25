// How a photo is framed: which part of the character it's of, and whether they took it themselves. The reference image
// is always the whole character, so every detail can be copied; the framing is said in the prompt.

import { aestheticFor, Look } from "./aesthetics";

/** What Take Photo was aimed at. */
export type PhotoZone = "body" | "eyes" | "mouth" | "face" | "neck" | "torso" | "tummy" | "butt" | "thighs" | "feet" | "toes" | "hands";

export const PHOTO_ZONES: PhotoZone[] = ["body", "eyes", "mouth", "face", "neck", "torso", "tummy", "butt", "thighs", "feet", "toes", "hands"];

/** The part of the character's full-length picture (head at 0, soles at 1) that shows what a shot is of. A model given the
 *  whole figure as its reference draws the whole figure, so the ones that take a reference are given only this much. */
export const REFERENCE_BAND: Record<PhotoZone, [top: number, bottom: number]> = {
    body: [0, 1], eyes: [0.05, 0.16], mouth: [0.08, 0.2], face: [0, 0.2], neck: [0.08, 0.24], torso: [0.14, 0.5], tummy: [0.3, 0.55], butt: [0.3, 0.68],
    thighs: [0.45, 0.8], feet: [0.78, 1], toes: [0.88, 1], hands: [0.33, 0.6],
};

/** What the picture is called in the photo flyout: "Your portrait", "Foot pic of Alice". */
export const ZONE_NOUN: Record<PhotoZone, string> = {
    body: "photo", eyes: "eye photo", mouth: "mouth photo", face: "portrait", neck: "neck photo", torso: "chest photo", tummy: "tummy pic", butt: "booty pic", thighs: "thigh photo", feet: "foot pic", toes: "toe pic", hands: "hand pic",
};

/** What a photo suite's list calls each part. */
export const ZONE_CHOICE: Record<PhotoZone, string> = {
    body: "Whole body", eyes: "Eyes", mouth: "Mouth", face: "Face", neck: "Neck", torso: "Chest", tummy: "Tummy", butt: "Booty", thighs: "Thighs", feet: "Feet", toes: "Toes", hands: "Hand",
};

export interface Framing {
    /** For models that take a written prompt. */
    words: string;
    /** For tag-based models. */
    tags: string;
    /** What to keep out, for the backends that take that separately. */
    avoid: string;
}

/** A close shot of feet or a hand is where models go wrong most. Only what the shot has is said: a line about crossed legs or a
 *  raised sole in a shot with neither invites them. */
const legAnatomy = (selfie: boolean, part?: PartPose): string =>
    " Anatomy for this shot: exactly two legs, left and right the right way round, each running unbroken up and out of the frame from "
    + "its own foot through ankle, shin and knee to the body they are joined to, which is never floating, detached or missing. Each foot is "
    + "natural in size and points the way its leg does, with five toes where bare, and stockings, straps and "
    + "shoes run continuously over the ankle. The big toe of a bare foot is on its inner side. Knees bend only the natural way, with the foot following the shin."
    + (selfie ? " The downward view foreshortens the legs, but the thighs, knees and shins stay in natural, slim proportion." : "")
    + (part && /crossed/.test(part.words) ? " The legs cross at the ankles only: one ankle passes in front of the other, each foot stays on the end of its own leg, "
        + "and the legs neither merge nor repeat." : "")
    + (part?.sole ? " The soles tilt toward the viewer, each foot still on the end of its own straight leg and no larger than the other." : "");

/** Where the lens is, by how they sit: said with the pose, since a leg's size and direction in the frame follow from it. */
const FEET_VIEWPOINT = {
    standing: " Viewpoint: they stand and look straight down, so the feet are seen from above, flat on the floor with the toes toward the top "
        + "of the frame and the shins running down out of its bottom edge; the knees are out of frame or at its very edge.",
    sitting: " Viewpoint: they sit with the knees nearest the lens, large at the bottom edge of the frame, and the shins and feet stretching "
        + "away from it toward the top of the frame, smaller with distance. No foot is nearer the lens than the knees, so none is larger than a knee.",
};

const HAND_ANATOMY = " Anatomy for this shot: one hand with exactly five fingers, a thumb on the correct side and natural finger "
    + "lengths, joined to a wrist that continues into the forearm. The knuckles, nails and joints are natural, and no finger is "
    + "fused, doubled or bent the wrong way.";

/** What the reference crop gives a foot shot: the feet and ankles, in the game's stiff stance. The legs are the model's to draw. */
const FEET_REFERENCE = "The reference shows only the feet and ankles: draw the legs rising from them new, in the pose named below.";

const REFERENCE = "The reference image is for the character's clothing, appearance and details only, never for pose, stance, limb positions or "
    + "composition: it is a flat render of a stiff standing figure. Compose a new picture, cropped to this framing, and draw nothing "
    + "outside the frame.";

/** Whether a mirror could be in the picture. A picture of your own feet, thighs or hand is taken looking down, so never. */
export const mirrorPossible = (zone: PhotoZone): boolean => zone === "body" || zone === "face" || zone === "torso" || zone === "tummy" || zone === "butt";

/** Whether the character looks at the camera: only where their face is in the shot, and they know of it. */
export const facesCamera = (zone: PhotoZone): boolean => zone === "body" || zone === "face";

/** What a selfie of someone is framed as, which isn't ever the whole body from head to feet: a phone's wide lens at arm's
 *  length warps that. */
export const SELFIE_FRAMING = "Framing: a selfie is not a full-length shot, since a phone's wide lens at arm's length warps one. "
    + "The reference's full-figure composition does not apply: compose a new picture, framed from about the knees up and large in the "
    + "frame, or closer as a portrait. Never show the whole body from head to feet.";

/** What is at the waist: "covered" where a corset or a long garment is worn, "bare" where nothing is worn on the torso or the
 *  garment's name says it's cropped, and otherwise "reference": nothing is known from the items, so the picture decides. */
export type Waist = "covered" | "reference" | "bare";

/** How feet or a hand are held in a picture of them. Without one, the model copies the reference's stiff, wide stance and
 *  its arm and hand positions, which are only placeholders. `posture` is how the whole body is, where that changes.
 *  `raises`: the arms go up, which lifts a top and bares the midriff under it. `hair`: it moves long hair, so it's only for someone with it. */
export interface PartPose { words: string; tags: string; posture?: string; raises?: boolean; sole?: boolean; name?: string; hair?: boolean; /** Only an angle for the camera or head, leaving the expression alone. */ angle?: boolean }

/** Few, and plain: each is a position models draw reliably, with no limb crossing over another beyond the ankles and no foot lifted
 *  toward the lens, which is where the anatomy goes wrong. */
export const FOOT_POSES: PartPose[] = [
    { name: "Legs out, relaxed", posture: "sitting", words: "legs stretched straight out ahead, side by side and parallel, feet relaxed", tags: "sitting, legs outstretched, feet together" },
    { name: "Legs out, ankles crossed", posture: "sitting", words: "legs stretched straight out ahead, crossed at the ankles only, feet relaxed", tags: "sitting, legs outstretched, crossed ankles" },
    { name: "Legs out, soles tilted", posture: "sitting", words: "legs stretched straight out ahead and parallel, the toes pulled back so both soles tilt toward the phone", tags: "sitting, legs outstretched, flexed feet, soles", sole: true },
    { name: "Legs out, toes curled", posture: "sitting", words: "legs stretched straight out ahead and parallel, the toes curled", tags: "sitting, legs outstretched, curled toes" },
    { name: "Legs out, toes spread", posture: "sitting", words: "legs stretched straight out ahead and parallel, the toes spread wide", tags: "sitting, legs outstretched, spread toes" },
    { name: "Knees up, feet flat", posture: "sitting", words: "both knees bent, both feet flat on the floor side by side", tags: "sitting, knees up, feet flat" },
    { name: "One knee up", posture: "sitting", words: "one leg stretched straight out, the other knee bent with that foot flat on the floor", tags: "sitting, one knee up, foot flat" },
    { name: "Standing, feet apart", posture: "standing", words: "feet side by side, flat on the floor, a little apart", tags: "standing, feet apart, feet flat" },
    { name: "Standing, toes in", posture: "standing", words: "feet together, toes turned slightly inward", tags: "standing, pigeon-toed, feet together" },
    { name: "Standing, toe pointed", posture: "standing", words: "one foot a little ahead of the other, the toe pointed and the heel on the floor", tags: "standing, pointed toes, foot forward" },
    { name: "Standing, ankles crossed", posture: "standing", words: "ankles crossed, both feet flat", tags: "standing, crossed ankles" },
];

/** For the toes: what they're doing, with nothing of the legs, which aren't in the picture. */
export const TOE_POSES: PartPose[] = [
    { name: "Side by side", words: "both feet side by side and relaxed", tags: "feet together" },
    { name: "Overlapping", words: "one foot resting lightly against the other", tags: "feet together" },
    { name: "One ahead", words: "one foot set a little ahead of the other", tags: "foot forward" },
    { name: "Turned", words: "both feet turned a little to one side, so the toenails catch the light", tags: "three-quarter view" },
];

export const HAND_POSES: PartPose[] = [
    { words: "held up toward the camera, fingers spread, palm out", tags: "outstretched hand, spread fingers, palm" },
    { words: "curled loosely into a soft fist, the back of the hand toward the camera", tags: "curled fingers, back of hand" },
    { words: "reaching toward the camera, fingers extended and the wrist turned a little", tags: "reaching toward viewer, outstretched hand" },
    { words: "resting flat against a wall, fingers splayed", tags: "hand on wall, splayed fingers" },
    { words: "wrist turned up, palm open as if offering something", tags: "open palm, outstretched hand" },
    { words: "two fingers raised in a gentle peace sign", tags: "v, peace sign" },
    { words: "delicately posed, two fingers extended and the little finger lifted", tags: "delicate fingers, pinky out" },
    { words: "wrapped around a railing or a door frame, the fingers curled over it", tags: "hand on railing, gripping" },
    { words: "lying open on a table, the fingertips tapping lightly", tags: "hand on table, fingers on table, flat hand" },
    { words: "held up with the fingers fanned and tilted, catching the light on the nails", tags: "fanned fingers, raised hand" },
    { words: "relaxed in mid-air, fingers softly curled, the wrist loose and the back of the hand turned to the side", tags: "relaxed hand, curled fingers, from the side" },
    { words: "lifted with the index finger extended, as if beckoning", tags: "beckoning, index finger" },
    { words: "pressed palm-down on a pillow or blanket, the fingers lightly spread", tags: "hand on bedding, spread fingers" },
    { words: "held out with the fingers pointing up and the thumb tucked in, the palm turned inward", tags: "raised hand, fingers up, from the side" },
];

export const NECK_POSES: PartPose[] = [
    { words: "head tilted back, chin lifted, the throat long and bare", tags: "chin up, head tilted back" },
    { words: "head turned to one side in profile, the line of the neck clear", tags: "profile, turned head" },
    { words: "chin lowered, the collar sitting snug under the jaw", tags: "chin down, head down" },
    { words: "hair swept over one shoulder to bare the side of the neck", tags: "hair over shoulder, bare neck", hair: true },
    { words: "head tilted to one side, the neck stretched and the collarbone showing", tags: "head tilt, collarbone" },
    { words: "head turned a little away, shoulders relaxed and slightly dropped", tags: "looking away, relaxed shoulders" },
];

/** For the eyes: what they're doing. Gaze and lids only, as nothing else is in the picture, and none where they're covered. */
export const EYE_POSES: PartPose[] = [
    { words: "a soft gaze into the lens, the head tilted a touch so the eyes sit on a gentle diagonal", tags: "looking at viewer, head tilt" },
    { words: "a sidelong glance, the irises to one side and the light catching the lashes", tags: "sideways glance, looking to the side" },
    { words: "looking up through the lashes, the chin a little lowered", tags: "looking up, upturned eyes" },
    { words: "lids half lowered and serene, showing off the shape of the eyes and anything painted on the lids", tags: "half-closed eyes" },
    { words: "a playful wink, one eye closed with a little crinkle and the other bright", tags: "wink, one eye closed" },
    { words: "eyes lowered, the lashes fanned out long over them", tags: "looking down, long eyelashes" },
    { words: "wide and bright, each iris holding a large soft catchlight", tags: "wide-eyed, sparkling eyes" },
];

/** For the mouth: an expression the lips make. None where something is in or over it. */
export const MOUTH_POSES: PartPose[] = [
    { words: "lips closed and relaxed, turned to a slight three-quarter angle so the cupid's bow and lower lip catch the light", tags: "closed mouth, three-quarter view" },
    { words: "a soft closed-lip smile, lifting gently at the corners", tags: "light smile, closed mouth" },
    { words: "a bright smile showing the teeth, the chin raised a little", tags: "smile, teeth" },
    { words: "a crooked little smirk, one corner lifted and seen at a slight angle", tags: "smirk" },
    { words: "a small pout, the chin tipped up so the light falls across the lips", tags: "pout" },
    { words: "caught in the middle of a laugh, the head tilted", tags: "laughing, open mouth, teeth" },
];

/** For eyes or a mouth that already have an expression set: only how the shot is angled, so the expression stays theirs. */
export const EYE_ANGLES: PartPose[] = [
    { words: "the head tilted a touch, so the eyes sit on a gentle diagonal", tags: "head tilt", angle: true },
    { words: "the face turned to a slight three-quarter angle", tags: "three-quarter view", angle: true },
    { words: "seen from a little above, the chin lowered", tags: "from above", angle: true },
    { words: "level with the eyes and square to them, the light raking in from one side", tags: "straight-on, side lighting", angle: true },
];
export const MOUTH_ANGLES: PartPose[] = [
    { words: "turned to a slight three-quarter angle, so the light catches the lips", tags: "three-quarter view", angle: true },
    { words: "the head tilted a touch, so the mouth sits on a gentle diagonal", tags: "head tilt", angle: true },
    { words: "the chin raised a little, the light falling across the lips", tags: "chin up", angle: true },
    { words: "level with the mouth and square to it, the light raking in from one side", tags: "straight-on, side lighting", angle: true },
];

export const TUMMY_POSES: PartPose[] = [
    { posture: "standing", words: "standing relaxed with the weight on one leg and the arms loose at their sides, the waist gently curved", tags: "standing, arms at sides" },
    { posture: "standing", words: "stretching both arms overhead, the fingers laced, the body long and relaxed", tags: "standing, stretching, arms up", raises: true },
    { posture: "standing", words: "stretching one arm overhead, the body long and relaxed", tags: "standing, stretching, arm up", raises: true },
    { posture: "standing", words: "turned a quarter to one side, the line of the waist clear", tags: "standing, from the side, waist" },
    { posture: "sitting", words: "sitting and leaning back a little on their hands, the torso long and relaxed", tags: "sitting, leaning back" },
    { posture: "lounging", words: "lounging back, the arms resting out to the sides", tags: "lounging, arms out" },
    { posture: "standing", words: "hands clasped behind the back, the chest a little forward", tags: "standing, arms behind back" },
    { posture: "standing", words: "both hands resting on the hips, the thumbs round the back, the elbows a little out", tags: "standing, hands on hips" },
    { posture: "standing", words: "one hand resting lightly on the waist, the other arm loose at their side", tags: "standing, hand on own waist" },
    { posture: "standing", words: "both hands resting at the waist, fingers relaxed, the thumbs just touching the hem or waistband", tags: "standing, hands on waist" },
    { posture: "sitting", words: "sitting with one hand resting on the stomach and the other on the thigh, the torso relaxed", tags: "sitting, hand on stomach" },
    { posture: "lying back", words: "lying on their back, the torso relaxed and the arms loose above the head", tags: "lying, on back, arms up", raises: true },
];

export const THIGH_POSES: PartPose[] = [
    { posture: "sitting", words: "knees together and angled to one side, the hem smoothed over them", tags: "sitting, knees together" },
    { posture: "sitting on the edge of a seat or bed", words: "legs relaxed and slightly apart at the knee, a hand's width between them", tags: "sitting, legs relaxed" },
    { posture: "lounging", words: "legs stretched straight out and side by side, the thighs long and relaxed", tags: "lounging, legs outstretched" },
    { posture: "standing", words: "weight on one leg, the other knee bent and turned in a little", tags: "standing, weight on one leg, bent knee" },
    { posture: "sitting", words: "perched on the edge of a seat, thighs together and angled, knees touching", tags: "sitting, thighs together" },
];

/** Seen from behind: the face is out of frame, so these are how the body stands, leans or lies. */
export const BUTT_POSES: PartPose[] = [
    { posture: "standing", words: "standing relaxed with the weight on one leg, a hip gently shifted and the arms loose at their sides", tags: "standing, weight on one leg, arms at sides" },
    { posture: "standing", words: "standing with one knee a little bent and a hand resting on the hip", tags: "standing, hand on hip" },
    { posture: "standing", words: "leaning a shoulder against a wall, the weight on one hip", tags: "standing, leaning against wall, weight on one leg" },
    { posture: "standing", words: "stretching one arm up and the other loose, the back long and the waist curved", tags: "standing, stretching, arm up" },
    { posture: "lying on their front", words: "lying on their front on a bed, relaxed", tags: "lying, on stomach" },
    { posture: "kneeling upright", words: "kneeling upright on a bed or the floor with the hands resting on the thighs", tags: "kneeling, hands on thighs" },
    { posture: "sitting", words: "sitting on the floor or a bed with the legs folded to one side, turned away from the camera", tags: "sitting, wariza, legs to side" },
];

/** Their back to a mirror, to show it off: turned away and glancing back, or bent forward, the phone held up where the reflection shows it. */
export const BUTT_MIRROR_POSES: PartPose[] = [
    { posture: "standing", words: "standing with their back to the mirror, a hip shifted to one side, glancing back over one shoulder at the reflection, one hand holding the phone up toward the mirror", tags: "standing, looking back, hip shift, holding phone" },
    { posture: "standing", words: "bent forward at the waist with the back arched, one hand resting on a knee or the wall and the other holding the phone up toward the mirror, glancing back over a shoulder", tags: "bent over, arched back, looking back, holding phone" },
    { posture: "standing", words: "turned three-quarters away from the mirror, one hand on the hip and the other holding the phone at chest height, glancing back", tags: "standing, from behind, hand on hip, looking back, holding phone" },
    { posture: "kneeling upright", words: "kneeling upright on a bed or the floor with their back to the mirror, one hand holding the phone up toward it, glancing back over a shoulder", tags: "kneeling, looking back, holding phone" },
];

/** The poses a shot may take: down low nothing stands, curled or splayed toes are only seen on a bare foot, and hair is only swept
 *  aside where there's long hair to sweep. */
export const partPoolFor = (zone: PhotoZone, down = false, mirror = false, toesShow = true, selfie = false, longHair = true, expressive = false): PartPose[] => {
    const all = zone === "eyes" ? expressive ? EYE_ANGLES : EYE_POSES : zone === "mouth" ? expressive ? MOUTH_ANGLES : MOUTH_POSES : zone === "butt" && mirror ? BUTT_MIRROR_POSES : zone === "feet" ? FOOT_POSES : zone === "toes" ? TOE_POSES : zone === "hands" ? HAND_POSES : zone === "thighs" ? THIGH_POSES : zone === "tummy" ? TUMMY_POSES : zone === "butt" ? BUTT_POSES : zone === "neck" ? NECK_POSES : [];
    // Down low, nothing stands: kneeling is how players sit, so the sitting, lounging and lying poses are the ones left.
    // Taking a picture of their own feet while standing, they stay standing, and in what they can hold with a phone in one hand.
    const own = selfie && zone === "feet";
    const posed = down ? all.filter(pose => pose.posture !== "standing") : own ? all.filter(pose => pose.posture === "standing") : all;
    return posed
        .filter(pose => toesShow || zone !== "feet" || !/curled toes|spread toes/.test(pose.tags))
        .filter(pose => longHair || !pose.hair);
};

/** A short name for a pose in a list: its first clause, "Legs crossed at the ankles". */
export const poseLabel = (pose: PartPose): string => {
    if (pose.name) return pose.name;
    const first = pose.words.split(",")[0];
    return first[0].toUpperCase() + first.slice(1);
};

export const partPoseFor = (zone: PhotoZone, random: () => number = Math.random, down = false, previous?: PartPose, mirror = false, toesShow = true, selfie = false, longHair = true, expressive = false): PartPose | undefined => {
    const pool = partPoolFor(zone, down, mirror, toesShow, selfie, longHair, expressive);
    if (!pool.length) return undefined;
    const at = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    // Not the one just taken: two pictures in a row in the same pose look like the same picture.
    return pool[pool[at] === previous && pool.length > 1 ? (at + 1) % pool.length : at];
};

/** Where the camera is, varied from photo to photo: without it every picture is shot straight on at eye level, like the
 *  game's own render. Mild angles only, as a tilted horizon or an extreme one warps the picture. */
export const VIEWS = [
    "from eye level, straight-on but a little off-centre",
    "a three-quarter view from the character's left, at eye level",
    "a three-quarter view from the character's right, at eye level",
    "from slightly above, looking down a little",
    "from slightly below, looking up a little",
    "from the side, nearly in profile",
    "a candid angle, a step off to one side, as if caught in the moment",
];

export const SELFIE_VIEWS = [
    "the phone held a little above eye level and tilted down, the classic selfie angle",
    "the phone held straight out at eye level",
    "the phone held out to one side, giving a three-quarter view",
    "the phone held low, at chest height, tilted up a little",
    "the phone held high and to one side, angled down",
];

/** For a hand, where the camera is is about the hand alone: nothing here brings the rest of them into the picture. */
export const HAND_VIEWS = [
    "looking down at the hand from above",
    "level with the hand, from the side",
    "from slightly below the hand, looking up a little",
    "a three-quarter angle across the knuckles",
    "from the fingertips, looking along the back of the hand",
    "from the wrist end, looking along the fingers",
    "from above and to one side, the hand turned a little toward the lens",
];

const NATURAL_ANGLE = " Keep it a mild, natural angle: no tilted horizon, fisheye or extreme foreshortening.";

/** A camera position for this photo, at random. None where the framing already fixes it: a first-person look down at their own
 *  thighs or hand, or a mirror, where the mirror decides. */
export function viewFor(zone: PhotoZone, selfie: boolean, mirror: boolean, random: () => number = Math.random): string {
    // The framing is from behind, which no random angle may undo.
    if (zone === "butt" && selfie && !mirror)
        return `Camera angle: ${BUTT_SELFIE_VIEWS[Math.min(BUTT_SELFIE_VIEWS.length - 1, Math.floor(random() * BUTT_SELFIE_VIEWS.length))]}.${NATURAL_ANGLE}`;
    // Feet are taken a quarter to a third of the way round to one side, so they're never dead-on: about 22 to 30 degrees, left or right.
    if (zone === "feet" && !mirror) {
        const degrees = 22 + Math.floor(random() * 9);
        const side = random() < 0.5 ? "left" : "right";
        return selfie
            ? `Camera angle: the phone held a little to the ${side} of the body, so the view is turned about ${degrees} degrees off straight along the legs, the feet seen at a slight angle rather than dead-on.${NATURAL_ANGLE}`
            : `Camera angle: from a position about ${degrees} degrees round to the character's ${side}, the feet seen at a slight angle rather than dead-on.${NATURAL_ANGLE}`;
    }
    if (zone === "butt" || zone === "eyes" || zone === "mouth" || zone === "toes" || (selfie && (zone === "thighs" || zone === "tummy")) || (selfie && mirror)) return "";
    const views = zone === "hands" ? HAND_VIEWS : selfie ? SELFIE_VIEWS : VIEWS;
    return `Camera angle: ${views[Math.min(views.length - 1, Math.floor(random() * views.length))]}.${NATURAL_ANGLE}`;
}

/** The reference is the front of the character, and a model asked for their back copies the front onto it: a neckline,
 *  a bust, a navel. So it is told to turn the camera, and what that leaves out. */
const FROM_BEHIND = "The reference only shows the character from the front, so work in two steps. First, take in the character and "
    + "outfit exactly as the reference shows them. Then move the camera 180 degrees around them in space, to stand directly behind, "
    + "and draw only what that view shows: the back of the character and of every garment. Nothing at the front can be seen from "
    + "there, so no neckline, collar, chest, buttons, zip, front pockets, logo or pattern placed on the front, necklace, choker charm, "
    + "pendant, front lacing or face is drawn, and nothing on the front is mirrored onto the back. A pendant, charm, bow or lacing that "
    + "the reference shows at the front stays at the front, out of sight, and is never moved round to the back: the back shows only what "
    + "that garment would really have there. What wraps round or hangs at the back is shown "
    + "in the same colours: hems, waistbands, ties and bows, back straps and lacing, a tail, hair falling down the back, and the "
    + "back of the skirt, shorts or other lower garment, drawn as the back of that garment would really be cut.";
/** A mirror selfie of the back: the reflection is the picture, the mirror behind them, and the phone in their hand is in it. */
const BUTT_MIRROR: Framing = {
    words: "Framing: a mirror selfie of the character's own back view, the whole picture being their reflection: full length, or from the head down to the knees, "
        + `with the hips and the back of the outfit as the focus. ${REFERENCE} ${FROM_BEHIND} `
        + "They have turned their back to the mirror, or bent forward away from it, so the reflection shows them from behind, at most a cheek and the line "
        + "of the jaw in profile as they glance back; the face itself is not shown. The phone is clearly visible in their hand in the reflection, held up "
        + "toward the mirror or at the hip. Show it as a reflection, with part of the mirror's frame or edge in view so it reads as one.",
    tags: "from behind, back view, facing away, looking back, mirror selfie, reflection, holding phone, ass focus",
    avoid: "face, front view, facing viewer, from front, chest, neckline, navel, necklace, looking at viewer",
};

/** The same, for a selfie: the camera is the phone in their own hand, at an angle the view below gives, not straight behind. */
const FROM_BEHIND_SELFIE = FROM_BEHIND.replace("to stand directly behind,", "to a position behind them, at the angle given below,");
/** Where the phone is when someone takes a picture of their own back: held out to the side, or up over the shoulder. */
export const BUTT_SELFIE_VIEWS = [
    "a three-quarter rear view from behind and to one side, the phone held out at arm's length to that side at about hip height, so the back and one hip are seen at a slight angle",
    "an over-the-shoulder shot, the phone held up behind one shoulder, looking down and back along the back to the waist and hips",
];

/** With the hands behind the back they aren't in the reference at all, so there is nothing there to copy, and a model invents
 *  what they wear (gloves, from a bodysuit's name) unless it's told they're bare. What's worn on them is listed, if anything. */
const HANDS_BEHIND_LOOK = (dressed?: boolean): string => dressed
    ? "The hands aren't visible in the reference: draw on them only what is listed as worn below, and nothing else."
    : "The hands aren't visible in the reference: draw them as plain bare hands in the character's own skin tone, with nothing on them, "
        + "whatever else is worn: no gloves, mittens, wraps, cuffs or bracelets.";
/** How the arms are held behind the back, by the game's pose. The box tie bends them, one hand holding the other forearm; the cuffs
 *  clasp the hands behind, arms down and back; and the elbow touch pulls them further back and straight, the elbows together or
 *  nearly. Any other ("" is any other) keeps the hands together where the reference has them. */
const BEHIND_ARMS: Record<string, { words: string; tags: string }> = {
    BackBoxTie: {
        words: "the upper arms hang down at the sides and the elbows are bent at about 90 degrees, so the two forearms lie one above the other across "
            + "the small of the back as two parallel, horizontal lines, the hand of one holding the other forearm near the wrist. Draw the arms plainly "
            + "and clearly: exactly two arms, each running from its own shoulder through its own bent elbow to its own hand, never crossed in an X, "
            + "merged, tangled or doubled.",
        tags: "holding own arm, bent arms, parallel forearms",
    },
    BackCuffs: {
        words: "the arms hang down and back with the elbows a little apart, and the hands are clasped together at the small of the back.",
        tags: "own hands together, clasped hands",
    },
    BackElbowTouch: {
        words: "the arms are pulled back and straight, the elbows together or nearly touching, and the hands are clasped at the small of the back.",
        tags: "own hands together, straight arms, elbows together",
    },
    "": { words: "keep both hands and wrists together at the small of the back, in the same position and the same way round.", tags: "" },
};
const BEHIND_AVOID = "face, front view, facing viewer, from front, chest, neckline, navel, necklace, full body, feet";

/** A close shot of the eyes or mouth takes in part of the nose, and a model told only about the rest lets it fade into blank skin.
 *  Said in the framing, which stays when the eyes or mouth are covered and the anatomy guard is dropped. */
const NOSE_HOLDS = "It never fades, blurs or melts away into flat skin, and it carries only what the reference shows on it.";
const NOSE_AVOID = "missing nose, faded nose";

/** An eye shot: a band across the face and no more, which a tall picture can't hold, so it's asked for wide. */
const EYES_ONLY = "An extreme macro close-up of the eyes alone, as a wide landscape picture: both eyes and their brows fill it from side "
    + "to side, with just enough skin above, below and beside them to take in the eyeshadow and any markings or makeup there. "
    + "Where nothing covers it, the nose is in the picture too: its bridge runs down from between the brows, between the eyes, with a "
    + "definite shape and soft shading along its sides, until the edge of the frame cuts it off (with its tip and nostrils, if the frame "
    + "reaches that far). " + NOSE_HOLDS + " This is not a portrait or a headshot: no mouth, chin, ears, "
    + "shoulders or whole face show.";
/** Said of both: how a beauty picture of so small a thing is composed and lit. */
const BEAUTY_SHOT = "Composed like a beauty editorial: balanced and centred, on a slight diagonal where the pose tilts, with soft directional "
    + "light from one side, gentle shadow to shape it and a shallow depth of field.";
const EYES_TAGS = "eye focus, extreme close-up, eyes only, nose";
const EYES_AVOID = `portrait, headshot, whole face, full face, mouth, lips, chin, ears, shoulders, upper body, full body, ${NOSE_AVOID}`;

/** A mouth shot is framed as a cosmetics close-up: lips to the edges, and no more of the face. */
const MOUTH_ONLY = "An extreme macro close-up of the mouth alone, as a wide landscape picture: the lips fill most of it, from the base of "
    + "the nose to the chin, with whatever is in, on or over the mouth whole and in view. "
    + "Where nothing covers it, the bottom of the nose shows at the top edge: its tip and nostrils solidly formed and cut off cleanly by "
    + "the frame, with the groove running from there down to the upper lip. " + NOSE_HOLDS + " This is not a portrait or a headshot: no eyes, "
    + "ears, shoulders or whole face show.";
const MOUTH_TAGS = "mouth focus, lips, extreme close-up, nose";
const MOUTH_AVOID = `portrait, headshot, whole face, full face, eyes, ears, shoulders, upper body, full body, ${NOSE_AVOID}`;

/** A toe shot: the front of both feet and no more, asked for wide as the eyes and mouth are. It's worded as a nail-care photo would
 *  be: moderated services refuse one that dwells on the feet. */
const TOES_ONLY = "A close-up for a pedicure advert, as a wide landscape picture: the front of both feet, with the toenails, fills it from "
    + "side to side, with whatever is on them. The rest of each foot runs out of the frame. No ankles, legs, face or body show.";
const TOES_TAGS = "toes, toe focus, foot focus, extreme close-up";
const TOES_AVOID = "full body, whole foot, ankles, shins, legs, lower body, face, head, upper body, torso, looking at viewer";

const ZONES: Record<Exclude<PhotoZone, "body">, { selfie: Framing; other: Framing }> = {
    eyes: {
        selfie: {
            words: `Framing: a self-taken close-up of the character's own eyes. ${REFERENCE} ${EYES_ONLY} ${BEAUTY_SHOT} Drawn without wide-angle stretching.`,
            tags: EYES_TAGS, avoid: EYES_AVOID,
        },
        other: {
            words: `Framing: a close-up photo of the eyes. ${REFERENCE} ${EYES_ONLY} ${BEAUTY_SHOT} Shot in crisp macro detail.`,
            tags: EYES_TAGS, avoid: EYES_AVOID,
        },
    },
    mouth: {
        selfie: {
            words: `Framing: a self-taken close-up of the character's own mouth. ${REFERENCE} ${MOUTH_ONLY} ${BEAUTY_SHOT} Drawn without wide-angle stretching.`,
            tags: MOUTH_TAGS, avoid: MOUTH_AVOID,
        },
        other: {
            words: `Framing: a cosmetics close-up photo of the mouth. ${REFERENCE} ${MOUTH_ONLY} ${BEAUTY_SHOT} Shot in crisp macro detail.`,
            tags: MOUTH_TAGS, avoid: MOUTH_AVOID,
        },
    },
    face: {
        selfie: {
            words: `Framing: a portrait selfie. ${REFERENCE} Head and shoulders only, the face large, sharp and centred, the phone held at `
                + "arm's length and the face drawn without wide-angle stretching. Nothing below the chest is in the frame.",
            tags: "portrait, close-up, face focus, upper body", avoid: "full body, lower body, legs, feet",
        },
        other: {
            words: `Framing: a portrait. ${REFERENCE} Head and shoulders only, the face large, sharp and centred, shot from a natural `
                + "portrait distance without wide-angle distortion. Nothing below the chest is in the frame.",
            tags: "portrait, close-up, face focus, upper body", avoid: "full body, lower body, legs, feet",
        },
    },
    neck: {
        selfie: {
            words: `Framing: a self-taken close shot of the neck. ${REFERENCE} The view is from the phone held out in front of them: the neck `
                + "and collarbone fill the frame, tightly cropped: the top edge is at the lips or chin, so the face is mostly out of frame, and "
                + "the bottom edge is the tops of the breasts, no lower. The neck is the subject, not the chest.",
            tags: "neck focus, close-up, collarbone, head out of frame", avoid: "face, full body, legs, feet, torso, midriff, navel, full chest, cleavage focus, looking at viewer",
        },
        other: {
            words: `Framing: a close photo of the neck. ${REFERENCE} The neck and collarbone fill the frame, tightly cropped: the top edge `
                + "is at the lips or chin, so the face is mostly out of frame, and the bottom edge is the tops of the breasts, no lower. The neck is "
                + "the subject, not the chest.",
            tags: "neck focus, close-up, collarbone, head out of frame", avoid: "face, full body, legs, feet, torso, midriff, navel, full chest, cleavage focus",
        },
    },
    torso: {
        selfie: {
            words: `Framing: a self-taken close shot of the chest. ${REFERENCE} Centred on the bust, from the collarbone to the ribs, `
                + "exactly as dressed, seen as the phone sees it held in front of them. The head is out of frame, cropped above the "
                + "chin, and so are the legs and the rest of the body: the focus is the bust and what covers it, and the face is not shown.",
            tags: "breast focus, cropped torso, head out of frame, close-up, upper body", avoid: "face, full body, legs, feet, looking at viewer",
        },
        other: {
            words: `Framing: a close photo of the chest. ${REFERENCE} Centred on the bust, from the collarbone to the ribs, exactly as `
                + "dressed. The head is out of frame, cropped above the chin, and so are the legs and the rest of the body: the focus "
                + "is the bust and what covers it, and the face is not shown.",
            tags: "breast focus, cropped torso, head out of frame, close-up, upper body", avoid: "face, full body, legs, feet",
        },
    },
    tummy: {
        selfie: {
            words: `Framing: a self-taken close shot of the middle of the torso, the waist. ${REFERENCE} Centred on the waist, from just below the bust to the hips, `
                + "exactly as dressed, seen as the phone sees it held out in front of them and pointing down a little. The head is out of "
                + "frame, cropped above the chest, and so are the legs: the focus is the waist and whatever covers it, and the face is not shown.",
            tags: "waist focus, cropped torso, head out of frame, close-up, pov", avoid: "face, full body, legs, feet, looking at viewer, breast focus",
        },
        other: {
            words: `Framing: a close photo of the middle of the torso, the waist. ${REFERENCE} Centred on the waist, from just below the bust to the hips, exactly as dressed. `
                + "The head is out of frame, cropped above the chest, and so are the legs: the focus is the waist and whatever covers it, "
                + "and the face is not shown.",
            tags: "waist focus, cropped torso, head out of frame, close-up", avoid: "face, full body, legs, feet, breast focus",
        },
    },
    butt: {
        selfie: {
            words: `Framing: a self-taken close shot of their own back view, from just above the waist to the upper thighs: the lower back, hips and the back of the outfit. ${REFERENCE} ${FROM_BEHIND_SELFIE} `
                + "They have turned their back toward the lens and are taking it themselves, so the camera is the phone in their own outstretched hand, "
                + "seeing their back from a natural selfie angle rather than straight behind. "
                + "The head is out of frame, cropped above the shoulder blades, and so are the legs below the thighs: the focus is the back "
                + "of the outfit, and the face is not shown.",
            tags: "from behind, back view, facing away, ass focus, pov, cropped torso, head out of frame, close-up", avoid: BEHIND_AVOID + ", looking at viewer",
        },
        other: {
            words: `Framing: a close photo of the character from behind, from just above the waist to the upper thighs: the lower back, hips and the back of the outfit. ${REFERENCE} ${FROM_BEHIND} `
                + "The head is out of frame, cropped above the shoulder blades, and so are the legs below the thighs: the focus is the back "
                + "of the outfit, and the face is not shown.",
            tags: "from behind, back view, facing away, ass focus, cropped torso, head out of frame, close-up", avoid: BEHIND_AVOID,
        },
    },
    thighs: {
        selfie: {
            words: `Framing: a self-taken close shot of their own thighs. ${REFERENCE} The view is first-person, from the phone held at `
                + "their own eye level and pointing down, seen from the front: the thighs fill the frame from the hips or hem to the "
                + "knees, exactly as dressed, with stockings, garters, straps and skirt hem as shown. The head, torso and feet are out "
                + "of frame and the face is not shown.",
            tags: "pov, thigh focus, thighs, lower body, from above, head out of frame", avoid: "face, full body, feet, back view, from behind, looking at viewer",
        },
        other: {
            words: `Framing: a close photo of the character's thighs. ${REFERENCE} From the hips or hem to the knees, `
                + "exactly as dressed, with stockings, garters, straps and skirt hem as shown. The head, torso and feet are out of "
                + "frame and the face is not shown.",
            tags: "thigh focus, thighs, lower body, head out of frame", avoid: "face, full body, feet, back view, from behind",
        },
    },
    feet: {
        selfie: {
            words: `Framing: a picture of the character's own feet, taken by them. ${REFERENCE} ${FEET_REFERENCE} The view is first-person, from the phone `
                + "held in one hand above them and pointing down, looking along their own body at their own legs: the pose below is one they "
                + "can hold while doing that, never one that needs a second pair of hands or a view from outside. No other person's body is in "
                + "the frame. The shot holds feet, ankles, shins, the floor and perhaps a dress hem, with no face: any of the rest of the body "
                + "that reaches the edge of the frame is cropped by it, still attached to the legs.",
            tags: "pov, foot focus, feet, from above, close-up, lower body, head out of frame", avoid: "full body, face, head, upper body, torso, looking at viewer",
        },
        other: {
            words: `Framing: a close photo of the character's feet. ${REFERENCE} ${FEET_REFERENCE} Taken from a low angle a step or two away, the feet and ankles `
                + "fill the frame with the lower legs rising behind them, and the floor around. The shot holds feet, ankles, shins and "
                + "the floor, with no face: any of the rest of the body that reaches the edge of the frame is cropped by it, still attached to the legs.",
            tags: "foot focus, feet, close-up, from below, lower body, head out of frame", avoid: "full body, face, head, upper body, torso, looking at viewer",
        },
    },
    toes: {
        selfie: {
            words: `Framing: a self-taken close-up of the character's own toes. ${REFERENCE} ${TOES_ONLY} Seen from above, looking down. ${BEAUTY_SHOT} Drawn without wide-angle stretching.`,
            tags: `pov, from above, ${TOES_TAGS}`, avoid: TOES_AVOID,
        },
        other: {
            words: `Framing: a close-up photo of the toes. ${REFERENCE} ${TOES_ONLY} Taken from low down, level with the feet. ${BEAUTY_SHOT} Shot in crisp detail.`,
            tags: TOES_TAGS, avoid: TOES_AVOID,
        },
    },
    hands: {
        selfie: {
            words: `Framing: a picture of the character's own hand, as if showing off their nails, taken by them. ${REFERENCE} The view is `
                + "first-person, from the phone: one hand is held out toward the lens and fills the frame, sharp and close, with the nails "
                + "turned toward the camera and the fingers, nails and any rings or bracelets in clear focus, and a little of the forearm. "
                + "The character is not in the picture: no face, hair, shoulders or body appears anywhere in the frame, not even blurred in "
                + "the background. Behind the hand is only the room, softly out of focus.",
            tags: "pov, hand focus, close-up, fingers, nails, solo focus, no humans in background", avoid: "face, head, hair, shoulders, upper body, torso, full body, person in background, looking at viewer, multiple girls, 2girls",
        },
        other: {
            words: `Framing: a close photo of the character's hand, showing off the nails. ${REFERENCE} One hand fills the frame, sharp and `
                + "close, with the fingers, nails and any rings or bracelets in clear focus, and a little of the forearm. The character is "
                + "not otherwise in the picture: no face, hair, shoulders or body appears anywhere in the frame, not even blurred in the "
                + "background. Behind the hand is only the room, softly out of focus.",
            tags: "hand focus, close-up, fingers, nails, solo focus, no humans in background", avoid: "face, head, hair, shoulders, upper body, torso, full body, person in background, multiple girls, 2girls",
        },
    },
};

/** What the reference's stiff pose is said to be doing, by what the shot shows, and an example of it: a hand has no stance to copy. */
const REPLACED: Partial<Record<PhotoZone, string>> = {
    hands: "hand and arm are doing, such as hanging straight at the side", neck: "head and neck are doing, such as facing stiffly straight ahead",
    eyes: "eyes are doing, such as a blank, straight stare", mouth: "mouth is doing, such as a flat, blank line",
    tummy: "torso and arms are doing, such as arms held out from the sides", butt: "stance and arms are doing, such as a wide, straight stance",
    thighs: "legs are doing, such as a wide, straight stance", feet: "legs and feet are doing, such as a wide, straight stance",
    toes: "feet and toes are doing, such as pointing stiffly downward",
};

/** How to frame a photo: of a part of the character, taken by them or by someone else, with the part held as `part` if it
 *  has a pose. A whole-body photo of someone else needs no words, but a selfie of the whole body is framed from the knees up. */
export function framingFor(zone: PhotoZone, selfie: boolean, part?: PartPose, worn: { blind?: boolean; shod?: boolean; shoes?: boolean; warmers?: boolean; sleeves?: boolean; mirror?: boolean; look?: Look; waist?: Waist; handsBehind?: boolean; armsPose?: string; handsDressed?: boolean; hogtied?: boolean; gagged?: boolean; closed?: boolean } = {}): Framing {
    if (zone === "body")
        return selfie ? { words: SELFIE_FRAMING, tags: "cowboy shot", avoid: "full body" } : { words: "", tags: "", avoid: "" };
    const base = zone === "butt" && selfie && worn.mirror ? BUTT_MIRROR : ZONES[zone][selfie ? "selfie" : "other"];
    const framing = { ...base };
    // How it's held, straight after the framing and ahead of the details: it replaces the reference's pose outright.
    if (part?.angle) {
        framing.words += ` Angle the shot: ${part.words}. The angle is all this changes: the expression stays as described.`;
        framing.tags = `${framing.tags}, ${part.tags}`;
    } else if (part) {
        const what = zone === "feet" ? "Pose the feet and legs" : zone === "thighs" ? "Pose the legs" : zone === "tummy" ? "Pose the torso and arms" : zone === "butt" ? "Pose the body, seen from behind" : zone === "neck" ? "Pose the head and neck" : zone === "mouth" ? "Pose the mouth" : zone === "eyes" ? "Pose the eyes" : zone === "toes" ? "Pose the toes" : "Pose the hand";
        // A shoe has no toes to point or curl: it's the shoe that points.
        const shoed = (zone === "feet" || zone === "toes") && worn.shod;
        const words = shoed ? part.words.replace(/\btoes\b/g, "shoe tips") : part.words;
        const tags = shoed ? part.tags.split(", ").filter(tag => !/\btoes\b/.test(tag)).join(", ") : part.tags;
        framing.words += ` ${what}: ${words}. This pose replaces the reference's pose entirely: whatever the reference's ${REPLACED[zone] ?? "legs, feet, arms and hands are doing, such as a wide, straight stance"}, the picture must not copy it, and must show this pose instead.`;
        framing.tags = `${framing.tags}, ${tags}`;
        if (zone === "feet" && selfie && part.posture) framing.words += part.posture === "standing" ? FEET_VIEWPOINT.standing : FEET_VIEWPOINT.sitting;
    }
    // They're taking it, so the arm holding the phone is partly in the picture, at its edge: except looking down at their own legs,
    // where it's behind the phone, and a picture of one hand, which is taken with the other.
    if (selfie && zone === "hands") framing.words += " The other hand holds the phone, out of frame: only the one hand is in the picture.";
    else if (selfie && (zone === "feet" || zone === "thighs")) framing.words += " The arm holding the phone is behind it, out of frame.";
    // Cropped to the head or closer, an arm in the picture would only pull the framing back to fit it.
    else if (selfie && (zone === "mouth" || zone === "eyes" || zone === "toes")) framing.words += " The phone and the arm holding it are out of frame.";
    else if (selfie) framing.words += worn.mirror
        ? zone === "butt" ? "" : " Their arm holding the phone is partly in the frame."
        : zone === "butt"
            // Reaching "into the frame" there gets a giant arm across the picture: it stays at the edge, and in scale.
            ? " The arm holding the phone is mostly out of frame: at most the upper arm or elbow enters at the very edge, in ordinary scale for the rest of "
                + "them (never enlarged by being near the lens), joined to the shoulder and in the same skin, with a sleeve only if the reference's outfit "
                + "has one; the phone itself is out of sight."
            : " Their arm, the one holding the phone, reaches into the edge of the frame and is partly visible; the phone itself stays out of sight. "
            + "It is a real arm, joined to the shoulder and in the same skin as the rest of them, with a sleeve only if the reference's "
            + "outfit has one: bare skin for a strapless or sleeveless garment.";
    // Framing is all this does: what's on the feet or hands stays as it is.
    if (zone === "feet") {
        if (part?.sole && !worn.shod) framing.words += " The sole faces the lens, sharp and in focus, the toes and toenails above it, painted nails clearly visible if they are painted in the reference.";
        else if (part?.sole && worn.shoes) framing.words += " The sole of the shoe and its heel face the lens, with the shoe's detail sharp.";
        else if (part?.sole && worn.shod && !worn.shoes) framing.words += " The sole of the sock or stocking faces the lens, its fabric, weave and any pattern sharp, the toes showing only as shapes under it.";
        else if (worn.shoes) framing.words += " The shoes are the subject: their design, material, straps, laces, buckles and heel are in sharp detail.";
        else if (worn.shod && !worn.shoes) framing.words += " The legwear is shown off: the fabric, its colour, pattern and trim in sharp detail, hugging the foot and the shape of the toes.";
        else if (!worn.shod) framing.words += worn.look === "female"
            ? " The bare feet are shown off: toenails clearly visible (painted ones in sharp focus), with a gentle natural arch."
            : " The bare feet are shown off: the toes and toenails in clear focus.";
        framing.words += " Whatever is on the feet in the reference stays on them exactly as shown, whether shoes, heels, boots, socks, "
            + "stockings, anklets or nothing: never draw bare feet through footwear.";
        // Toes are only for bare feet: a model draws them through a shoe or a sock unless told the footwear covers them.
        const anatomy = legAnatomy(selfie, part);
        framing.words += worn.shod && !worn.warmers
            ? anatomy.replace("with five toes where bare, and stockings, straps and shoes run", "and stockings, straps and shoes run").replace(" The big toe of a bare foot is on its inner side.", "")
            : anatomy;
        framing.words += " Both feet are a matched pair, the same size and shape: the nearer one may look only slightly larger from perspective, "
            + "never much bigger than the other, and each is in proportion to its own leg.";
        if (worn.shoes) framing.words += " The feet are inside their shoes: each shoe's upper covers the toes and the top of the foot, so no toes, toenails or bare skin of the foot show "
            + "through, above or beside it, unless the shoe is visibly open-toed or strappy in the reference. The toe shape is the shoe's own (pointed, round or square), not the foot's.";
        else if (worn.warmers) framing.words += " The warmers on their legs are plain loose knit tubes, slouching around the ankle and hanging down over the heel "
            + "and the back of the foot, so the heel is covered. Only the toes and a little of the front of the foot peek out below the hem, "
            + "exactly as in the reference. The warmers are the whole of it: nothing extra is drawn under or below them, so no stirrup, strap, band, "
            + "toe loop, heel cup, sock or second layer of any colour, and no covering over the toes.";
        else if (worn.shod) framing.words += " The feet are in their socks or stockings: the fabric covers the toes and the foot, so no bare toes or toenails show, "
            + "only the faint shape of the toes under the fabric, and only where it is sheer.";
        else if (worn.sleeves) framing.words += " The sheer chiffon leg sleeves are very light, nearly see-through, with the skin or any clothing under them visible through the fabric, not leggings or thick opaque tights, its fit as in the reference, and end at the ankle bone: below them the foot is entirely bare, the heel, the sole, the top of the foot "
            + "and every toe, with nothing drawn over it, so no sock, stocking, stirrup or strap.";
        framing.avoid += ", bad feet, deformed feet, extra toes, missing toes, fused toes, extra legs, malformed legs, short legs, disembodied legs, detached legs, missing torso, floating limbs, mismatched feet, one big foot, huge foot, different sized feet";
        if (worn.warmers) framing.avoid += ", stirrup leggings, footless tights, foot strap, toe loop, black band under the foot, heel strap, extra legwear";
        if (worn.sleeves && !worn.shod) framing.avoid += ", leggings, opaque tights, tight fabric, socks, covered feet, stockings over the feet, stirrup leggings, foot strap, toe loop, extra legwear";
        // Warmers leave the toes out, so the no-toes terms are only for feet that are covered.
        if (worn.shod && !worn.warmers) framing.avoid += ", visible toes, toenails, toes through shoes, bare toes";
        if (worn.shod && !worn.warmers) framing.avoid += ", bare feet, barefoot, toes";
    } else if (zone === "toes") {
        // A shoe's name doesn't say whether it's open, so the reference decides.
        if (worn.shoes) framing.words += " The shoes are the subject: the toe end of each, its material, stitching and finish in sharp detail. Where "
            + "the reference shows the shoe open or strappy, draw the toes it shows. Where it's closed, draw only the shoe.";
        else if (worn.shod) framing.words += " The toes are inside their socks or stockings: the fabric, its colour, weave and any pattern are in sharp "
            + "detail, and the toes show only as shapes under it, with no bare toes or toenails.";
        else framing.words += " The subject is the pedicure: the toenails, painted or plain exactly as the reference has them, in sharp focus.";
        framing.words += " Whatever is on the feet in the reference stays on them exactly as shown.";
        framing.words += worn.shod
            ? " Anatomy for this shot: two feet, a matched pair with left and right the right way round, each running on out of the frame."
            : " Anatomy for this shot: two feet, left and right the right way round, each with five toes, the big toe on its inner side, and "
                + "each running on out of the frame.";
        framing.avoid += ", bad feet, deformed feet, extra toes, missing toes, fused toes, long toes, fingers, hands, mismatched feet";
        // The tags for toes would draw them through a shoe or sock. An open shoe may well show them bare, so only socks rule that out.
        if (worn.shod) {
            framing.tags = framing.tags.replace("toes, toe focus, ", "");
            framing.avoid += worn.shoes ? ", toes through shoes" : ", visible toes, toenails, toes through shoes, bare toes, bare feet, barefoot";
        }
    } else if (zone === "eyes") {
        framing.words += worn.blind
            ? " The eyes are covered: what covers them is the subject, in sharp detail exactly as the reference has it, and no eyes are drawn through or over it."
            : worn.closed
            ? " The eyes are closed: the lids, lashes, brows and any glasses are the subject, in sharp detail, and no iris or pupil shows."
            : " The eyes are the subject: the iris colours and their patterns, the pupils, the catchlights, the lashes, lids and brows, and any "
                + "glasses, in sharp detail, exactly as the reference has them.";
        // Often a few pixels of the reference, and a model asked for smooth skin would wipe them.
        framing.words += " Eyeshadow, eyeliner and any face paint, markings, freckles or other makeup in the frame are part of the picture: "
            + "draw every one in the reference's colour, shape and place, and leave none out.";
    } else if (zone === "mouth") {
        framing.words += worn.gagged
            ? " Whatever is in or over the mouth is the subject: draw it exactly as the reference has it, in its own shape, material, colour and fit, with its straps."
            : " The mouth is the subject: the shape of the lips, the lipstick's colour and finish, the teeth where they show, and any lip piercings "
                + "or markings around the mouth, exactly as the reference has them.";
    } else if (zone === "neck") {
        framing.words += " What is worn on the neck (collar, choker, necklace, pendant, scarf, ribbon) is the focus, sitting naturally against the skin. A pendant, amulet or tag on a collar hangs from the collar itself, in front of it, never as a separate necklace under it.";
        framing.avoid += ", long neck, deformed neck, extra neck, bad collarbone";
    } else if (zone === "tummy") {
        const waist = worn.waist ?? "bare";
        // The reference is the character as the player posed them, so a hand or arm may be in front of the waist in it. That's allowed.
        const HANDS = "Hands and arms may be in view, as the pose has them. If the reference has one in front of the waist, it only hides it there: "
            + "draw what is beneath continuing around it, as it would be without the hand. ";
        const ANATOMY = HANDS + "Anatomy for this shot: one torso in natural, symmetrical proportion with a natural waist and hips, and any arm or hand in view having five fingers and belonging to the character.";
        // A raised arm takes the top up with it: the hem rides up as it really would, so what the reference covers may show a little,
        // and the frame reaches up to the underarms and the base of the arm.
        const raised = !!part?.raises;
        if (raised) {
            framing.words += " The frame reaches up far enough to take in the underarms and the base of each raised arm at its upper edge, "
                + "the arm leaving the frame above. Raising the arm lifts the top with it, as it really would, so its hem may ride up and show "
                + "a little of the waist beneath: draw that as the movement naturally would, and no more.";
            framing.tags += ", armpits, arms up";
        }
        if (waist === "covered") {
            // Said as what IS there, in garments: a model told what not to show (a navel, a bare midriff) draws it.
            framing.words += raised
                ? " The garments listed below hang over the waist, down to the waistband or hem, with their seams, folds and fastenings. " + ANATOMY
                : " The reference has the waist covered: the garments listed below run unbroken over the whole of it, down to the waistband "
                    + "or hem, so only fabric is drawn there, with its seams, folds, hems and fastenings, and no skin shows between top and bottom. "
                    + "Never lift, shorten or open a garment. " + ANATOMY;
            framing.avoid += raised ? ", bad anatomy, long torso" : ", bare midriff, exposed stomach, navel, lifted shirt, crop top, bad anatomy, long torso";
        } else if (waist === "reference") {
            framing.words += raised
                ? " Show the waist as the reference does: what covers it there stays on and in place, and any skin the reference shows there "
                    + "stays as shown. " + ANATOMY
                : " Show the waist exactly as the reference does, no more and no less covered: what covers it there stays on, at its full "
                    + "length and in place, and any skin the reference shows there stays as shown. Never lift, shorten, open or remove a garment. " + ANATOMY;
            framing.avoid += ", bad anatomy, long torso";
        } else {
            // Not told it's bare: what is there, covered or not, is for the reference to say.
            framing.words += " Show the waist exactly as the reference does: whatever it shows there, covered or bare, stays as shown. " + ANATOMY;
            framing.avoid += ", bad anatomy, long torso";
        }
    } else if (zone === "butt") {
        framing.words += " Anatomy for this shot: one back in natural, symmetrical proportion, a smooth waist curve "
            + "into the hips and two thighs running unbroken below them, with left and right the right way round for a view from behind. "
            + "Nothing from the front shows through or at the sides. Any arm or hand in view has five fingers and belongs to the character.";
        framing.avoid += ", extra legs, bad anatomy, long torso, deformed hips, front view";
        // Their hands are behind them in the reference, so from this side they're in the picture, at the small of the back.
        if (worn.hogtied) {
            // Lying on their front, the back faces up: the camera goes above them, not behind.
            framing.words = framing.words
                .replace("close photo of the character from behind", "close photo of the character from above")
                .replace("to stand directly behind,", "to stand directly over them, high above, looking straight down at their back,");
            framing.words += " The character lies face down with the knees bent and the feet raised behind them, and their hands rest together "
                + "at the small of the back, exactly as in the reference. Seen from above, the picture shows the lower back and hips with the hands "
                + "and wrists at the small of the back. " + HANDS_BEHIND_LOOK(worn.handsDressed) + " Each hand has five fingers and joins its own wrist.";
            framing.words = framing.words.replace("for a view from behind", "for a view from above");
            framing.tags = framing.tags.replace("from behind, back view, facing away", "from above, high angle, looking down, back view, facing away") + ", lying on stomach, hands behind back";
            framing.avoid += ", from behind, eye level, from below, standing, arms at sides, hidden hands, missing hands";
        } else if (worn.handsBehind) {
            const arms = BEHIND_ARMS[worn.armsPose ?? ""] ?? BEHIND_ARMS[""];
            framing.words += ` The character's hands are held behind their back, as the reference shows, so they are in this view: ${arms.words} `
                + HANDS_BEHIND_LOOK(worn.handsDressed) + " Each hand has five fingers and joins its own wrist.";
            framing.tags += `, hands behind back${arms.tags ? `, ${arms.tags}` : ""}`;
            framing.avoid += ", arms at sides, hidden hands, missing hands, extra arms, fused arms, tangled arms, merged limbs, extra hands";
        }
    } else if (zone === "thighs") {
        framing.words += " Anatomy for this shot: exactly two legs, each one continuous thigh into knee, with the hips or hem joining them "
            + "correctly. " + (selfie ? "The downward view foreshortens them, but they " : "They ") + "stay in natural, slim proportion, not widened or shortened, and "
            + "left and right are the right way round. Stockings, straps and hems run continuously across the skin.";
        framing.avoid += ", extra legs, malformed legs, short legs, fused legs";
    } else if (zone === "hands") {
        framing.words += " Gloves, rings, bracelets and nails stay exactly as shown." + HAND_ANATOMY
            + " The hand is posed as named, clear of the body: it is not hanging at the character's side or resting on their thigh, "
            + "which the reference only shows because it is a stiff standing figure.";
        // Not "clothing": gloves and cuffs are clothing, and the list below may ask for them.
        framing.avoid += ", bad hands, extra fingers, missing fingers, fused fingers, mutated hands, thighs, lap, legs, trousers";
    }
    // The chest of someone who isn't a woman is a chest, not a bust.
    if (zone === "torso" && worn.look !== "female") {
        framing.words = framing.words.replace(/\bbust\b/g, "chest");
        framing.tags = framing.tags.replace("breast focus", "chest focus");
    }
    // What makes the part look good, for this kind of character.
    const aesthetic = aestheticFor(zone, worn.look ?? "neutral", worn.shod, worn.waist, zone === "mouth" ? worn.gagged : worn.blind || worn.closed);
    framing.words += aesthetic.words;
    framing.tags += aesthetic.tags;
    framing.avoid += aesthetic.avoid;
    return framing;
}

/** What Take Photo offers on each part: the name of the activity and its labels, and the places it can be clicked. Every
 *  emote says the same thing the same way, "snaps a photo of Sin's tummy", only the part differs. */
export const ZONE_ACTIVITIES: { zone: Exclude<PhotoZone, "body">; name: string; groups: string[]; label: string; selfLabel: string; action: string; selfAction: string }[] = [
    {
        zone: "eyes", name: "TakeEyePhoto", groups: ["ItemHead"], label: "Take Eye Photo", selfLabel: "Take Eye Selfie",
        action: "SourceCharacter snaps a photo of TargetCharacter's eyes.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own eyes.",
    },
    {
        zone: "mouth", name: "TakeMouthPhoto", groups: ["ItemMouth"], label: "Take Mouth Photo", selfLabel: "Take Mouth Selfie",
        action: "SourceCharacter snaps a photo of TargetCharacter's mouth.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own mouth.",
    },
    {
        zone: "face", name: "TakePortrait", groups: ["ItemNose", "ItemHood"], label: "Take Portrait", selfLabel: "Take Portrait Selfie",
        action: "SourceCharacter snaps a photo of TargetCharacter's face.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own face.",
    },
    {
        zone: "neck", name: "TakeNeckPhoto", groups: ["ItemNeck"], label: "Take Neck Photo", selfLabel: "Take Neck Selfie",
        action: "SourceCharacter snaps a photo of TargetCharacter's neck.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own neck.",
    },
    {
        zone: "torso", name: "TakeChestPhoto", groups: ["ItemBreast", "ItemTorso", "ItemTorso2", "ItemNipples", "ItemNipplesPiercings"], label: "Take Chest Photo", selfLabel: "Take Chest Selfie",
        action: "SourceCharacter snaps a photo of TargetCharacter's chest.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own chest.",
    },
    {
        zone: "tummy", name: "TakeTummyPic", groups: ["ItemPelvis"], label: "Take Tummy Pic", selfLabel: "Take Tummy Pic",
        action: "SourceCharacter snaps a photo of TargetCharacter's tummy.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own tummy.",
    },
    {
        zone: "butt", name: "TakeButtPic", groups: ["ItemButt"], label: "Take Booty Pic", selfLabel: "Take Booty Pic",
        action: "SourceCharacter snaps a photo of TargetCharacter's butt.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own butt.",
    },
    {
        zone: "thighs", name: "TakeThighPhoto", groups: ["ItemLegs"], label: "Take Thigh Photo", selfLabel: "Take Thigh Selfie",
        action: "SourceCharacter snaps a photo of TargetCharacter's thighs.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own thighs.",
    },
    {
        zone: "feet", name: "TakeFootPic", groups: ["ItemFeet", "ItemBoots"], label: "Take Foot Pic", selfLabel: "Take Foot Pic",
        action: "SourceCharacter snaps a photo of TargetCharacter's feet.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own feet.",
    },
    {
        zone: "toes", name: "TakeToePic", groups: ["ItemBoots"], label: "Take Toe Pic", selfLabel: "Take Toe Pic",
        action: "SourceCharacter snaps a photo of TargetCharacter's toes.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own toes.",
    },
    {
        zone: "hands", name: "TakeHandPic", groups: ["ItemHands"], label: "Take Hand Pic", selfLabel: "Take Hand Pic",
        action: "SourceCharacter snaps a photo of TargetCharacter's hand.", selfAction: "SourceCharacter snaps a photo of PronounPossessive own hand.",
    },
];

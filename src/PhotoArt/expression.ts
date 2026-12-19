// The face they're pulling: what their eyes, brows, mouth and blush are doing, and any tears or drool, in words and as tags. It's read from the
// parts as they're drawn, which every client has for everyone. BC's ActiveExpression only holds what was picked in the
// expression menu, mostly your own.

import type { PhotoZone } from "./framing";

/** The parts that carry an expression. Eyes and Eyes2 are one eye each. The emoticon is a bubble over the head rather than
 *  anything on the face, so it isn't one. */
export const EXPRESSION_SLOTS = ["Eyes", "Eyes2", "Eyebrows", "Mouth", "Blush", "Fluids"];

/** `rolled` eyes aren't said next to anything `heated`: see faceShown. */
interface Said { words: string; tags: string; rolled?: boolean; heated?: boolean }
const said = (words: string, tags: string): Said => ({ words, tags });
const rolled = (words: string, tags: string): Said => ({ words, tags, rolled: true });
const heated = (words: string, tags: string): Said => ({ words, tags, heated: true });

/** Expressions by the game's name for them. One that isn't here says nothing, and the picture is posed as though none were
 *  set: that goes for the horny eyes, which are left out on purpose. */
const HEARTS = said("heart-shaped pupils", "heart-shaped pupils");
const EYES: Partial<Record<string, Said>> = {
    Closed: said("eyes closed", "closed eyes"),
    Dazed: said("dazed, heavy-lidded eyes", "half-closed eyes, dazed"),
    Shy: said("shy eyes", "shy"),
    Sad: said("sad eyes", "sad"),
    Angry: said("angry, narrowed eyes", "angry, narrowed eyes"),
    Surprised: said("eyes wide in surprise", "surprised, wide-eyed"),
    Scared: said("wide, frightened eyes", "scared, wide-eyed"),
    Dizzy: said("dizzy, unfocused eyes", "dizzy"),
    Daydream: said("dreamy, faraway eyes", "daydreaming"),
    ShylyHappy: said("shy, happy eyes", "shy, happy"),
    Heart: HEARTS,
    HeartPink: HEARTS,
    LewdHeart: HEARTS,
    LewdHeartPink: HEARTS,
    // The game calls these lewd, but what it draws is the eyes rolled up, and rolled right back.
    Lewd: rolled("eyes rolled upward", "rolling eyes"),
    VeryLewd: rolled("eyes rolled far back, mostly the whites showing", "rolled back eyes"),
};
const BROWS: Partial<Record<string, Said>> = {
    Raised: said("raised eyebrows", "raised eyebrows"),
    Lowered: said("lowered eyebrows", "lowered eyebrows"),
    OneRaised: said("one eyebrow raised", "raised eyebrow"),
    Harsh: said("sharp, stern brows", "v-shaped eyebrows"),
    Angry: said("angrily knitted brows", "furrowed brow"),
    Soft: said("soft, relaxed brows", ""),
};
const MOUTH: Partial<Record<string, Said>> = {
    Frown: said("a frown", "frown"),
    Sad: said("a sad, downturned mouth", "sad, frown"),
    Pained: said("a pained grimace", "grimace"),
    Angry: said("an angry, tense mouth", "angry"),
    HalfOpen: said("lips slightly parted", "parted lips"),
    Open: said("mouth open", "open mouth"),
    TonguePinch: said("the tip of the tongue peeking out between the lips", "tongue out"),
    // The game's names for these two say more than they draw: one is only the tongue stuck out, the other only a wider
    // open mouth than Open.
    Ahegao: heated("sticking their tongue out, down over the lower lip", "tongue out, open mouth"),
    Moan: heated("mouth wide open", "open mouth, wide open mouth"),
    LipBite: said("clearly biting the lower lip: the upper front teeth press visibly into it, so the lip is pulled in under the teeth and the teeth show", "lip biting, biting own lip, teeth on lower lip"),
    Happy: said("a happy smile", "smile"),
    Devious: said("a sly, devious smile", "smug"),
    Laughing: said("laughing", "laughing, open mouth"),
    Grin: said("a wide grin", "grin"),
    Smirk: said("a smirk", "smirk"),
    Pout: said("a pout", "pout"),
};
const BLUSH: Partial<Record<string, Said>> = {
    Low: said("a light blush", "light blush"),
    Medium: said("a blush", "blush"),
    High: heated("a deep blush", "blush"),
    VeryHigh: heated("a very deep blush", "deep blush"),
    Extreme: heated("an intense blush over the whole face", "full-face blush"),
    ShortBreath: heated("flushed cheeks", "blush"),
    Dread: said("a drained face, darkly shaded with dread", "shaded face"),
};

// Tears and drool, as strong as the game draws them. Drool is placed by the chin and never by the mouth, so it reads true
// with a gag in.
const TEARS = {
    Low: said("tears at the corners of the eyes, a single teardrop on each cheek", "tears, teardrop"),
    Medium: said("teary eyes, with beads of tears around them and on the cheeks", "tears, teardrop"),
    High: said("crying hard, tears streaming down both cheeks", "crying, streaming tears"),
};
const DROOL = {
    Low: heated("a thin trickle of drool at one side of the chin", "drooling"),
    Medium: heated("drool dripping in a few strands down the chin", "drooling, saliva"),
    High: heated("heavy strings of drool dripping from the chin", "drooling, saliva, saliva trail"),
    Sides: heated("thin strands of drool running down beside the chin", "drooling, saliva"),
    Messy: heated("messy drool spread over the chin and running down from it", "drooling, saliva"),
};
/** The game's one name for what's on the face of each: both together are its tears and its drool layered. */
const FLUIDS: Partial<Record<string, { tears?: Said; drool?: Said }>> = {
    TearsLow: { tears: TEARS.Low },
    TearsMedium: { tears: TEARS.Medium },
    TearsHigh: { tears: TEARS.High },
    DroolLow: { drool: DROOL.Low },
    DroolMedium: { drool: DROOL.Medium },
    DroolHigh: { drool: DROOL.High },
    DroolSides: { drool: DROOL.Sides },
    DroolMessy: { drool: DROOL.Messy },
    DroolTearsLow: { tears: TEARS.Low, drool: DROOL.Low },
    DroolTearsMedium: { tears: TEARS.Medium, drool: DROOL.Medium },
    DroolTearsHigh: { tears: TEARS.High, drool: DROOL.High },
    DroolTearsMessy: { tears: TEARS.Medium, drool: DROOL.Messy },
    DroolTearsSides: { tears: TEARS.Low, drool: DROOL.Sides },
};

/** Each part's expression, where one is set and can be said. */
export interface Face {
    eyes?: Said;
    brows?: Said;
    mouth?: Said;
    blush?: Said;
    tears?: Said;
    drool?: Said;
    /** Both eyes shut, so their colour isn't in the picture and they look at nothing. */
    closed: boolean;
}

/** The face as drawn, from the parts that show. */
export function faceOf(showing: Item[]): Face {
    const set = (slot: string): string => showing.find(item => item.Asset.Group.Name === slot)?.Property?.Expression ?? "";
    const left = set("Eyes");
    const right = showing.some(item => item.Asset.Group.Name === "Eyes2") ? set("Eyes2") : left;
    const closed = left === "Closed" && right === "Closed";
    const wink = !closed && (left === "Closed" || right === "Closed");
    const open = [...new Set([left, right].filter(name => name !== "Closed").map(name => EYES[name]).filter((eye): eye is Said => !!eye))];
    const eyes: Said | undefined = closed ? EYES.Closed
        : wink ? said(["winking, one eye closed", ...open.map(eye => eye.words)].join(", "), ["wink, one eye closed", ...open.map(eye => eye.tags)].join(", "))
            : open.length ? said(open.map(eye => eye.words).join(", "), open.map(eye => eye.tags).join(", ")) : undefined;
    if (eyes && open.some(eye => eye.rolled)) eyes.rolled = true;
    return { eyes, brows: BROWS[set("Eyebrows")], mouth: MOUTH[set("Mouth")], blush: BLUSH[set("Blush")], ...FLUIDS[set("Fluids")], closed };
}

/** What of the face a kind of shot shows. A part named out of frame gets drawn into it. */
const SHOWN: Partial<Record<PhotoZone, (keyof Omit<Face, "closed">)[]>> = {
    body: ["eyes", "brows", "mouth", "blush", "tears", "drool"],
    face: ["eyes", "brows", "mouth", "blush", "tears", "drool"],
    eyes: ["eyes", "brows", "blush", "tears"],
    mouth: ["mouth", "blush", "drool"],
};

/** The face cut down to what this shot shows of it, without what's covered over. A mask over the whole face hides all but
 *  the eyes, which may show through it. Drool gets out from under what covers the mouth. */
export function faceShown(face: Face, zone: PhotoZone, covered: { eyes?: unknown; mouth?: unknown; mask?: unknown }): Face {
    const has = (part: keyof Omit<Face, "closed">) => !!SHOWN[zone]?.includes(part)
        && !(part === "eyes" ? covered.eyes : part === "mouth" ? covered.mouth || covered.mask : part === "tears" ? covered.eyes || covered.mask : covered.mask);
    const shown: Face = {
        eyes: has("eyes") ? face.eyes : undefined,
        brows: has("brows") ? face.brows : undefined,
        mouth: has("mouth") ? face.mouth : undefined,
        blush: has("blush") ? face.blush : undefined,
        tears: has("tears") ? face.tears : undefined,
        drool: has("drool") ? face.drool : undefined,
        closed: face.closed && has("eyes"),
    };
    // Rolled eyes alone are an eye roll, or a faint. With the mouth open wide or the tongue out, drool or a hot flush, it's
    // one sexual face, and that isn't put into words.
    if (shown.eyes?.rolled && [shown.mouth, shown.blush, shown.drool].some(part => part?.heated)) shown.eyes = undefined;
    return shown;
}

const partsOf = (face: Face) => [face.eyes, face.brows, face.mouth, face.blush, face.tears, face.drool].filter((part): part is Said => !!part);
export const faceWords = (face: Face): string => partsOf(face).map(part => part.words).join("; ");
export const faceTags = (face: Face): string => partsOf(face).map(part => part.tags).filter(tags => !!tags).join(", ");

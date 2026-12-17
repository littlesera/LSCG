// The face they're pulling: what their eyes, brows, mouth and blush are doing, in words and as tags. It's read from the
// parts as they're drawn, which every client has for everyone. BC's ActiveExpression only holds what was picked in the
// expression menu, mostly your own.

import type { PhotoZone } from "./framing";

/** The parts that carry an expression. Eyes and Eyes2 are one eye each. */
export const EXPRESSION_SLOTS = ["Eyes", "Eyes2", "Eyebrows", "Mouth", "Blush"];

interface Said { words: string; tags: string }
const said = (words: string, tags: string): Said => ({ words, tags });

/** Expressions by the game's name for them. One that isn't here says nothing, and the picture is posed as though none were
 *  set: that goes for the sexual ones (ahegao, moaning, the lewd eyes), which are left out on purpose. */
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
    LipBite: said("biting the lower lip", "lip biting"),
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
    High: said("a deep blush", "blush"),
    VeryHigh: said("a very deep blush", "deep blush"),
    Extreme: said("an intense blush over the whole face", "full-face blush"),
    ShortBreath: said("flushed cheeks", "blush"),
    Dread: said("a drained face, darkly shaded with dread", "shaded face"),
};

/** Each part's expression, where one is set and can be said. */
export interface Face {
    eyes?: Said;
    brows?: Said;
    mouth?: Said;
    blush?: Said;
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
    const eyes = closed ? EYES.Closed
        : wink ? said(["winking, one eye closed", ...open.map(eye => eye.words)].join(", "), ["wink, one eye closed", ...open.map(eye => eye.tags)].join(", "))
            : open.length ? said(open.map(eye => eye.words).join(", "), open.map(eye => eye.tags).join(", ")) : undefined;
    return { eyes, brows: BROWS[set("Eyebrows")], mouth: MOUTH[set("Mouth")], blush: BLUSH[set("Blush")], closed };
}

/** What of the face a kind of shot shows. A part named out of frame gets drawn into it. */
const SHOWN: Partial<Record<PhotoZone, (keyof Omit<Face, "closed">)[]>> = {
    body: ["eyes", "brows", "mouth", "blush"],
    face: ["eyes", "brows", "mouth", "blush"],
    eyes: ["eyes", "brows", "blush"],
    mouth: ["mouth", "blush"],
};

/** The face cut down to what this shot shows of it, without what's covered over. A mask over the whole face hides all but
 *  the eyes, which may show through it. */
export function faceShown(face: Face, zone: PhotoZone, covered: { eyes?: unknown; mouth?: unknown; mask?: unknown }): Face {
    const has = (part: keyof Omit<Face, "closed">) => !!SHOWN[zone]?.includes(part)
        && !(part === "eyes" ? covered.eyes : part === "mouth" ? covered.mouth || covered.mask : covered.mask);
    return {
        eyes: has("eyes") ? face.eyes : undefined,
        brows: has("brows") ? face.brows : undefined,
        mouth: has("mouth") ? face.mouth : undefined,
        blush: has("blush") ? face.blush : undefined,
        closed: face.closed && has("eyes"),
    };
}

const partsOf = (face: Face) => [face.eyes, face.brows, face.mouth, face.blush].filter((part): part is Said => !!part);
export const faceWords = (face: Face): string => partsOf(face).map(part => part.words).join("; ");
export const faceTags = (face: Face): string => partsOf(face).map(part => part.tags).filter(tags => !!tags).join(", ");

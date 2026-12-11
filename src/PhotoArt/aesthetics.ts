// How a close shot should look, not only be correct: models draw a hand, a stomach or a neck plain and a little wrong
// unless told what a flattering one is. It's tuned to the character: a woman's and a man's are not flattering the same way,
// and anyone who is neither is given a balanced look rather than either. It never changes who they are: the reference
// still decides that.

import type { Framing, PhotoZone } from "./framing";

export type Look = "female" | "male" | "neutral";

type CloseZone = Exclude<PhotoZone, "body">;
const look = (words: string, tags: string, avoid = ""): Framing => ({ words: ` ${words}`, tags: tags ? `, ${tags}` : "", avoid: avoid ? `, ${avoid}` : "" });
const TRUE_TO_THEM = "keeping them recognisably the character from the reference";

/** The look of each part, for each kind of character. Feet differ with footwear, so they are asked for with `shod`. */
const LOOKS: Record<Exclude<CloseZone, "feet">, Record<Look, Framing>> = {
    face: {
        female: look(`Make the face aesthetically pleasing, ${TRUE_TO_THEM}: soft, balanced, harmonious features, bright expressive eyes, smooth clear skin and flattering soft light.`,
            "beautiful face, detailed eyes, smooth skin, soft lighting", "ugly, asymmetrical face, harsh shadows"),
        male: look(`Make the face aesthetically pleasing, ${TRUE_TO_THEM}: strong, balanced features, a defined jaw, clear skin, a confident expression and flattering light.`,
            "handsome, defined jawline, strong features, detailed eyes", "ugly, asymmetrical face, soft jaw"),
        neutral: look(`Make the face aesthetically pleasing, ${TRUE_TO_THEM}: balanced, harmonious features, bright expressive eyes, clear skin and flattering light.`,
            "detailed face, detailed eyes, clear skin, soft lighting", "ugly, asymmetrical face, harsh shadows"),
    },
    neck: {
        female: look("Make the neck aesthetically pleasing: long and graceful, with a smooth line from the jaw to delicate collarbones, smooth skin and soft, flattering light.",
            "graceful neck, delicate collarbone, smooth skin", "thick neck, harsh shadows"),
        male: look("Make the neck aesthetically pleasing: strong and well defined, with a firm jaw line, a natural Adam's apple and the line of the shoulders and collarbones clear.",
            "strong neck, defined jawline, adam's apple, collarbone", "thin neck, soft jaw"),
        neutral: look("Make the neck aesthetically pleasing: natural and graceful, with a clean line from the jaw to the collarbones, smooth skin and soft light.",
            "graceful neck, collarbone, smooth skin"),
    },
    torso: {
        female: look("Make it aesthetically pleasing: a soft, natural, flattering shape at exactly the stated size (never enlarged), the clothing draping cleanly over it, smooth skin and soft light.",
            "smooth skin, soft lighting, detailed fabric"),
        male: look("Make it aesthetically pleasing: a broad, firm, well-formed chest with natural definition as the build allows, the clothing fitting cleanly across it, and flattering light.",
            "broad chest, pectorals, defined chest, detailed fabric", "breasts, cleavage"),
        neutral: look("Make it aesthetically pleasing: a natural, well-formed chest, the clothing draping cleanly over it, smooth skin and soft light.",
            "smooth skin, soft lighting, detailed fabric"),
    },
    tummy: {
        female: look("Where the reference shows bare skin there, make the tummy aesthetically pleasing: a soft, smooth midriff with a gentle waist curve, a neat navel and clean, flattering light, the waistband or hem sitting naturally.",
            "smooth skin, narrow waist, navel, soft lighting", "deformed navel, uneven skin"),
        male: look("Where the reference shows bare skin there, make the tummy aesthetically pleasing: a firm, flat midriff with natural definition as the build allows, a clean waist line and a natural navel, in flattering light.",
            "flat stomach, defined abs, navel", "deformed navel, uneven skin, breasts"),
        neutral: look("Where the reference shows bare skin there, make the tummy aesthetically pleasing: a smooth, natural midriff with a clean waist line and a neat navel, in flattering light.",
            "smooth skin, navel, soft lighting", "deformed navel, uneven skin"),
    },
    butt: {
        female: look("Make the rear view aesthetically pleasing: a soft, naturally rounded shape with a gentle waist curve into the hips, smooth skin where bare, clothing fitted cleanly with crisp fabric lines, and flattering soft light.",
            "smooth skin, narrow waist, detailed fabric, soft lighting", "uneven skin, bad proportions"),
        male: look("Make the rear view aesthetically pleasing: a firm, well-formed build with a strong back tapering to the waist, natural muscle tone, clothing fitted cleanly with crisp fabric lines, and flattering light.",
            "strong back, narrow waist, detailed fabric", "uneven skin, bad proportions, breasts"),
        neutral: look("Make the rear view aesthetically pleasing: a natural, well-formed shape with a clean waist line, clothing fitted cleanly with crisp fabric lines, and flattering light.",
            "smooth skin, detailed fabric, soft lighting", "uneven skin, bad proportions"),
    },
    thighs: {
        female: look("Make the thighs aesthetically pleasing: smooth, shapely and softly rounded with a gentle contour, in natural, slim proportion, with flattering light along the skin.",
            "smooth skin, shapely thighs, soft lighting", "uneven skin, bad proportions"),
        male: look("Make the thighs aesthetically pleasing: strong and well formed, with natural muscle tone and solid proportions, in flattering light.",
            "toned thighs, strong legs, muscular legs", "uneven skin, bad proportions"),
        neutral: look("Make the thighs aesthetically pleasing: smooth and well formed in natural proportion, in flattering light.",
            "smooth skin, soft lighting", "uneven skin, bad proportions"),
    },
    hands: {
        female: look("Make the hand aesthetically pleasing: slender and graceful, with long, delicate fingers, smooth skin and neat, well-kept nails (their colour as shown, or natural).",
            "beautiful hands, slender fingers, detailed nails, smooth skin", "ugly hands, stubby fingers, chipped nails"),
        male: look("Make the hand aesthetically pleasing: strong and capable, with well-formed knuckles, defined tendons and clean, trimmed nails (their colour as shown, or natural).",
            "detailed hands, strong hands, short nails", "ugly hands, stubby fingers, chipped nails"),
        neutral: look("Make the hand aesthetically pleasing: graceful and well formed, with natural fingers and neat, clean nails (their colour as shown, or natural).",
            "detailed hands, detailed nails, smooth skin", "ugly hands, stubby fingers, chipped nails"),
    },
};

/** A tummy on someone dressed is flattered as the reference has it: skin that is bare stays bare, and what is covered stays covered. */
const COVERED_TUMMY: Record<Look, Framing> = {
    female: look("Make the tummy shot aesthetically pleasing: the clothing draping cleanly over a gentle waist curve, with crisp fabric lines and flattering soft light. Any bare midriff the reference shows (between a top and a skirt, say) stays bare and is just as smooth and flattering, with a neat navel.",
        "detailed fabric, narrow waist, soft lighting"),
    male: look("Make the tummy shot aesthetically pleasing: the clothing fitting cleanly over a firm, flat midriff and a clean waist line, with crisp fabric lines and flattering light. Any bare midriff the reference shows stays bare, firm and natural.",
        "detailed fabric, soft lighting"),
    neutral: look("Make the tummy shot aesthetically pleasing: the clothing draping cleanly over a natural waist, with crisp fabric lines and flattering light. Any bare midriff the reference shows stays bare, smooth and natural.",
        "detailed fabric, soft lighting"),
};

/** How the feet should look. Petite is for a woman's; a man's are strong and neat; anyone else's are balanced. */
const FEET: Record<Look, { bare: Framing; shod: Framing }> = {
    female: {
        bare: look("Make the feet aesthetically pleasing: petite and dainty, small and delicate for the frame (never tiny or stunted), graceful and well proportioned, with a gentle arch, slender ankles, and "
            + "smooth, tapering toes of natural, even length in a neat row, with clean, softly lit skin and neat toenails (their colour as shown, "
            + "or natural).", "beautiful feet, petite feet, small feet, detailed toes, toenails, slender ankles, arched feet", "ugly feet, stubby toes, large feet, big feet"),
        shod: look("Make the feet aesthetically pleasing in their footwear: petite and dainty, small and delicate for the frame, with a graceful, slender ankle and elegant instep, the shoes or socks "
            + "fitting cleanly with crisp lines, no bulging, and the whole foot flatteringly angled.", "beautiful feet, petite feet, small feet, slender ankles, arched feet", "ugly feet, stubby toes, large feet, big feet"),
    },
    male: {
        bare: look("Make the feet aesthetically pleasing: well formed and strong, natural in size, with a firm arch, defined ankles, even toes in a neat row, "
            + "clean skin and neatly trimmed nails.", "detailed feet, strong feet, defined ankles, detailed toes", "ugly feet, stubby toes, deformed toes"),
        shod: look("Make the feet aesthetically pleasing in their footwear: a strong, defined ankle and natural instep, the shoes or socks fitting cleanly with crisp lines "
            + "and no bulging, and the whole foot naturally angled.", "detailed feet, defined ankles", "ugly feet, stubby toes"),
    },
    neutral: {
        bare: look("Make the feet aesthetically pleasing: well formed and graceful, natural in size, with a gentle arch, even toes in a neat row, "
            + "clean, softly lit skin and neat toenails (their colour as shown, or natural).", "detailed feet, detailed toes, arched feet", "ugly feet, stubby toes, deformed toes"),
        shod: look("Make the feet aesthetically pleasing in their footwear: a natural, well-shaped ankle and instep, the shoes or socks fitting cleanly with crisp lines "
            + "and no bulging, and the whole foot flatteringly angled.", "detailed feet, arched feet", "ugly feet, stubby toes"),
    },
};

/** What to add to a close shot's framing so what's in it looks good, for this kind of character. */
export function aestheticFor(zone: CloseZone, who: Look, shod = false, covered = false): Framing {
    if (zone === "tummy" && covered) return COVERED_TUMMY[who];
    return zone === "feet" ? FEET[who][shod ? "shod" : "bare"] : LOOKS[zone][who];
}

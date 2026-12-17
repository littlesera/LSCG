// How a close shot should look, not only be correct: models draw a hand, a stomach or a neck plain and a little wrong
// unless told what a flattering one is. It's tuned to the character: a woman's and a man's are not flattering the same way,
// and anyone who is neither is given a balanced look rather than either. It never changes who they are: the reference
// still decides that.

import type { Framing, PhotoZone, Waist } from "./framing";

export type Look = "female" | "male" | "neutral";

type CloseZone = Exclude<PhotoZone, "body">;
const look = (words: string, tags: string, avoid = ""): Framing => ({ words: ` ${words}`, tags: tags ? `, ${tags}` : "", avoid: avoid ? `, ${avoid}` : "" });
const TRUE_TO_THEM = "keeping them recognisably the character from the reference";

/** The look of each part, for each kind of character. Feet and toes differ with footwear, so they are asked for with `shod`. */
const LOOKS: Record<Exclude<CloseZone, "feet" | "toes">, Record<Look, Framing>> = {
    eyes: {
        female: look(`Make the eyes aesthetically pleasing, ${TRUE_TO_THEM}: bright, clear and expressive, with layered iris detail, crisp catchlights, fine separate lashes and smooth skin.`,
            "beautiful detailed eyes, detailed iris, long eyelashes", "uneven eyes, dull eyes"),
        male: look(`Make the eyes aesthetically pleasing, ${TRUE_TO_THEM}: clear and intent, with layered iris detail, crisp catchlights, defined lashes and brows and clear skin.`,
            "detailed eyes, detailed iris, eyelashes", "uneven eyes, dull eyes"),
        neutral: look(`Make the eyes aesthetically pleasing, ${TRUE_TO_THEM}: clear and expressive, with layered iris detail, crisp catchlights, clean lashes and brows and clear skin.`,
            "detailed eyes, detailed iris, eyelashes", "uneven eyes, dull eyes"),
    },
    mouth: {
        female: look(`Make the lips aesthetically pleasing, ${TRUE_TO_THEM}: well-defined lips with their colour true to the reference, fine texture, soft highlights and clear skin, like a cosmetics advert.`,
            "detailed lips, soft lighting", "cracked lips, uneven teeth"),
        male: look(`Make the lips aesthetically pleasing, ${TRUE_TO_THEM}: naturally defined lips with their colour true to the reference, fine texture and clear skin in flattering light.`,
            "detailed lips", "cracked lips, uneven teeth"),
        neutral: look(`Make the lips aesthetically pleasing, ${TRUE_TO_THEM}: clearly defined lips with their colour true to the reference, fine texture and clear skin in soft light.`,
            "detailed lips, soft lighting", "cracked lips, uneven teeth"),
    },
    face: {
        female: look(`Make the face aesthetically pleasing, ${TRUE_TO_THEM}: soft, balanced, harmonious features, bright expressive eyes, smooth clear skin and flattering soft light.`,
            "beautiful face, detailed eyes, smooth skin, soft lighting", "ugly, asymmetrical face, harsh shadows"),
        male: look(`Make the face aesthetically pleasing, ${TRUE_TO_THEM}: strong, balanced features, a defined jaw, clear skin, a confident bearing and flattering light.`,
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
        female: look("Make the tummy shot aesthetically pleasing, with the waist exactly as the reference has it: a gentle waist curve, the waistband or hem sitting naturally, and clean, flattering light.",
            "narrow waist, soft lighting", "uneven skin"),
        male: look("Make the tummy shot aesthetically pleasing, with the waist exactly as the reference has it: a firm, flat waist with natural definition as the build allows, a clean waist line and flattering light.",
            "defined waist, soft lighting", "uneven skin, breasts"),
        neutral: look("Make the tummy shot aesthetically pleasing, with the waist exactly as the reference has it: a natural waist with a clean waist line, in flattering light.",
            "natural waist, soft lighting", "uneven skin"),
    },
    butt: {
        female: look("Make the view from behind aesthetically pleasing: a gentle waist curve into the hips, the clothing fitted cleanly with crisp fabric lines, and soft, flattering light.",
            "narrow waist, detailed fabric, soft lighting", "uneven skin, bad proportions"),
        male: look("Make the view from behind aesthetically pleasing: a strong back tapering to the waist, natural muscle tone, the clothing fitted cleanly with crisp fabric lines, and flattering light.",
            "strong back, narrow waist, detailed fabric", "uneven skin, bad proportions, breasts"),
        neutral: look("Make the view from behind aesthetically pleasing: a natural shape with a clean waist line, the clothing fitted cleanly with crisp fabric lines, and flattering light.",
            "detailed fabric, soft lighting", "uneven skin, bad proportions"),
    },
    thighs: {
        female: look("Make the thighs aesthetically pleasing: smooth, shapely and softly rounded with a gentle contour, in natural, slim proportion, exactly as the reference dresses them, in flattering light.",
            "shapely thighs, soft lighting", "uneven skin, bad proportions"),
        male: look("Make the thighs aesthetically pleasing: strong and well formed, with natural muscle tone and solid proportions, in flattering light.",
            "toned thighs, strong legs, muscular legs", "uneven skin, bad proportions"),
        neutral: look("Make the thighs aesthetically pleasing: well formed in natural proportion, exactly as the reference dresses them, in flattering light.",
            "soft lighting", "uneven skin, bad proportions"),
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

/** A tummy on someone dressed is flattered as the clothing has it: fabric, with no word of skin, which a model then draws. */
const COVERED_TUMMY: Record<Look, Framing> = {
    female: look("Make the tummy shot aesthetically pleasing: the clothing draping cleanly over a gentle waist curve, with crisp fabric lines and flattering soft light.",
        "detailed fabric, narrow waist, soft lighting"),
    male: look("Make the tummy shot aesthetically pleasing: the clothing fitting cleanly over a firm, flat waist and a clean waist line, with crisp fabric lines and flattering light.",
        "detailed fabric, soft lighting"),
    neutral: look("Make the tummy shot aesthetically pleasing: the clothing draping cleanly over a natural waist, with crisp fabric lines and flattering light.",
        "detailed fabric, soft lighting"),
};

/** How the feet should look. Petite is for a woman's; a man's are strong and neat; anyone else's are balanced. */
const FEET: Record<Look, { bare: Framing; shod: Framing }> = {
    female: {
        bare: look("Make the feet aesthetically pleasing: petite and dainty, small and delicate for the frame (never tiny or stunted), graceful and well proportioned, with a gentle arch, slender ankles, and "
            + "smooth, tapering toes of natural, even length in a neat row, with clean, softly lit skin and neat toenails (their colour as shown, "
            + "or natural).", "beautiful feet, petite feet, small feet, detailed toes, toenails, slender ankles", "ugly feet, stubby toes, large feet, big feet"),
        shod: look("Make the feet aesthetically pleasing in their footwear: petite and dainty, small and delicate for the frame, with a graceful, slender ankle and elegant instep, the shoes or socks "
            + "fitting cleanly with crisp lines, no bulging, and the whole foot flatteringly angled.", "beautiful feet, petite feet, small feet, slender ankles", "ugly feet, stubby toes, large feet, big feet"),
    },
    male: {
        bare: look("Make the feet aesthetically pleasing: well formed and strong, natural in size, with a firm arch, defined ankles, even toes in a neat row, "
            + "clean skin and neatly trimmed nails.", "detailed feet, strong feet, defined ankles, detailed toes", "ugly feet, stubby toes, deformed toes"),
        shod: look("Make the feet aesthetically pleasing in their footwear: a strong, defined ankle and natural instep, the shoes or socks fitting cleanly with crisp lines "
            + "and no bulging, and the whole foot naturally angled.", "detailed feet, defined ankles", "ugly feet, stubby toes"),
    },
    neutral: {
        bare: look("Make the feet aesthetically pleasing: well formed and graceful, natural in size, with a gentle arch, even toes in a neat row, "
            + "clean, softly lit skin and neat toenails (their colour as shown, or natural).", "detailed feet, detailed toes", "ugly feet, stubby toes, deformed toes"),
        shod: look("Make the feet aesthetically pleasing in their footwear: a natural, well-shaped ankle and instep, the shoes or socks fitting cleanly with crisp lines "
            + "and no bulging, and the whole foot flatteringly angled.", "detailed feet", "ugly feet, stubby toes"),
    },
};

/** The same for a shot of the toes alone, with no word of ankles or insteps, which would widen it. */
const TOES_BARE = "Make it a tidy, polished beauty photo: neat toenails and clean skin in soft, even light.";
const TOES_SHOD = "Make it a tidy, polished beauty photo: the shoes or socks fitting cleanly, with crisp lines and soft light.";
const TOES: Record<Look, { bare: Framing; shod: Framing }> = {
    female: { bare: look(TOES_BARE, "beautiful feet, detailed toes, toenails", "ugly feet, stubby toes"), shod: look(TOES_SHOD, "beautiful feet, soft lighting", "ugly feet") },
    male: { bare: look(TOES_BARE, "detailed toes, toenails", "ugly feet, deformed toes"), shod: look(TOES_SHOD, "detailed feet", "ugly feet") },
    neutral: { bare: look(TOES_BARE, "detailed toes, toenails", "ugly feet, stubby toes"), shod: look(TOES_SHOD, "detailed feet", "ugly feet") },
};

/** What to add to a close shot's framing so what's in it looks good, for this kind of character. With the eyes covered, a face
 *  isn't flattered with bright eyes: asked for, they're drawn over the blindfold. */
export function aestheticFor(zone: CloseZone, who: Look, shod = false, waist: Waist = "bare", blind = false): Framing {
    if (zone === "tummy" && waist !== "bare") return COVERED_TUMMY[who];
    if ((zone === "eyes" || zone === "mouth") && blind) return { words: "", tags: "", avoid: "" };
    const chosen = zone === "feet" || zone === "toes" ? (zone === "feet" ? FEET : TOES)[who][shod ? "shod" : "bare"] : LOOKS[zone][who];
    return blind ? { ...chosen, words: chosen.words.replace(", bright expressive eyes", ""), tags: chosen.tags.replace(", detailed eyes", "") } : chosen;
}

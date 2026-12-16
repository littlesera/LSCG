// Keeps drawn characters' bodies right. Image models are most likely to go wrong with hands, extra or merged limbs, and
// body parts that the game's pose holds out of sight.

/** For models that take a written prompt. */
export const ANATOMY_GUARD = "Anatomy must be correct and believable: one head, two arms and two legs, two hands with five fingers each, "
    + "two feet, natural joints and proportions, and no extra, missing, fused, merged or duplicated limbs, fingers or toes. Draw only the "
    + "extra body parts the character is described with (such as horns, ears, a tail or wings). A limb held out of sight, behind the "
    + "back, tied or in a sleeve, stays out of sight and is never replaced by a spare one.";

/** The same for a picture of two: whose limbs are whose. */
export const ANATOMY_GUARD_DUO = `${ANATOMY_GUARD} This applies to each of the two. Every hand and limb belongs to one of them: none is merged between `
    + "them, shared, duplicated or left over, and the arm that holds the camera is its taker's own.";

/** For models that take tags for what to leave out. */
export const ANATOMY_AVOID = "bad anatomy, bad hands, extra fingers, missing fingers, fused fingers, extra digits, extra arms, extra legs, extra limbs, "
    + "missing limbs, malformed limbs, deformed hands, bad proportions, long neck, disfigured, duplicate, cloned face";

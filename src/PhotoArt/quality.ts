// What makes a picture finished rather than rough. NovelAI's own quality tags are in its default prompt and negative
// (docs.novelai.net: "very aesthetic, masterpiece, no text" last, and its "Human Focus" list of undesired content).

/** For models that take a written prompt. It names the result to look for, as OpenAI's image guide advises, not a mood. */
export const QUALITY_GUARD = "Quality: sharp, clean and finished, with crisp edges, consistent lighting and the character in clear focus. "
    + "No blur, smudged or garbled details, compression artifacts, watermarks or signatures.";

/** Said of every picture of one character: a model drawing a hand on a waist or a thigh will happily give it to someone else. The
 *  selfie with someone is the one picture that has two, and leaves this out. */
export const ONE_CHARACTER = "Only one character is in the picture: every hand, arm and leg in view is that character's own. No other person is drawn, "
    + "and no part of anyone else (no second pair of hands, no extra arm or hand reaching in) appears.";

/** The same for a model that is told what to leave out. */
export const ONE_CHARACTER_AVOID = "another person's hand, extra hands, extra arms, second person, multiple people";

/** The guards above are about correctness, not realism. Said last, so the picture's style isn't taken for a wish for a photo. */
export const styleHold = (style: string) => `Style: keep the ${style} look throughout. The perspective, quality and lighting advice above is about getting things right, `
    + "not about realism: do not make the picture more photographic, glossy or 3D-rendered than that style.";

/** The usual list of low-quality results, for models that take tags for what to leave out. */
export const QUALITY_AVOID = "lowres, worst quality, low quality, jpeg artifacts, blurry, watermark, signature, text";

/** Where a selfie is seen from, to be left out of a prompt for any other picture. */
export const SELFIE_VIEWPOINT = " (a selfie's is the phone itself)";

/** The game draws the character and the room separately, so their perspectives rarely agree: models that copy both warp the
 *  picture. It asks for one camera for the whole thing, a selfie's being the phone itself. */
export const PERSPECTIVE_GUARD = "Perspective: the reference's character and background were drawn separately and don't share a camera, so their "
    + "perspectives may clash. Do not copy that. Draw the whole picture from a single natural camera viewpoint"
    + `${SELFIE_VIEWPOINT}: one horizon and one set of vanishing points shared by the character and the setting, a normal lens without fisheye `
    + "or stretching, the floor continuing under the character's feet with a believable contact shadow (as that style would draw it), and the character scaled correctly "
    + "against the furniture and architecture around them. Keep the framing asked for, but make its perspective coherent.";

/** For a close shot, which has no floor or furniture to scale the character against. */
export const PERSPECTIVE_GUARD_CLOSE = "Perspective: draw the whole picture from one natural camera viewpoint with a normal lens, "
    + "without fisheye or stretching, and keep the framing asked for.";

/** The same for models that take tags for what to leave out. */
export const PERSPECTIVE_AVOID = "bad perspective, distorted perspective, fisheye, floating";

/** What a prompt written in sentences takes from the account's settings. */
export interface HandOffPromptOptions {
    style: string;
    keepDesign: boolean;
    keepBackground: boolean;
    creative: boolean;
}

export const DEFAULT_HANDOFF_STYLE = "semi-realistic painterly";

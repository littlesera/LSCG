// "Selfie with": a picture of two, you taking it and someone else in it. The photo shows both in full, for the model to
// copy from; how far they stand from you in the room is only said in the prompt. No names are sent: the two are told
// apart by side.
import { mirrorRoom, NO_PHONE, PromptValues } from "./describe";
import { DEFAULT_HANDOFF_STYLE, HandOffPromptOptions, NATURAL_POSE } from "./panel";

export type Distance = "close" | "near" | "far";

export const DISTANCES: Record<Distance, { words: string; tags: string }> = {
    close: { words: "right beside them, leaning in, both large in the frame", tags: "close together, side-by-side" },
    near: { words: "a step or two behind them, noticeably smaller in the frame", tags: "standing behind" },
    far: { words: "well back across the room, small in the frame, caught in the background", tags: "distant, in background" },
};

export interface Duo {
    /** The one who isn't taking it. */
    values: PromptValues;
    distance: Distance;
}

/** By map tiles in the map view, otherwise by places apart in the room's line-up. */
export function distanceTo(other: Character): Distance {
    const mine = Player.MapData?.Pos;
    const theirs = other.MapData?.Pos;
    if (ChatRoomMapViewIsActive() && mine && theirs) {
        const tiles = Math.max(Math.abs(mine.X - theirs.X), Math.abs(mine.Y - theirs.Y));
        return tiles <= 1 ? "close" : tiles <= 3 ? "near" : "far";
    }
    const place = (number?: number) => ChatRoomCharacter.findIndex(c => c.MemberNumber === number);
    const apart = Math.abs(place(Player.MemberNumber) - place(other.MemberNumber));
    return apart <= 1 ? "close" : apart <= 3 ? "near" : "far";
}

/** Who is who and where, which any prompt for two needs. */
export function duoDetails(mine: PromptValues, { values: theirs, distance }: Duo): string {
    const person = (who: string, v: PromptValues) => [
        `${who}: ${v.description}. Position: ${v.pose}. Pronouns: ${v.pronouns}. Demeanour: ${v.attitude}.`,
        v.body,
    ].filter(line => !!line).join(" ");
    const mirror = mirrorRoom()
        ? " It may instead be taken in a mirror, with part of the mirror's frame in view so it clearly reads as a reflection."
        : " No mirror.";
    return [
        `This is a selfie of two adults, taken by the character on the left at arm's length, from the phone's own point of view.${mirror} `
            + NO_PHONE,
        "The reference image shows the two side by side at one size only so both can be seen in full: it is not the layout of the shot.",
        `In the shot, the character on the right of the reference is ${DISTANCES[distance].words}. Wherever they are, keep all of their `
            + "outfit and features from the reference.",
        person("Left, taking the selfie", mine),
        person("Right", theirs),
        `Setting: ${mine.background}.`,
    ].join("\n\n");
}

export function duoPrompt(options: HandOffPromptOptions, mine: PromptValues, duo: Duo): string {
    return [
        `Redraw the supplied reference image as one finished, high-quality ${options.style.trim() || DEFAULT_HANDOFF_STYLE} illustration.`,
        "The supplied image shows both characters. Keep each exactly as shown: face, hairstyle, hair colour, skin tone, body "
            + "proportions, clothing and every print, accessory and restraint. Never swap, blend or share details between the two.",
        `${NATURAL_POSE} Compose it as a real photo, not as two figures standing in a row.`,
        "Depict both as adults, with natural, believable proportions and expressions. Keep the depiction non-explicit.",
        "Add no captions, borders, watermarks or any new text. Exactly one image, with these two characters and nobody else.",
        "The notes below name what each is wearing and say how to stage the shot. Where they differ from the picture about how someone "
            + "looks, the picture is right.",
        duoDetails(mine, duo),
    ].join("\n\n");
}

/** NovelAI takes each character's tags apart from the other's, so they don't bleed into one another. */
export function duoCaptions(mine: PromptValues, { values: theirs, distance }: Duo): { prompt: string; avoid: string; x: number }[] {
    const caption = (first: string, v: PromptValues) =>
        [first, v.held ? v.tags.replace(v.held, `1.2::${v.held} ::`) : v.tags, v.mood].filter(part => !!part).join(", ");
    return [
        { prompt: caption("taking selfie, outstretched arm", mine), avoid: mine.avoid, x: 0.3 },
        { prompt: caption(DISTANCES[distance].tags, theirs), avoid: theirs.avoid, x: 0.7 },
    ];
}

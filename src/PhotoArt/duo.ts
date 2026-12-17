// "Selfie with": a picture of two, you taking it and someone else in it. The photo shows both in full, for the model to
// copy from; how far they stand from you in the room is only said in the prompt. No names are sent: the two are told
// apart by side.
import { ANATOMY_GUARD_DUO } from "./anatomy";
import { PERSPECTIVE_GUARD, QUALITY_GUARD, styleHold } from "./quality";
import { ARMS_LENGTH, IN_A_MIRROR, PromptValues } from "./describe";
import { DEFAULT_HANDOFF_STYLE, HandOffPromptOptions } from "./panel";
import { NATURAL_POSE, referenceFirst } from "./shot";

/** `holding` and `held` are for Echo's "in arms" cuddle: you hold them, or they hold you. */
export type Distance = "close" | "near" | "far" | "holding" | "held";

/** The further off the other is, the less they know of the picture: ready for it beside you, aware of it a little way off,
 *  and not aware of it at all across the room. */
export const DISTANCES: Record<Distance, { words: string; tags: string; aware: string; mood?: string }> = {
    close: {
        words: "right beside them, leaning in, both large in the frame", tags: "close together, side-by-side",
        aware: "They know the selfie is being taken and are ready for it, looking straight into the lens.",
    },
    near: {
        words: "a step or two behind them, noticeably smaller in the frame", tags: "standing behind",
        aware: "They know a picture is being taken, but it has interrupted what they were doing, and they glance at the lens.",
        mood: "looking at viewer, glancing, candid, caught in the moment",
    },
    holding: {
        words: "held in the arms of the one taking the selfie, cradled against them with the taker's free arm around them, snuggled "
            + "in close, both large in the frame and almost overlapping",
        tags: "cuddling, snuggling, held in arms, hug, close together",
        aware: "They know the selfie is being taken and are ready for it, relaxed and happy in the embrace, looking into the lens.",
    },
    held: {
        words: "holding the one taking the selfie in their arms, who is snuggled into their embrace, the other's arms wrapped around "
            + "them, both large in the frame and almost overlapping",
        tags: "cuddling, snuggling, held in arms, hug, close together",
        aware: "They know the selfie is being taken and are ready for it, relaxed and happy holding the other close, looking into the lens.",
    },
    far: {
        words: "well back across the room, small in the frame, caught in the background", tags: "distant, in background",
        aware: "They have no idea a picture is being taken. They are caught candidly, looking away from the camera and busy with some "
            + "other everyday activity that suits their position and whatever they are wearing or bound with. Only the one taking the "
            + "selfie is aware of the camera and looks into the lens.",
        mood: "candid, looking away, unaware, off-guard",
    },
};

/** A step or two back, everyone is interrupted rather than posing: aware of the camera, but in the middle of something, and
 *  not startled. Right beside the one taking it they are ready for it, and far off they don't know. Their Dominant or
 *  submissive reputation only shapes how they take it, and what they were in the middle of. */
function interruptedBy(theirs: PromptValues): { aware: string; mood: string } {
    const dominance = theirs.dominance ?? 0;
    const [reaction, doing, mood] = dominance >= 20
        ? ["unbothered and faintly amused, a calm, knowing glance",
            "something that suits someone in charge, such as giving direction, reading, or adjusting their outfit with poise",
            "looking at viewer, glancing, smirk, unbothered, candid, caught in the moment"]
        : dominance <= -20
            ? ["a little sheepish, a quick glance up that is almost apologetic",
                "something quiet and modest, such as tidying, fidgeting with what they are wearing, or waiting patiently",
                "looking at viewer, glancing, sheepish, candid, caught in the moment"]
            : ["easy and good-humoured, a relaxed glance",
                "something ordinary that suits their position and what they are wearing",
                "looking at viewer, glancing, light smile, candid, caught in the moment"];
    return {
        aware: `They know the selfie is being taken, but it has interrupted them: they were in the middle of ${doing}, and they glance at `
            + `the lens while still half in it, ${reaction}. They are aware of the camera, not startled and not posed.`,
        mood,
    };
}

export function awarenessOf(distance: Distance, theirs: PromptValues): string {
    const aware = distance === "near" ? interruptedBy(theirs).aware : DISTANCES[distance].aware;
    // How they take it is only their manner: the expression they're wearing stays.
    return theirs.wornFace ? `${aware} Their face keeps the expression they are wearing: ${theirs.wornFace.words}.` : aware;
}

/** Their tags, with where they stand in place of their own mood: but their face is still theirs. */
function moodOf(distance: Distance, theirs: PromptValues): string {
    const mood = distance === "near" ? interruptedBy(theirs).mood : DISTANCES[distance].mood;
    if (!mood) return theirs.mood;
    const face = theirs.wornFace;
    if (!face) return mood;
    return [face.tags, ...mood.split(", ").filter(tag => !face.mouth || !/smil|smirk/.test(tag))].filter(tag => !!tag).join(", ");
}

export interface Duo {
    /** The one who isn't taking it. */
    values: PromptValues;
    distance: Distance;
    /** The one taking it has got down to the other's level, because the other is kneeling. */
    crouched?: boolean;
}

/** Beside someone kneeling, the one holding the phone gets down too, rather than looking down at them from standing. Only when
 *  close, where they're sharing the shot: further back, standing is how it would be. Returns the taker as they're then, and whether so. */
export function getDown(mine: PromptValues, theirs: PromptValues, distance: Distance): { mine: PromptValues; crouched: boolean } {
    if (distance !== "close" || !theirs.low || mine.low) return { mine, crouched: false };
    // What was suggested for standing (a stride, a lean on a wall) goes, and so does "standing".
    const stanceTags = mine.stance?.tags ?? "";
    const tidy = (text: string) => text.split(", ").filter(part => !!part).join(", ");
    return {
        crouched: true,
        mine: {
            ...mine,
            pose: "crouched or squatting down, or kneeling on one knee, to be at their level",
            attitude: mine.attitude.replace(/; pose: [^;]*/, ""), // their expression, which follows it, stays
            mood: tidy(stanceTags ? mine.mood.replace(stanceTags, "") : mine.mood),
            tags: tidy(`crouching, ${mine.tags.split(", ").filter(tag => tag !== "standing" && !(stanceTags && stanceTags.split(", ").includes(tag))).join(", ")}`),
            avoid: tidy(`${mine.avoid}, standing`),
        },
    };
}

/** How far off someone is in the room's line-up: next to you, up to 3 places away (more in a big room, where the same gap
 *  is a smaller part of it: a fifth of the room's size), and beyond that is far. In a room of 20, 4 away is still near. */
export function distanceInRoom(apart: number, roomSize: number): Distance {
    const near = Math.max(3, Math.ceil(roomSize / 5));
    return apart <= 1 ? "close" : apart <= near ? "near" : "far";
}

/** The name of the item Echo's activity mod wears for "in arms", and the state it syncs for each of the pair. */
const ECHO_CUDDLE = "贴贴";
interface EchoPair { prevCharacter?: number; nextCharacter?: number; associatedAsset?: { asset?: string } }
const pairOf = (C: Character): EchoPair | undefined => (C as unknown as { XCharacterDrawOrder?: EchoPair }).XCharacterDrawOrder;

/** Whether either is in the other's arms, by Echo's pairing: the one holding has `nextCharacter` set to the one held, who has
 *  `prevCharacter` set back. Both must say so, and name the cuddle item. */
export function cuddleWith(other: Character): "holding" | "held" | undefined {
    const mine = pairOf(Player);
    const theirs = pairOf(other);
    if (mine?.associatedAsset?.asset !== ECHO_CUDDLE || theirs?.associatedAsset?.asset !== ECHO_CUDDLE) return undefined;
    if (mine.nextCharacter === other.MemberNumber && theirs.prevCharacter === Player.MemberNumber) return "holding";
    if (mine.prevCharacter === other.MemberNumber && theirs.nextCharacter === Player.MemberNumber) return "held";
    return undefined;
}

/** By map tiles in the map view, otherwise by places apart in the room's line-up. */
export function distanceTo(other: Character): Distance {
    // In each other's arms, they are as close as can be, however far apart the room puts them.
    const cuddle = cuddleWith(other);
    if (cuddle) return cuddle;
    const mine = Player.MapData?.Pos;
    const theirs = other.MapData?.Pos;
    if (ChatRoomMapViewIsActive() && mine && theirs) {
        const tiles = Math.max(Math.abs(mine.X - theirs.X), Math.abs(mine.Y - theirs.Y));
        return tiles <= 1 ? "close" : tiles <= 3 ? "near" : "far";
    }
    const place = (number?: number) => ChatRoomCharacter.findIndex(c => c.MemberNumber === number);
    return distanceInRoom(Math.abs(place(Player.MemberNumber) - place(other.MemberNumber)), ChatRoomCharacter.length);
}

/** Who is who and where, which any prompt for two needs. */
export function duoDetails(mine: PromptValues, { values: theirs, distance, crouched }: Duo): string {
    // How they carry themselves is for those who know about the picture: it would contradict being surprised or unaware.
    const person = (who: string, v: PromptValues, demeanour = true) => [
        `${who}: ${v.description}. Position: ${v.pose}. Pronouns: ${v.pronouns}.${demeanour ? ` Demeanour: ${v.attitude}.` : ""}`,
        v.body,
    ].filter(line => !!line).join(" ");
    return [
        mine.mirror
            ? `This is a mirror selfie of two adults, taken by the character on the left. ${IN_A_MIRROR}`
            : `This is a selfie of two adults, taken by the character on the left at arm's length. ${ARMS_LENGTH}`,
        "The reference image shows the two side by side at one size only so both can be seen in full: it is not the layout of the shot.",
        "Framing: from about the knees up, never the whole body from head to feet, which a phone's wide lens at arm's length warps.",
        mine.view,
        `In the shot, the character on the right of the reference is ${DISTANCES[distance].words}. Wherever they are, keep all of their `
            + "outfit and features from the reference.",
        crouched
            ? "The character on the right is kneeling, so the one taking the selfie has got down to their level, crouching, squatting or "
                + "kneeling right beside them: both faces at about the same height, the phone held low, and nobody looking down on the other from standing."
            : "",
        `Awareness of the picture: ${awarenessOf(distance, theirs)}`,
        "The one taking the selfie is composed and looks into the lens with their own expression: they are never surprised, startled or wide-eyed.",
        person("Left, taking the selfie", mine),
        person("Right", theirs, distance !== "far"),
        `Setting: ${mine.background}.`,
    ].join("\n\n");
}

export function duoPrompt(options: HandOffPromptOptions, mine: PromptValues, duo: Duo): string {
    return [
        `Redraw the supplied reference image as one finished, high-quality ${options.style.trim() || DEFAULT_HANDOFF_STYLE} illustration.`,
        "The supplied image shows both characters. Keep each exactly as shown: face, hairstyle, hair colour, skin tone, body "
            + "proportions, clothing and every print, accessory and restraint. Never swap, blend or share details between the two.",
        `${NATURAL_POSE} Compose it as one scene, not as two figures standing in a row.`,
        PERSPECTIVE_GUARD,
        ANATOMY_GUARD_DUO,
        QUALITY_GUARD,
        styleHold(options.style.trim() || DEFAULT_HANDOFF_STYLE),
        "Depict both as adults, with natural, believable proportions and expressions. Keep the depiction non-explicit.",
        "Add no captions, borders or any new text. Exactly one image, with these two characters and nobody else.",
        referenceFirst(true),
        "The notes below also say how to stage the shot: follow those.",
        duoDetails(mine, duo),
    ].join("\n\n");
}

/** NovelAI takes each character's tags apart from the other's, so they don't bleed into one another. */
export function duoCaptions(mine: PromptValues, { values: theirs, distance }: Duo): { prompt: string; avoid: string; x: number }[] {
    const caption = (first: string, v: PromptValues) =>
        [first, v.held ? v.tags.replace(v.held, `1.2::${v.held} ::`) : v.tags, v.mood].filter(part => !!part).join(", ");
    return [
        { prompt: caption(mine.mirror ? "taking selfie, holding phone" : "taking selfie, outstretched arm", mine), avoid: mine.avoid, x: 0.3 },
        { prompt: caption(DISTANCES[distance].tags, { ...theirs, mood: moodOf(distance, theirs) }), avoid: theirs.avoid, x: 0.7 },
    ];
}

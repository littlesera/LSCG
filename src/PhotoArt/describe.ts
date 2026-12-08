// What a photographed character is wearing: as text for the prompt, and as a content level that decides which
// backends the photo may be sent to.

import { getDominance } from "utils";
import { stateTags } from "./tags";

export enum ContentLevel {
    Clothed = 1,
    Restrained = 2,
    Exposed = 3,
}

export const CONTENT_LEVEL_NAMES: Record<ContentLevel, string> = {
    [ContentLevel.Clothed]: "clothed",
    [ContentLevel.Restrained]: "restrained",
    [ContentLevel.Exposed]: "exposed",
};

const CHEST_SLOTS = ["ClothOuter", "Cloth", "Bra", "Suit"];
const CROTCH_SLOTS = ["ClothLower", "Panties", "SuitLower"];
/** One-piece garments worn in a top slot. BC's data doesn't say they reach the crotch, so they're known by name. */
const ONE_PIECE = /dress|gown|robe|qipao|leotard|swimsuit|bodysuit|catsuit|nightgown/i;
const INTIMATE_SLOTS = ["ItemVulva", "ItemVulvaPiercings", "ItemButt", "ItemNipples", "ItemNipplesPiercings"];
/** Age-play and school themes. Photos with any of these are never sent: some backends draw explicit art. "College" is
 *  not among them, being the game's own adult setting. */
const AGE_THEMED_ITEM = /adultbaby|diaper|pacifier|pacigag|babypowder|regressed|^(bib|crib|rattle|potty|stroller|highchair|milkbottle)$/i;
const AGE_THEMED_ROOM = /nursery|school|classroom/i;
/** Adult cosplay, sent like any other clothing, except in an exposed photo. */
const COSPLAY_NOT_EXPOSED = /studentoutfit|schoolbag|lolita/i;

/** Clothing mods add extra layers of a slot as "Cloth_something". */
const slotOf = (item: Item) => (item.Asset.Group.Name as string).split("_")[0];

/** What's worn close to the body, and the clothing that goes over it. */
const UNDER_CLOTHES = [
    { under: ["Bra", "ItemNipples", "ItemNipplesPiercings", "ItemBreast"], covers: (item: Item) => ["ClothOuter", "Cloth", "Suit"].includes(slotOf(item)) },
    {
        under: ["Panties", "ItemVulva", "ItemVulvaPiercings", "ItemButt", "ItemPelvis"],
        covers: (item: Item) => ["ClothLower", "SuitLower"].includes(slotOf(item))
            || (CHEST_SLOTS.includes(slotOf(item)) && ONE_PIECE.test(item.Asset.Name)),
    },
];

/** Whether every layer is set to (all but) invisible, by the same rules BC draws with. */
function seeThrough(item: Item): boolean {
    const set = item.Property?.Opacity as number | number[] | undefined;
    return !!item.Asset.Layer?.length && item.Asset.Layer.every((layer, i) => {
        const own = typeof set === "number" ? set : typeof set?.[i] === "number" ? set[i] : layer.Opacity;
        return Math.min(layer.MaxOpacity ?? 1, Math.max(layer.MinOpacity ?? 0, own ?? 1)) < 0.05;
    });
}

/** How high the item's top layer is drawn. */
const drawnAt = (item: Item) => typeof item.Property?.OverridePriority === "number"
    ? item.Property.OverridePriority
    : Math.max(...(item.Asset.Layer?.length ? item.Asset.Layer.map(layer => layer.Priority) : [item.Asset.Group.DrawingPriority]));

/** Whether clothing is painted over it. BC doesn't count that as hidden: a skirt just draws on top of a piercing. */
function underClothes(C: Character, item: Item): boolean {
    if (/tail/i.test(item.Asset.Name)) return false; // hangs out from underneath
    const region = UNDER_CLOTHES.find(r => r.under.includes(slotOf(item)));
    return !!region && C.Appearance.some(other => other !== item && region.covers(other) && drawnAt(other) > drawnAt(item) && !seeThrough(other)
        && !CharacterAppearanceItemIsHidden(other.Asset.Name, other.Asset.Group.Name));
}

/** The Secret Suitcase of BC's bounty game, locked or opened: a game token BC draws nothing for, so never mentioned. */
const ignoredItem = (item: Item) => /^BountySuitcase/.test(item.Asset.Name);

const ownCamera = (C: Character, item: Item) =>
    !!C.IsPlayer?.() && item.Asset.Group.Name === "ItemHandheld" && /^(Camera1|Phone\d|PortalTablet|Smartphone)$/.test(item.Asset.Name);

let mirrorShot = false;

/** Settles how the next picture of yourself is taken, before it's drawn, so the picture and the words agree: at arm's
 *  length, or sometimes in a mirror where there'd be one. */
export function frameSelfie(): void {
    mirrorShot = MIRROR_ROOM.test(ChatRoomData?.Background ?? "") && Math.random() < 0.5;
}

/** At arm's length your phone is what's taking the picture, so it can't be in it. A mirror shows it. */
export const heldCamera = (C: Character, item: Item) => ownCamera(C, item) && !mirrorShot;

/** Whether the item shows in the picture: not hidden by BC's rules or by you, nor under clothing. */
const shows = (C: Character, item: Item) =>
    !ignoredItem(item) && !heldCamera(C, item) && item.Asset.Visible !== false && !seeThrough(item) && CharacterAppearanceVisible(C, item.Asset.Name, item.Asset.Group.Name) && !underClothes(C, item);

export interface ContentCheck {
    level: ContentLevel;
    /** What made it more than "clothed", to show the player. */
    why?: string;
    /** An item or room that means the photo may not be sent anywhere. */
    barred?: string;
}

/** Judged from clothing slots, not the pixels, so sheer or skimpy clothing can pass as clothed. BC's own IsNaked and
 *  "Access..." checks don't fit: one counts a hat as dressed, the others a skirt as exposed (you can reach under it).
 *  Items covered by clothing don't count, since they aren't in the picture. */
export function contentCheck(C: Character): ContentCheck {
    const check = levelOf(C);
    const room = ChatRoomData?.Background ?? "";
    const find = (names: RegExp) => C.Appearance.find(item => names.test(item.Asset.Name))?.Asset.Description;
    const cosplay = check.level === ContentLevel.Exposed ? find(COSPLAY_NOT_EXPOSED) : undefined;
    const barred = find(AGE_THEMED_ITEM)
        ?? (AGE_THEMED_ROOM.test(room) ? `the ${room} room` : undefined)
        ?? (cosplay ? `${cosplay} in an exposed photo` : undefined);
    return { ...check, ...(barred ? { barred } : {}) };
}

function levelOf(C: Character): ContentCheck {
    // Covering is judged on what's worn (a garment under another still covers), except what you've chosen to hide.
    const worn = C.Appearance.filter(item => !seeThrough(item) && !CharacterAppearanceItemIsHidden(item.Asset.Name, item.Asset.Group.Name));
    if (!worn.some(item => CHEST_SLOTS.includes(slotOf(item))))
        return { level: ContentLevel.Exposed, why: "nothing is worn over the chest" };
    if (!worn.some(item => CROTCH_SLOTS.includes(slotOf(item)) || (CHEST_SLOTS.includes(slotOf(item)) && ONE_PIECE.test(item.Asset.Name))))
        return { level: ContentLevel.Exposed, why: "nothing is worn on the lower body" };

    const visible = C.Appearance.filter(item => shows(C, item));
    const intimate = visible.find(item => INTIMATE_SLOTS.includes(slotOf(item)));
    if (intimate) return { level: ContentLevel.Exposed, why: `${intimate.Asset.Description} is showing` };
    // BC's own mark for a binding item. Player.IsRestrained() only means "can't move or change", so misses gags.
    const restraint = visible.find(item => item.Asset.IsRestraint);
    return restraint ? { level: ContentLevel.Restrained, why: `${restraint.Asset.Description} is showing` } : { level: ContentLevel.Clothed };
}

const UNDESCRIBED_SLOTS = ["Emoticon", "Blush", "Fluids", "ItemScript"];
/** Body parts (which can't be removed) that are still worth telling an artist about. */
const DESCRIBED_BODY_SLOTS = ["HairFront", "HairBack", "Eyes"];

/** Names that mean something else without their slot: eyeshadow styles are called things like "Wings" and "Tanuki". */
function slotName(item: Item, name: string): string {
    const slot = item.Asset.Group.Name;
    if (slot === "EyeShadow") return /^wings$/i.test(name) ? "Winged eyeshadow" : /^cat eye/i.test(name) ? "Cat-eye eyeshadow" : "Eyeshadow";
    if (slot === "Eyes") return "Eyes"; // BC calls it "Left eye"
    if (slot === "Wings" && !/wing/i.test(name)) return `${name} wings`;
    return name;
}

/** "Hat: Bandana", so a name is never read without knowing what kind of thing it is. Left off where the name already
 *  says ("Mary Jane Shoes"), and for items, which are listed with where they are. */
function withSlot(item: Item, name: string): string {
    const group = item.Asset.Group;
    if (group.Category === "Item") return name;
    const slot = grownUp((group.Description ?? "").replace(/\s*\(.*\)/, ""));
    const plain = (text: string) => text.toLowerCase().replace(/\s/g, "");
    const said = slot.split(" ").some(word => plain(name).includes(plain(word).replace(/s$/, "")));
    return !slot || said ? name : `${slot}: ${name}`;
}

/** A plain word for a colour, since tag-based models can't read codes. */
export function colorName(color: string, hair = false): string | undefined {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
    if (!hex) return undefined; // "Default" and the like
    const [r, g, b] = (hex.length === 3 ? [...hex].map(c => c + c) : hex.match(/../g)!).map(pair => parseInt(pair, 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const light = (max + min) / 2;
    const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
    if (light < 0.08 || (light < 0.15 && max - min < 0.2)) return "black"; // a deep, pure colour still reads as one
    if (light > 0.9) return "white";
    if (saturation < 0.15) return light < 0.3 ? "black" : light < 0.7 ? "grey" : hair ? "silver" : "white";
    const sector = max === r ? (g - b) / (max - min) : max === g ? 2 + (b - r) / (max - min) : 4 + (r - g) / (max - min);
    const hue = (sector * 60 + 360) % 360;
    const dark = light < 0.3 ? "dark " : "";
    if (hue < 15 || hue >= 345) return light > 0.65 ? "pink" : `${dark}red`;
    if (hue < 65 && hair && light >= 0.5) return "blonde";
    if (hue < 45) return light < 0.45 ? "brown" : "orange";
    if (hue < 70) return light < 0.35 ? "brown" : "yellow";
    if (hue < 165) return `${dark}green`;
    if (hue < 200) return "aqua";
    if (hue < 255) return `${dark}blue`;
    if (hue < 290) return `${dark}purple`;
    return "pink";
}

const colorsOf = (item: Item) => [item.Color ?? []].flat().filter(c => !!c) as string[];

function worn(C: Character): Item[] {
    return C.Appearance.filter(item => {
        const group = item.Asset.Group;
        if (UNDESCRIBED_SLOTS.includes(group.Name)) return false;
        // Only what's in the picture: the prompt mustn't mention things worn out of sight.
        return (group.AllowNone || DESCRIBED_BODY_SLOTS.includes(group.Name)) && shows(C, item);
    });
}

/** Words in item and room names that image models can read as asking for a child, and what to say instead. */
const YOUTH_CODED: [RegExp, string][] = [
    [/lolita/gi, "gothic frilled"], // the fashion style
    [/baby ?doll/gi, "negligee"],
    [/student ?outfit/gi, "uniform costume"],
    [/school ?bag/gi, "satchel"],
    [/school ?(girl|boy)/gi, "uniform"],
    [/lolli ?pop/gi, "candy"],
    [/student|school/gi, ""],
    [/\bgirl(s|y)?\b/gi, "woman"],
    [/\b(young|little|petite|teen(age)?|kids?|child(ren|like|ish)?|baby|loli|shota)\b/gi, ""],
];

const grownUp = (text: string) => YOUTH_CODED.reduce((result, [word, instead]) => result.replace(word, instead), text)
    .replace(/ {2,}/g, " ").trim();

/** An unmistakable word for a child in text the player wrote, which is theirs to remove rather than ours to rewrite. */
export function youthWord(text: string): string | undefined {
    return /\b(child(ren|like|ish)?|kids?|loli\w*|shota\w*|(pre-?)?teen(s|age|ager|agers)?|under-?age[d]?|toddlers?|infants?|school ?(girl|boy)s?|(young|little) (girl|boy)s?)\b/i.exec(text)?.[0];
}

/** How they carry themselves, from their Dominant (positive) or submissive (negative) reputation, -100 to 100. Short
 *  phrases, so they read as a sentence or as tags. */
function attitude(dominance: number): string {
    if (dominance >= 60) return "commanding, poised, direct gaze, knowing smile";
    if (dominance >= 20) return "confident, self-assured, steady gaze";
    if (dominance <= -60) return "deferential, yielding, lowered gaze, quiet";
    if (dominance <= -20) return "calm, deferential, attentive";
    return "relaxed, easy, natural expression";
}

/** The same, as tags a tag-trained model knows. Nothing that smiles or opens the mouth behind a gag. */
function moodTags(dominance: number, pet: boolean, gagged: boolean): string {
    const tags = pet ? "playful, looking up, looking at viewer"
        : dominance >= 60 ? "confident, smirk, looking at viewer"
            : dominance >= 20 ? "confident, light smile, looking at viewer"
                : dominance <= -60 ? "submissive, looking down"
                    : dominance <= -20 ? "calm, looking at viewer"
                        : "relaxed, light smile";
    return gagged ? tags.replace(/, (smirk|light smile)/, "") : tags;
}

/** BC's pose names, in words a model knows. Unlisted ones (from other mods) are split into words. */
const POSE_WORDS: Record<string, string> = {
    Kneel: "kneeling", KneelingSpread: "kneeling, knees apart", AllFours: "on all fours", Hogtied: "hogtied",
    BackBoxTie: "arms behind back", BackCuffs: "arms behind back", BackElbowTouch: "arms behind back",
    Yoked: "arms raised to the sides", OverTheHead: "arms above head", TapedHands: "closed fists",
    LegsClosed: "legs together", LegsOpen: "", Spread: "legs apart",
};

const words = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\d]+/g, " ").replace(/ {2,}/g, " ").trim().toLowerCase();

const posesOf = (C: Character): readonly string[] => C.DrawPose?.length ? C.DrawPose : C.ActivePose ?? [];

/** The pose as drawn, which includes what items force (bound arms, kneeling), not only what was chosen. */
function poseText(C: Character): string {
    const poses = posesOf(C);
    const named = poses.filter(p => !p.startsWith("Base")).map(p => POSE_WORDS[p] ?? words(p)).filter(p => !!p);
    return [...new Set(named)].join(", ") || "standing";
}

/** Skin is one of BC's three presets or a custom colour. It's on the body, which isn't otherwise described. */
function skinTone(C: Character): string {
    const body = C.Appearance.find(item => item.Asset.Group.Name === "BodyUpper");
    if (!body) return "";
    const color = colorsOf(body)[0] ?? "Default";
    const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
    if (!hex) return color === "Black" ? "dark skin" : color === "Asian" ? "light tan skin" : "fair skin";
    const [r, g, b] = hex.match(/../g)!.map(pair => parseInt(pair, 16));
    const light = (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
    return light > 0.7 ? "fair skin" : light > 0.45 ? "tan skin" : "dark skin";
}

/** How a multi-way item is set, such as a rope's "box tie". Only BC's "typed" items name their options usefully. */
function variant(item: Item): string | undefined {
    const record = item.Property?.TypeRecord;
    if (!record) return undefined;
    const data = TypedItemDataLookup[`${item.Asset.Group.Name}${item.Asset.Name}`];
    const text = words(data?.options[record[data.name]]?.Name ?? "");
    return /^(|none|default|basic|normal|type)$/.test(text) ? undefined : grownUp(text);
}

/** A crafted item's own name and description. They're players' own words, so only sent if asked for, and without
 *  member numbers or the names of anyone here. */
function craftText(item: Item): string | undefined {
    const craft = item.Craft;
    if (!craft) return undefined;
    const names = [Player, ...ChatRoomCharacter].flatMap(c => [c.Name, c.Nickname]).filter((n): n is string => !!n);
    const clean = (text: string) => {
        if (youthWord(text)) return "";
        const unnamed = names.reduce((result, name) => result.replace(
            new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:'s)?(?!\\p{L})`, "giu"), ""), text.replace(/\d{4,}/g, ""));
        return grownUp(unnamed.replace(/\s+/g, " ")).slice(0, 100);
    };
    const parts = [craft.Name ?? "", craft.Description ? CraftingDescription.Decode(craft.Description) : ""].map(clean).filter(p => !!p);
    return parts.length ? `"${parts.join(": ")}"` : undefined;
}

/** The player's chosen pronouns, in words, and the tag a tag-based model takes for them. They/them gets no tag. */
const PRONOUNS: Record<string, { words: string; tag: string }> = {
    SheHer: { words: "she/her", tag: "female" },
    HeHim: { words: "he/him", tag: "male" },
    TheyThem: { words: "they/them", tag: "" },
};
const pronounsOf = (C: Character) => PRONOUNS[C.GetPronouns?.() ?? "TheyThem"] ?? PRONOUNS.TheyThem;

/** Men: he/him, or one of BC's flat bodies (its male ones) without she/her. It's said outright and at length, because
 *  BC draws every face and body soft, and models copy that or fall back on a female shape. A he/him character's chest is
 *  left as drawn; only a flat body is called flat. */
function build(C: Character): { words: string; tags: string; avoid: string; noun: string } {
    const { words: pronouns, tag } = pronounsOf(C);
    const flat = C.IsFlatChested?.() ?? false;
    if (pronouns === "he/him" || (flat && pronouns !== "she/her")) {
        return {
            noun: "man",
            words: "This character is an adult man. The game draws every body with the same soft face and curves: do not copy that, "
                + "even where asked to keep the reference's face and proportions. Draw a masculine face with a defined jaw, broad "
                + `shoulders, narrow hips, ${flat ? "a flat male chest with no breasts" : "the chest as the reference shows it"}, `
                + "and a man's grounded posture, with both feet planted if standing.",
            tags: `mature male, male focus, masculine, broad shoulders${flat ? ", pectorals" : ""}`,
            avoid: `${flat ? "breasts, cleavage, " : ""}feminine, wide hips, contrapposto`,
        };
    }
    const noun = tag === "female" ? "woman" : "";
    if (flat) return { noun, words: "This character has a flat male chest with no breasts: keep it that way.", tags: "pectorals", avoid: "breasts, cleavage" };
    return { noun, words: "", tags: noun ? "mature female" : "", avoid: "" };
}

/** BC backgrounds where there'd be a mirror to take a selfie in, judged by name. A room with a custom picture is judged
 *  by the BC background under it, which is also what the photo shows. */
const MIRROR_ROOM = /^(?!asylum).*(bathroom|bedroom|boudoir|dressing|boutique|lingerie|salon|lockerroom|shower|gymnasium|ballet)/i;

export const ARMS_LENGTH = "The view is from the phone itself: it is taking the picture, so it can't be seen. No mirror, and no "
    + "phone or camera in any hand of whoever is taking it.";
export const IN_A_MIRROR = "Show it as a reflection, with the phone in the taker's hand and part of the mirror's frame or edge in view, "
    + "so it clearly reads as one.";

/** A photo of yourself is a selfie, if your arms were free to take one. */
function selfie(C: Character, items: Item[]): string {
    const tied = items.some(item => ["ItemArms", "ItemHands"].includes(slotOf(item)) && item.Asset.IsRestraint)
        || posesOf(C).some(pose => ["BackBoxTie", "BackCuffs", "BackElbowTouch", "Yoked", "OverTheHead", "Hogtied", "AllFours"].includes(pose));
    if (!C.IsPlayer?.() || tied) return "";
    return mirrorShot
        ? `This is a mirror selfie, taken by the character. ${IN_A_MIRROR} The character looks at the phone or into the mirror.`
        : `This is a selfie, taken by the character at arm's length. ${ARMS_LENGTH} The character looks into the lens.`;
}

export interface PromptValues {
    /** Whether a picture of yourself is in a mirror, rather than at arm's length. */
    mirror?: boolean;
    /** An instruction to frame it as a selfie, if it was one. */
    selfie: string;
    description: string;
    tags: string;
    pose: string;
    background: string;
    attitude: string;
    pronouns: string;
    /** For tag-based models: expression and gaze as tags. */
    mood: string;
    /** The part of the tags saying how they're held, to be weighted up. Empty if nothing holds them. */
    held: string;
    /** One plain sentence of who is where, which tags can't say. */
    scene: string;
    /** A sentence about the body, where a model would otherwise get it wrong. */
    body: string;
    /** What to keep out, for backends that take that separately. */
    avoid: string;
}

/** What the templates' placeholders stand for. Worn things go by their asset name and colour: no character names,
 *  member numbers or crafted text, which are other players' own words and identities. */
export function promptValues(C: Character, includeCraft = false): PromptValues {
    const items = worn(C);
    const isBody = (item: Item) => DESCRIBED_BODY_SLOTS.includes(item.Asset.Group.Name);
    // Hair, eyes and some shoes are only numbered ("Style 1"), so they go by their slot's name.
    const name = (item: Item) => grownUp(slotName(item,
        isBody(item) || /^style ?\d+$/i.test(item.Asset.Description) ? item.Asset.Group.Description : item.Asset.Description));
    const colorOf = (item: Item) => colorsOf(item).map(c => colorName(c, item.Asset.Group.Name.startsWith("Hair"))).find(c => !!c);
    // A decal's name isn't sent: models letter it wherever they like, and "Hogtied" as a tag would pose them so.
    const isDecal = (item: Item) => slotOf(item) === "Decals";
    const top = items.filter(item => CHEST_SLOTS.includes(slotOf(item))).sort((a, b) => drawnAt(b) - drawnAt(a))[0];
    const state = stateTags(items.map(item => ({ item, color: colorOf(item), variant: variant(item) })), posesOf(C));
    const demeanour = attitude(getDominance(C));
    const pose = state.pet?.pose ?? poseText(C);
    const background = grownUp(words(ChatRoomData?.Background ?? "plain"));
    const { noun } = build(C);
    const placed = state.placed.length > 1 ? `${state.placed.slice(0, -1).join(", ")} and ${state.placed.at(-1)}` : state.placed[0];
    const selfieText = selfie(C, items);
    return {
        mirror: mirrorShot,
        selfie: selfieText,
        mood: moodTags(getDominance(C), !!state.pet, state.gagged),
        held: state.held ? state.tags.join(", ") : "",
        scene: `An adult${noun ? ` ${noun}` : ""}, ${pose}${placed ? `, with ${placed}` : ""}. The setting is the ${background}.`,
        // "Hemp Rope (box tie, on arms, white); Hat: Bandana (white)"
        description: [skinTone(C), ...items.map(item => {
            if (isDecal(item)) return `Printed logo on the chest${top ? ` of the ${name(top)}` : ""} (copy it from the picture)`;
            const group = item.Asset.Group;
            const hair = group.Name.startsWith("Hair");
            const colors = [...new Set(colorsOf(item).map(c => colorName(c, hair)).filter(c => !!c))].slice(0, 3);
            const details = [
                variant(item),
                group.Category === "Item" ? `on ${words(group.Description || group.Name.replace(/^Item/, ""))}` : "",
                colors.join(" and "),
                includeCraft ? craftText(item) : "",
            ].filter(v => !!v);
            const label = withSlot(item, name(item));
            return details.length ? `${label} (${details.join(", ")})` : label;
        })].filter(v => !!v).join("; "),
        // For tag-based models: pose and restraints first, then "blonde hair, blue eyes, black skirt". Hair styles are
        // only numbered, so their shape can't be put into words.
        tags: [...new Set([build(C).tags, ...state.tags, skinTone(C), ...items.filter(item => !state.handled.has(item)).map(item => {
            if (isDecal(item)) return top ? "print shirt" : "";
            const color = colorOf(item);
            if (isBody(item)) return color ? `${color} ${item.Asset.Group.Name.startsWith("Hair") ? "hair" : "eyes"}` : "";
            const tag = [color, name(item).toLowerCase().replace(/ ?\d+$/, "")].filter(v => !!v).join(" ");
            return [tag, variant(item)].filter(v => !!v).join(", ");
        })].filter(tag => !!tag))].join(", "),
        pose,
        background,
        attitude: state.pet ? "playful, pet-like body language, looking up at the viewer" : state.gagged ? demeanour.replace(", knowing smile", "") : demeanour,
        pronouns: pronounsOf(C).words,
        body: [build(C).words, state.pet?.words].filter(v => !!v).join("\n\n"),
        avoid: [build(C).avoid, ...state.avoid, selfieText && !mirrorShot ? "holding phone, phone, smartphone, camera" : ""].filter(v => !!v).join(", "),
    };
}

export function fillPrompt(template: string, values: PromptValues): string {
    return template.replace(/\{\{(description|tags|pose|background|attitude|pronouns|body|scene|selfie)\}\}/g, (_, name: Exclude<keyof PromptValues, "mirror">) => values[name]);
}

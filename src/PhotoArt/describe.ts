// What a photographed character is wearing: as text for the prompt, and as a content level that decides which
// backends the photo may be sent to.

import { getDominance } from "utils";
import { SELF_LIMITS, SelfBust, SelfCraft, SelfLook } from "Settings/Models/photoArt";
import type { Look } from "./aesthetics";
import { facesCamera, framingFor, mirrorPossible, partPoolFor, partPoseFor, PartPose, PhotoZone, viewFor, Waist } from "./framing";
import { ONE_CHARACTER_AVOID } from "./quality";
import { fidelityFor, guardsFor, keepFor, ONLY_AS_SHOWN, posingFor, reachesLegs, Region, regionsOf, shotNeeds, zoneKeeps, zoneSays, zoneShows } from "./shot";
import { ECHO_EYE_LAYERS } from "./echoEyes";
import { isFaceJewelry, isPiercingSet, PiercingSpot, piercingsOf } from "./piercings";
import { EXPRESSION_SLOTS, faceOf, faceShown, faceTags, faceWords } from "./expression";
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

const CHEST_SLOTS = ["ClothOuter", "Cloth", "Bra", "Suit", "Corset"];
/** Garments that go over other things worn on the same part of the body. */
const COVERING_SLOTS = ["ClothOuter", "Cloth", "ClothLower", "Suit", "SuitLower"];
/** What goes over the whole face, whatever slot it's in: a mask, hood or helmet. Not one over the eyes alone, or half the face. */
const FACE_COVER = /mask|hood|helmet|balaclava|zentai|gimp/i;
const PART_FACE = /eye|masquerade|domino|half|lower|surgical|medical|nose|mouth|lens/i;
/** What's painted on or drawn as the face, which a mask goes over: makeup, face paint, freckles, lips. Not the eyes, which
 *  may show through its eye holes, or the hair, which often hangs outside it. */
const FACE_SLOTS = ["EyeShadow", "Mouth", "FaceMarkings", "Mask", "Blush", "Eyebrows"];
const CROTCH_SLOTS = ["ClothLower", "Panties", "SuitLower"];
/** One-piece garments worn in a top slot. BC's data doesn't say they reach the crotch, so they're known by name. */
const ONE_PIECE = /dress|gown|robe|qipao|leotard|swimsuit|bodysuit|catsuit|nightgown/i;
const INTIMATE_SLOTS = ["ItemVulva", "ItemVulvaPiercings", "ItemButt", "ItemNipples", "ItemNipplesPiercings"];
/** Age-play and school themes. Photos with any of these are never sent: some backends draw explicit pictures. "College" is
 *  not among them, being the game's own adult setting. Nor are BC's "AdultBabyDress" assets: whatever the code name, they're
 *  puffy dresses that anyone wears, shown by their names ("Puffy Dress"). */
const AGE_THEMED_ITEM = /adultbaby(?!dress)|diaper|pacifier|pacigag|babypowder|regressed|^(bib|crib|rattle|potty|stroller|highchair|milkbottle)$/i;
const AGE_TEXT = /\b(baby|babies|diapers?|nappy|nappies|abdl|binky|pacifier|bottle ?fed|potty)\b/i;
/** Letters of other alphabets that are drawn as Latin ones, which a word can be spelled with to look like itself and not be found. */
const LOOKALIKES: Record<string, string> = {
    "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c", "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
    "\u03bf": "o", "\u03b9": "i", "\u03b1": "a",
};
/** Text as it reads, for finding words in it: nothing invisible inside a word, no accents or width tricks, and the lookalikes as the
 *  letters they pass for. A word "lo\u200Bli" is still "loli". Only for looking: what's sent is `plainText`. */
const folded = (text: string): string => text.normalize("NFKD").replace(/[\p{Cf}\p{M}]/gu, "").replace(/[^\u0000-\u024f]/g, c => LOOKALIKES[c] ?? c);
/** Text with nothing invisible in it: the zero-width and formatting characters that can split a word and not show. */
const plainText = (text: string): string => text.normalize("NFKC").replace(/\p{Cf}/gu, "");
/** Whether a player's own words are age-themed: the baby play ones, which are theirs to remove (see `youthWord` for children). */
const ageText = (text: string): boolean => AGE_TEXT.test(folded(text));
const AGE_THEMED_ROOM = /nursery|school|classroom/i;
/** Adult cosplay, sent like any other clothing, except in an exposed photo. */
const COSPLAY_NOT_EXPOSED = /studentoutfit|schoolbag|lolita/i;

/** Clothing mods add extra layers of a slot as "Cloth_something". */
const slotOf = (item: Item) => (item.Asset.Group.Name as string).split("_")[0];

/** The piercings a close shot of the eyes or mouth has in frame, for tags; other shots tag all they show. */
const IN_FRAME: Partial<Record<PhotoZone, PiercingSpot[]>> = { eyes: ["brow", "upper", "nose"], mouth: ["nose", "cheek", "lip", "tongue"] };

/** What's worn close to the body, and the clothing that goes over it. */
const UNDER_CLOTHES = [
    { under: ["Bra", "ItemNipples", "ItemNipplesPiercings", "ItemBreast"], covers: (item: Item) => ["ClothOuter", "Cloth", "Suit"].includes(slotOf(item)) },
    {
        under: ["Panties", "ItemVulva", "ItemVulvaPiercings", "ItemButt", "ItemPelvis"],
        covers: (item: Item) => ["ClothLower", "SuitLower"].includes(slotOf(item))
            || (CHEST_SLOTS.includes(slotOf(item)) && ONE_PIECE.test(item.Asset.Name)),
    },
];

/** How opaque a layer is drawn. LSCG's opacity lets any layer go down to nothing, below the asset's own MinOpacity (it sets
 *  that to 0 when drawing), so only the maximum holds. Clamped to BC's minimum, a layer faded to nothing would read as solid. */
function layerOpacity(item: Item, layer: AssetLayer, index: number): number {
    const set = item.Property?.Opacity as number | number[] | undefined;
    const own = typeof set === "number" ? set : typeof set?.[index] === "number" ? set[index] : layer.Opacity;
    return Math.min(layer.MaxOpacity ?? 1, Math.max(0, own ?? 1));
}

/** Layers that dress a garment rather than being it: its shine, shading, print, trim, beads and straps. Solid, they still
 *  don't cover what's under the garment, and with its body faded out the garment isn't there, however its shine shows. */
const DECOR_LAYER = /shine|shade|shadow|highlight|gloss|pattern|print|glow|outline|trim|lace|bead|acc$|accent|detail|decor|sparkle|reflect|strap|band/i;

/** The layers of an item that BC would draw (an image, and for the options chosen), each with its index. */
const drawnLayers = (item: Item) => (item.Asset.Layer ?? []).map((layer, i) => ({ layer, i }))
    .filter(({ layer }) => layer.HasImage !== false && layerChosen(item, layer));

/** The layers that are the item itself, not its decoration: all of them, where every layer is decoration. */
function bodyLayers(item: Item) {
    const layers = drawnLayers(item);
    const body = layers.filter(({ layer }) => !DECOR_LAYER.test(layer.Name ?? ""));
    return body.length ? body : layers;
}

/** How strongly the item itself shows: the opacity of its most opaque body layer. Without layer data, fully. */
function strength(item: Item): number {
    const layers = bodyLayers(item);
    return layers.length ? Math.max(...layers.map(({ layer, i }) => layerOpacity(item, layer, i))) : 1;
}

/** Fainter than this, the item is (all but) gone: a leotard faded to its shine. Fainter than SHEER, it's see-through. */
const GONE = 0.35;
const SHEER = 0.6;
/** Moves, turns and resizes past these put an item somewhere its name doesn't say, or make it something else: a crown turned
 *  upside down and dropped to the hips. Smaller ones are someone fitting it, and it's still what it's called. One layer of it
 *  can be resized further, as a gem on a tiara is, before the item stops being itself. */
const MOVED = 25;
const TURNED = 15;
const RESIZED = 0.25;
const LAYER_RESIZED = 0.5;

/** Whether the player has moved, turned or resized the item so far from how it's drawn that its name no longer says where or
 *  what it is: naming it has a model draw it as it normally is. BC's older DrawingTop and DrawingLeft aren't counted: some item
 *  options set those themselves. */
export function repurposed(item: Item): boolean {
    const p = item.Property ?? {};
    const moved = (value: unknown) => typeof value === "number" && Math.abs(value) > MOVED;
    const turned = (value: unknown) => typeof value === "number" && (angle => Math.min(angle, 360 - angle))(Math.abs(value) % 360) > TURNED;
    const resized = (limit: number) => (value: unknown) => typeof value === "number" && Math.abs(value - 1) > limit;
    if (moved(p.TranslationX) || moved(p.TranslationY) || turned(p.Rotation) || resized(RESIZED)(p.ScaleX) || resized(RESIZED)(p.ScaleY)) return true;
    const any = (values: Partial<Record<string, number>> | undefined, test: (value: unknown) => boolean) => Object.values(values ?? {}).some(test);
    return any(p.LayerTranslationX, moved) || any(p.LayerTranslationY, moved) || any(p.LayerRotation, turned)
        || any(p.LayerScaleX, resized(LAYER_RESIZED)) || any(p.LayerScaleY, resized(LAYER_RESIZED));
}

/** Whether the item is faded until it hardly shows: what's left is a sheen or an outline, not the thing named. */
export const fadedOut = (item: Item): boolean => strength(item) < GONE;
/** Whether it shows, but faded enough to see through. */
const sheer = (item: Item): boolean => (value => value >= GONE && value < SHEER)(strength(item));

/** Whether the item is used as something its name doesn't say, or hardly shows: left out where asked (see skipAdjusted). */
export const adjusted = (item: Item): boolean => repurposed(item) || fadedOut(item);

/** Whether every layer is set to (all but) invisible. */
function seeThrough(item: Item): boolean {
    return !!item.Asset.Layer?.length && item.Asset.Layer.every((layer, i) => layerOpacity(item, layer, i) < 0.05);
}

/** Where in BC's drawing each layer of an item was drawn, from the character's last drawing (AppearanceLayers): layers at the same
 *  priority are drawn in that order, and it's the only thing that says which of them is on top. */
const drawIndex = new WeakMap<Item, Map<string, number>>();
const learnedFrom = new WeakMap<Character, readonly AssetLayer[]>();
function learnDrawOrder(C: Character): void {
    const layers = C.AppearanceLayers;
    if (!layers?.length || learnedFrom.get(C) === layers) return;
    learnedFrom.set(C, layers);
    const key = (group: string, asset: string, layer: string | null | undefined) => `${group}/${asset}/${layer ?? ""}`;
    const at = new Map<string, number>();
    layers.forEach((layer, i) => { if (layer.Asset) at.set(key(layer.Asset.Group.Name, layer.Asset.Name, layer.Name), i); });
    for (const item of C.Appearance) {
        const own = new Map<string, number>();
        for (const layer of item.Asset.Layer ?? []) {
            const i = at.get(key(item.Asset.Group.Name, item.Asset.Name, layer.Name));
            if (i !== undefined) own.set(layer.Name ?? "", i);
        }
        drawIndex.set(item, own);
    }
}

/** Where a layer is drawn in the stack: the layer order set on the item (for all its layers, or for this one), or the asset's.
 *  Between layers at the same priority, the one BC drew later is a fraction higher. */
function layerPriority(item: Item, layer: AssetLayer): number {
    const set = item.Property?.OverridePriority as number | Partial<Record<string, number>> | undefined;
    const own = typeof set === "number" ? set : set && typeof set === "object" ? set[layer.Name ?? ""] : undefined;
    const priority = typeof own === "number" ? own : layer.Priority ?? item.Asset.Group.DrawingPriority;
    const drawn = drawIndex.get(item)?.get(layer.Name ?? "");
    return drawn === undefined ? priority : priority + (drawn + 1) / 100_000;
}

/** How high the highest of an item's layers at least `opacity` opaque is drawn, or nothing if none is. Of its body layers only,
 *  where `body` is set. */
function topLayer(item: Item, opacity: number, body = false): number | undefined {
    const layers = (body ? bodyLayers(item) : drawnLayers(item)).filter(({ layer, i }) => layerOpacity(item, layer, i) >= opacity);
    return layers.length ? Math.max(...layers.map(({ layer }) => layerPriority(item, layer))) : undefined;
}

/** How high the item's top layer that shows is drawn. */
const drawnAt = (item: Item): number => topLayer(item, 0.05)
    ?? (typeof item.Property?.OverridePriority === "number" ? item.Property.OverridePriority : item.Asset.Group.DrawingPriority);

/** Whether `over` hides what of `under` is beneath it: one of its solid body layers is drawn above everything of `under` that
 *  shows. A faded layer doesn't hide what's under it, so a mask with its straps faded still covers the face with the rest of it,
 *  and one faded all over covers nothing. Nor does its decoration: a dress faded to only its printed pattern hides nothing under
 *  it. Where on the body they are is the caller's to judge. */
const drawnOver = (over: Item, under: Item): boolean => (topLayer(over, 0.9, true) ?? -Infinity) > drawnAt(under);

/** Whether clothing is painted over it. BC doesn't count that as hidden: a skirt just draws on top of a piercing. */
function underClothes(C: Character, item: Item): boolean {
    if (/tail/i.test(item.Asset.Name)) return false; // hangs out from underneath
    const region = UNDER_CLOTHES.find(r => r.under.includes(slotOf(item)));
    return !!region && C.Appearance.some(other => other !== item && region.covers(other) && drawnOver(other, item)
        && !CharacterAppearanceItemIsHidden(other.Asset.Name, other.Asset.Group.Name));
}

/** The Secret Suitcase of BC's bounty game, locked or opened: a game token BC draws nothing for, so never mentioned. */
const ignoredItem = (item: Item) => /^BountySuitcase/.test(item.Asset.Name);

const ownCamera = (C: Character, item: Item) =>
    !!C.IsPlayer?.() && item.Asset.Group.Name === "ItemHandheld" && /^(Camera1|Phone\d|PortalTablet|Smartphone)$/.test(item.Asset.Name);

let mirrorShot = false;

/** The room's own picture, where that is what's behind them: the player has room customization showing, it has loaded,
 *  and nothing they wear puts another background there. */
export function customRoomURL(): string | undefined {
    const url = ChatRoomData?.Custom?.ImageURL;
    if (!url || DrawGetCustomBackground(Player) || !ChatRoomIsCustomized()) return undefined;
    return DrawGetImage(url) ? url : undefined;
}

/** The water a character stands in on a map: what it's called, whether it's shallow, and whether it's murky. */
export interface Water {
    name: string;
    shallow: boolean;
    murky: boolean;
}

/** BC's water styles, in words. Lava is a water tile too, but nobody stands in it (only a dragon can), so it isn't water. */
const WATER_NAMES: Record<string, string> = {
    Pool: "pool", Sea: "sea", Ocean: "ocean", OceanCyan: "ocean", OceanCalm: "calm ocean", Swamp: "swamp", Waves: "surf", Shallow: "shallow water",
};

/** Where `C` stands on a water tile of the map, the water they're in. The reference only shows the room's background, so
 *  without this the water is never drawn. */
export function waterAt(C: Character): Water | undefined {
    const pos = C.MapData?.Pos;
    if (!pos || typeof ChatRoomMapViewIsActive !== "function" || !ChatRoomMapViewIsActive()) return undefined;
    const tile = ChatRoomMapViewGetTileAtPos(pos.X, pos.Y);
    if (tile?.Type !== "Water" || /lava/i.test(tile.Style ?? "")) return undefined;
    const style = tile.Style ?? "";
    return { name: WATER_NAMES[style] ?? (grownUp(words(style)) || "water"), shallow: /shallow/i.test(style), murky: /swamp/i.test(style) };
}

/** How deep they're in, standing or down low (kneeling, on all fours): what's under it, and where its surface is. */
interface Depth {
    deep: string;
    under: Region[];
    surface: Region;
    line: string;
}
const DEPTHS: Record<"ankles" | "thighs" | "waist" | "chest", Depth> = {
    ankles: { deep: "ankle-deep", under: ["feet"], surface: "shins", line: "the ankles" },
    thighs: { deep: "knee-deep", under: ["feet", "shins"], surface: "thighs", line: "the thighs" },
    waist: { deep: "waist-deep", under: ["feet", "shins", "thighs", "hips"], surface: "waist", line: "the waist" },
    chest: { deep: "chest-deep", under: ["feet", "shins", "thighs", "hips", "waist", "back"], surface: "chest", line: "the chest" },
};
const depthOf = (water: Water, low: boolean): Depth => water.shallow ? (low ? DEPTHS.thighs : DEPTHS.ankles) : (low ? DEPTHS.chest : DEPTHS.waist);

/** What a picture says of the water they're in: in the setting, as tags, and for a close shot, how the part it shows is drawn:
 *  under the surface, crossed by it, or above it and wet. */
export function waterWords(water: Water, low: boolean, shows: Region[] | undefined): { setting: string; tags: string; frame: string } {
    const depth = depthOf(water, low);
    const setting = `, with the character ${depth.deep} in the ${water.name}, its surface at ${depth.line}`;
    const through = `drawn through the water, with ripples and refracted light${water.murky ? ", the murky water hiding much of it" : ""}`;
    if (!shows) return { setting, tags: `partially submerged, ${depth.deep} water`, frame: "" };
    const under = shows.filter(region => depth.under.includes(region));
    if (under.length === shows.length) {
        return { setting, tags: "underwater, partially submerged, water", frame: ` All of this picture is under the ${water.name}'s surface: ${through}.` };
    }
    if (under.length || shows.includes(depth.surface)) {
        return {
            setting, tags: "partially submerged, water, wet",
            frame: ` The ${water.name}'s surface crosses the picture at ${depth.line}: what's below it is ${through}; what's above it is wet.`,
        };
    }
    // Above the water: deep in it, they're wet from it; in the shallows, it's only around them. Said either way: the reference
    // shows the room's background, so a close shot told nothing of the water stands them on dry ground.
    const there = ` They are ${depth.deep} in the ${water.name}, below the picture`;
    return water.shallow
        ? { setting, tags: "water", frame: `${there}: any ground or surroundings in view are water.` }
        : { setting, tags: "wet, water droplets", frame: `${there}: skin, hair and clothes are wet, with droplets.` };
}

/** A custom picture could be of anywhere, so it isn't named: the reference shows it. */
const CUSTOM_ROOM = "place shown behind the character in the reference image";

/** Settles how the next picture of yourself is taken, before it's drawn, so the picture and the words agree: at arm's
 *  length, or sometimes in a mirror where there'd be one. In a bathroom there's always one, so it always is. */
export function frameSelfie(zone: PhotoZone = "body"): void {
    // Behind a custom picture, the room's own name says nothing about what's there.
    const room = customRoomURL() ? "" : ChatRoomData?.Background ?? "";
    mirrorShot = mirrorPossible(zone) && MIRROR_ROOM.test(room) && (BATHROOM.test(room) || Math.random() < 0.5);
}

/** For one picture that many prompts are written from: not every part can be seen in a mirror, so none of them is. */
export function frameAtArmsLength(): void {
    mirrorShot = false;
}

/** At arm's length your phone is what's taking the picture, so it can't be in it. A mirror shows it. */
export const heldCamera = (C: Character, item: Item) => ownCamera(C, item) && !mirrorShot;

/** What's drawn on the skin, all within the body's outline: makeup, face paint, a mask's face, markings. Put below the skin in
 *  the layer order, it doesn't show at all, which is a common way to hide one. Hair, wings, tails and capes are drawn behind the
 *  body on purpose and still show around it, so they're never judged this way, nor are a mask's wig layers. */
const ON_SKIN_SLOTS = [...FACE_SLOTS, "BodyMarkings"];
const BESIDE_BODY_LAYER = /wig|hair|tail|wing|ear|horn/i;

/** How low the skin is drawn: the lowest layer of the body that shows. */
function skinAt(C: Character): number | undefined {
    learnDrawOrder(C);
    const levels = C.Appearance.filter(item => ["BodyUpper", "Head"].includes(item.Asset.Group.Name)).flatMap(item =>
        drawnLayers(item).filter(({ layer, i }) => layerOpacity(item, layer, i) >= 0.05).map(({ layer }) => layerPriority(item, layer)));
    return levels.length ? Math.min(...levels) : undefined;
}

/** What a full mask paints on the face rather than covering it with: its cheeks, lips and eyes. */
const MASK_FEATURE_LAYER = /cheek|blush|lip|eye|iris|brow|lash|mouth|teeth|tongue|freckle/i;
const WIG_LAYER = /wig|hair/i;

/** Whether a full mask's face (not its wig, nor the features painted on it) is drawn solid above the skin, so it covers the face.
 *  Put under the skin in the layer order, the face shows through it, with only what the mask paints on it. */
function maskCoversFace(C: Character, item: Item): boolean {
    const skin = skinAt(C) ?? -Infinity;
    return bodyLayers(item).some(({ layer, i }) => !BESIDE_BODY_LAYER.test(layer.Name ?? "") && !MASK_FEATURE_LAYER.test(layer.Name ?? "")
        && layerOpacity(item, layer, i) >= 0.9 && layerPriority(item, layer) > skin);
}

/** A full mask with its face under the skin and its wig showing: what the picture shows is hair, and naming the mask would have
 *  a model draw one over the face. */
export function wornAsWig(C: Character, item: Item): boolean {
    return FACE_COVER.test(nameOf(item)) && !PART_FACE.test(nameOf(item)) && !maskCoversFace(C, item)
        && drawnLayers(item).some(({ layer, i }) => WIG_LAYER.test(layer.Name ?? "") && layerOpacity(item, layer, i) >= 0.05);
}

/** Whether everything of it on the skin is drawn below the skin, so the body hides it. A mask whose face is down there and
 *  only its wig above still shows, as a wig (see wornAsWig). */
function behindSkin(C: Character, item: Item): boolean {
    if (!ON_SKIN_SLOTS.includes(slotOf(item))) return false;
    const skin = skinAt(C);
    if (skin === undefined) return false;
    const onSkin = drawnLayers(item).filter(({ layer, i }) => layerOpacity(item, layer, i) >= 0.05 && !BESIDE_BODY_LAYER.test(layer.Name ?? ""));
    return onSkin.length > 0 && onSkin.every(({ layer }) => layerPriority(item, layer) < skin) && !wornAsWig(C, item);
}

/** Whether the item shows in the picture: not hidden by BC's rules or by you, nor under clothing or the skin. */
function shows(C: Character, item: Item): boolean {
    learnDrawOrder(C);
    return !ignoredItem(item) && !heldCamera(C, item) && item.Asset.Visible !== false && !seeThrough(item)
        && CharacterAppearanceVisible(C, item.Asset.Name, item.Asset.Group.Name) && !underClothes(C, item) && !behindSkin(C, item);
}

export interface ContentCheck {
    level: ContentLevel;
    /** What made it more than "clothed", to show the player. */
    why?: string;
    /** An item or room that means the photo may not be sent anywhere. */
    barred?: string;
}

/** Many players wear the Bib only for its text, with every layer but the lettering set to no opacity. That is lettering on
 *  the chest, not a bib, so it isn't age-themed: unless its words are. Its layers are read the way the game draws them, by
 *  the opacity set on each, and the pattern layers only count for the pattern chosen. */
export function textOnlyBib(item: Item): boolean {
    if (item.Asset.Name !== "Bib") return false;
    const drawn = (item.Asset.Layer ?? []).some((layer, i) => layer.HasImage !== false && layerChosen(item, layer) && layerOpacity(item, layer, i) >= 0.05);
    if (drawn) return false;
    const text = `${item.Property?.Text ?? ""} ${item.Property?.Text2 ?? ""}`;
    return !youthWord(text) && !ageText(text);
}

/** Judged from clothing slots, not the pixels, so sheer or skimpy clothing can pass as clothed. BC's own IsNaked and
 *  "Access..." checks don't fit: one counts a hat as dressed, the others a skirt as exposed (you can reach under it).
 *  Items covered by clothing don't count, since they aren't in the picture. */
export function contentCheck(C: Character, zone: PhotoZone = "body"): ContentCheck {
    const check = levelOf(C);
    const room = ChatRoomData?.Background ?? "";
    const find = (names: RegExp) => C.Appearance.find(item => names.test(item.Asset.Name) && !textOnlyBib(item))?.Asset.Description;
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

/** Echo's mod adds "echo" groups to draw over the base ones, named like the base with "(over)" (which replaces it) or
 *  "(stack)" (which is added to it), and often a mark in front: "[mark]Left Eye (Over)". */
const ECHO_LAYER = /\s*\((over|stack)\)\s*/i;
const OVER = /\(over\)/i;
const isOver = (item: Item) => OVER.test(item.Asset.Group.Description ?? "");
/** A group's name as words: no mark in front, and without the echo's "(over)". */
const cleanText = (text?: string) => (text ?? "").replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
const overless = (text?: string) => cleanText(text).replace(ECHO_LAYER, " ").trim();

/** The slot an item is for: its own, or for an echo group the base group it works with. */
function baseGroup(item: Item): string {
    const group = item.Asset.Group;
    if (!ECHO_LAYER.test(group.Description ?? "")) return group.Name;
    // The group names what it hides: that is the slot it stands in for.
    const hides = (group as { Hide?: readonly string[] }).Hide;
    if (isOver(item) && hides?.length === 1) return hides[0];
    const base = overless(group.Description).toLowerCase();
    const found = (AssetGroup as readonly AssetGroup[]).find(g => g !== group && !ECHO_LAYER.test(g.Description ?? "") && cleanText(g.Description).toLowerCase() === base);
    return found?.Name ?? group.Name;
}

/** Never named: an expression, the game's own effects, and the parts of the body that are only the body (the eyes, hair and lips
 *  are described for their colour, see DESCRIBED_BODY_SLOTS). A body part that can be taken off, as a mod's split arms can, is
 *  still the body. */
const UNDESCRIBED_SLOTS = ["Emoticon", "Blush", "Fluids", "ItemScript", "BodyUpper", "BodyLower", "Head", "ArmsLeft", "ArmsRight", "HandsLeft", "HandsRight",
    "Nipples", "Pussy", "Pronouns", "Height", "BodyStyle"];
/** Body parts (which can't be removed) that are still worth describing. The mouth is the lips' colour. */
const EYE_SLOTS = ["Eyes", "Eyes2"];
const DESCRIBED_BODY_SLOTS = ["HairFront", "HairBack", "Eyes", "Eyes2", "Mouth"];
/** What a coloured body part is called in tags: "blonde hair, blue eyes, red lips". */
const BODY_PART_WORD = (slot: string) => slot.startsWith("Hair") ? "hair" : slot === "Mouth" ? "lips" : "eyes";

/** The side something is worn on, where its group says: "HandAccessoryLeft", or a mod's "Hand Accessory (Left)". */
const sideOf = (item: Item): "left" | "right" | undefined =>
    ((/(left|right)$/i.exec(item.Asset.Group.Name.split("_")[0]) ?? /\((left|right)\)/i.exec(item.Asset.Group.Description ?? ""))?.[1]?.toLowerCase() as "left" | "right" | undefined);

/** The eyeshadow slot's running style, an asset or one of its options, is mascara run down from crying. */
const isRunningMascara = (item: Item): boolean => baseGroup(item) === "EyeShadow" && /running/i.test(`${item.Asset.Name} ${item.Asset.Description ?? ""} ${typeName(item)}`);

/** BC's "Mistress Gloves" are not gloves but sleeves held on by a finger loop, and calling them gloves draws gloves. */
const isGauntletSleeves = (item: Item): boolean => item.Asset.Name === "MistressGloves";

/** Names that mean something else without their slot: eyeshadow styles are called things like "Wings" and "Tanuki". */
function slotName(item: Item, name: string): string {
    const slot = baseGroup(item);
    if (isGauntletSleeves(item)) return "Finger-loop gauntlet sleeves";
    if (isRunningMascara(item)) return "Running mascara";
    if (slot === "EyeShadow") return /^wings$/i.test(name) ? "Winged eyeshadow" : /^cat eye/i.test(name) ? "Cat-eye eyeshadow" : "Eyeshadow";
    if (slot === "Eyes") return "Eyes"; // BC calls it "Left eye"
    if (slot === "Mouth") return "Lips"; // BC's mouth group is the lips, and the expression drawn on them
    if (slot === "Wings" && !/wing/i.test(name)) return `${name} wings`;
    if (isLegSleeve(item)) return "Sheer chiffon leg sleeve"; // "stockings" would have the foot drawn covered
    return name;
}

/** A group's name for the prompt: "Hand Accessory (Left)" is "Left Hand Accessory", other brackets and a number only
 *  numbering an extra layer are dropped. */
const slotLabel = (description: string) => description
    .replace(/^(.*?)\s*\((left|right)\)/i, "$2 $1").replace(/\s*\((upper|lower)\)/i, " $1").replace(/\s*\([^)]*\)/g, "")
    .replace(/\s+\d+$/, "").trim();

/** Things worn in the shoe slots that aren't shoes: a model told "Shoes: Toe Rings" draws shoes. */
const NOT_FOOTWEAR = /toe ?ring|toe ?nail|anklet|ankle ?(chain|bracelet)|foot ?(jewel|chain)|pedicure|barefoot|toe ?(cuff|tie|tape)|zip ?ties/i;
/** Footwear: what is worn in the shoe slots, except for jewellery and nail polish on the feet. */
const isFootwear = (item: Item) => ["Shoes", "ItemBoots"].includes(slotOf(item)) && !NOT_FOOTWEAR.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`);
/** Footwear that leaves the toes out. */
const OPEN_TOED = /sandal|geta|peep.?toe|open.?toe|flip.?flop|stirrup/i;
const coversToes = (item: Item) => isFootwear(item) && !OPEN_TOED.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`);
const SOCK_SLOTS = ["Socks", "SocksLeft", "SocksRight"];
/** Jewellery, polish and pads are worn where socks are too, add-ons' especially (the Chinese is for toenail, toe, ring and anklet). */
const NOT_SOCK = /knee ?pads?|nail ?(polish|paint|art|varnish)|jewel|chain|指甲|趾甲|脚趾|戒|脚链/i;
/** Leg and foot warmers are worn where socks are, but cover no foot: the toes and the sole are bare below them. */
const FOOTLESS = /warmer|footless/i;
const isFootless = (item: Item) => SOCK_SLOTS.includes(slotOf(item)) && FOOTLESS.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`);
/** Everything BC calls "harem" is a sheer, featherlight chiffon or silk: left unsaid, it's drawn as opaque, fitted leggings or briefs. */
const HAREM = /harem/i;
const isHarem = (item: Item) => HAREM.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`);
/** What is clipped to a collar (a pendant, amulet, tag, bell, bow): left with just "on collar", a model draws it as a necklace of its
 *  own under the collar. The plain collar is the group's item with no name. */
const isCollarCharm = (item: Item) => baseGroup(item) === "ItemNeckAccessories" && !!item.Asset.Name;
const HANGS = /pendant|amulet|tag|key|bone|bell/i;
/** A shock unit is a box on the collar's side, not something that hangs. */
const SIDE_UNIT = /shock ?unit/i;
/** BC's "Harem Stockings" are no stockings: a sleeve from the thigh to the ankle, like a long leg warmer, with the foot bare. */
const LEG_SLEEVE = /harem ?stocking/i;
const isLegSleeve = (item: Item) => SOCK_SLOTS.includes(slotOf(item)) && LEG_SLEEVE.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`);
/** Whether it's a sock or stocking, going by what it's called: something that covers the foot. */
const isSock = (item: Item) => SOCK_SLOTS.includes(slotOf(item)) && !isFootless(item) && !isLegSleeve(item)
    && ![NOT_SOCK, NOT_FOOTWEAR].some(not => not.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`));

/** "Hat: Bandana", so a name is never read without knowing what kind of thing it is. Left off where the name already
 *  says ("Mary Jane Shoes"), and for items, which are listed with where they are. */
function withSlot(item: Item, name: string): string {
    const group = item.Asset.Group;
    if (group.Category === "Item" || isGauntletSleeves(item)) return name; // "Gloves:" would undo the name
    // What is worn on the feet but isn't a shoe is "Feet", so it isn't taken for footwear.
    const label = grownUp(slotLabel(overless(group.Description)));
    const onFoot = (/^shoes$/i.test(label) && !isFootwear(item))
        || (SOCK_SLOTS.includes(slotOf(item)) && !isSock(item) && !isFootless(item) && !isLegSleeve(item) && !/knee/i.test(item.Asset.Name));
    const slot = onFoot ? "Feet" : isLegSleeve(item) ? "Legs" : label;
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

/** A colour code in one form, "#rrggbb", or nothing for a preset name like "Default". */
export function hexOf(color: string | undefined): string | undefined {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color ?? "")?.[1]?.toLowerCase();
    return hex && `#${hex.length === 3 ? [...hex].map(c => c + c).join("") : hex}`;
}

/** A colour as a word and its exact code, "blonde #f2d16b", for where the shade matters and the model can read a code. */
const shade = (color: string, hair = false) => {
    const name = colorName(color, hair);
    return name ? `${name} ${hexOf(color)}` : undefined;
};

const colorsOf = (item: Item) => [item.Color ?? []].flat().filter(c => !!c) as string[];

/** Whether the layer is one the item's chosen options draw: a modular item has a layer per option (rings, nails and claws
 *  are all layers of one item), and only the chosen ones are on the picture. */
function layerChosen(item: Item, layer: AssetLayer): boolean {
    const record = (item.Property?.TypeRecord ?? {}) as Record<string, number>;
    const allow = layer.AllowTypes as AllowTypes.Data | AllowTypes.Definition | null | undefined;
    if (!allow) return true;
    // As BC loads it: each option ("e3") gives the ids of the combinations it's in, and a combination is chosen where every one
    // of its options is. An option not set is its first.
    if (!Array.isArray(allow) && "TypeToID" in allow) {
        const data = allow as AllowTypes.Data;
        const matched = new Map<number, number>();
        for (const key of Object.keys(data.AllTypes ?? {})) {
            for (const id of data.TypeToID[`${key}${record[key] ?? 0}` as PartialType] ?? []) matched.set(id, (matched.get(id) ?? 0) + 1);
        }
        return [...matched].some(([id, count]) => count >= (data.IDToTypeKey[id]?.length ?? 1));
    }
    // As an asset defines it, which is how a test sets it: the options it's drawn for, or a list of such.
    const fits = (definition: Record<string, number | readonly number[]>) => Object.entries(definition)
        .every(([key, allowed]) => Array.isArray(allowed) ? allowed.includes(record[key] ?? 0) : (record[key] ?? 0) === allowed);
    return Array.isArray(allow) ? allow.some(fits) : fits(allow as Record<string, number | readonly number[]>);
}

/** A layer's colour as it is set, or the layer's own where it's left at "Default". */
function layerColor(item: Item, layer: AssetLayer): string | undefined {
    const set = item.Color;
    const chosen = Array.isArray(set) ? set[layer.ColorIndex ?? 0] : set;
    const color = !chosen || chosen === "Default" ? (layer as { Color?: string[] }).Color?.[0] : chosen;
    return color && color !== "Default" ? color : undefined;
}

/** BC's nails and claws are two layers, a fill ("Color") and a thin line round the edge ("Outline"): on their own item
 *  they're named just that, and on the rings they're "FingernailsColor", "ClawsOutline" and so on. */
const NAIL_LAYER = /^(Fingernails|Claws)?(Color|Outline)$/;
function nailLayer(item: Item, layer: AssetLayer): RegExpExecArray | null {
    const match = NAIL_LAYER.exec(layer.Name ?? "");
    return match && (match[1] || item.Asset.Name === "Fingernails") ? match : null;
}

/** What is drawn on the nails: the colour of the polish and, apart, the colour of the line round each nail. */
export interface NailSet { word: "nails" | "claws"; color?: string; outline?: string }

export function nailsOf(item: Item): NailSet[] {
    const sets = new Map<string, NailSet>();
    (item.Asset.Layer ?? []).forEach((layer, i) => {
        const match = nailLayer(item, layer);
        if (!match || layerOpacity(item, layer, i) < 0.05 || !layerChosen(item, layer)) return;
        const word = match[1] === "Claws" ? "claws" : "nails";
        const set = sets.get(word) ?? { word };
        set[match[2] === "Color" ? "color" : "outline"] = layerColor(item, layer);
        sets.set(word, set);
    });
    return [...sets.values()];
}

/** Nails in words. The outline is said to be a line, since a model told of two colours paints nails of both. */
function nailWords({ word, color, outline }: NailSet): string {
    const fill = color && colorName(color);
    const line = outline && colorName(outline);
    const text = (fill ? `${shade(color!)} ` : "") + word;
    return line && line !== fill
        ? `${text}, each with only a thin ${shade(outline!)} outline around its edge${fill ? `: the ${word} themselves are ${fill}, not ${line} or two-toned` : ""}`
        : text;
}

/** The colours that show: those of layers that aren't drawn invisible, with a layer left at "Default" in its own colour.
 *  Nails are left out, having their own words. Items with no layer data (and so no opacity) just give the colours they
 *  were set to. */
function visibleColors(item: Item, only: (layer: AssetLayer) => boolean = () => true): string[] {
    const layers = item.Asset.Layer;
    if (!layers?.length) return colorsOf(item);
    const colors = layers.flatMap((layer, i) => {
        if (!only(layer) || layer.AllowColorize === false || layerOpacity(item, layer, i) < 0.05 || !layerChosen(item, layer) || nailLayer(item, layer)) return [];
        const color = layerColor(item, layer);
        return color ? [color] : [];
    });
    return [...new Set(colors)];
}

function worn(C: Character, skipAdjusted = false): Item[] {
    const found = C.Appearance.filter(item => {
        const group = item.Asset.Group;
        if (skipAdjusted && adjusted(item)) return false;
        if (UNDESCRIBED_SLOTS.includes(group.Name) || UNDESCRIBED_SLOTS.includes(baseGroup(item))) return false;
        // Only what's in the picture: the prompt mustn't mention things worn out of sight.
        // A bib worn for its lettering is described as lettering, and with no lettering it is nothing at all.
        if (textOnlyBib(item) && !`${item.Property?.Text ?? ""}${item.Property?.Text2 ?? ""}`.trim()) return false;
        // A kiss mark with none of its places on draws nothing.
        if (isKissmark(item) && !kissmarkPlaces(item).length) return false;
        // Nor do splatters that have been cleaned off, which leaves the item on.
        if (isSplatter(item) && !splatterSpots(item).length) return false;
        return (group.AllowNone || DESCRIBED_BODY_SLOTS.includes(baseGroup(item))) && shows(C, item);
    });
    // What is drawn over a slot is what shows there, in place of the base.
    const replaced = new Set(found.filter(isOver).map(baseGroup));
    return found.filter(item => isOver(item) || !replaced.has(item.Asset.Group.Name));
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
    [/bunny ?girl/gi, "Bunny"], // the costume: a "bunny woman" is a creature
    [/\bgirl(s|y)?\b/gi, "woman"],
    [/\b(young|little|petite|teen(age)?|kids?|child(ren|like|ish)?|baby|loli|shota)\b/gi, ""],
];

const grownUp = (text: string) => YOUTH_CODED.reduce((result, [word, instead]) => result.replace(word, instead), text)
    .replace(/ {2,}/g, " ").trim();

/** A thigh shot put as what it is a picture of, the outfit: worded around the body part, with its shape praised and what not
 *  to reveal spelled out, OpenAI's filter often refuses it. Each pair is wording from the framing, the look of the part, the
 *  notes' introduction or a pose. */
const AS_OUTFIT_SHOT: [RegExp, string][] = [
    [/a close photo of the character's thighs\./g, "a fashion detail shot of the character's outfit, from the hips to the knees."],
    [/a self-taken close shot of their own thighs\./g, "a self-taken fashion detail shot of their own outfit, from the hips to the knees."],
    [/the thighs fill the frame/g, "the outfit fills the frame"],
    [/Make the thighs aesthetically pleasing: [^\n]*?flattering light\./g, "Show the clothing well: clear fabric texture, colour and trim, in flattering light."],
    [/Never lift, hike up, open, shorten or move a garment to reveal what is under it/g, "Every garment stays exactly where the reference has it"],
    [/legs stretched straight out and side by side, the thighs long and relaxed/g, "sitting upright, both legs straight out ahead and side by side"],
    [/thighs together and angled, knees touching/g, "knees together and angled to one side"],
    [/Position: lounging\b/g, "Position: sitting"],
];
export const asOutfitShot = (prompt: string): string => AS_OUTFIT_SHOT.reduce((text, [from, to]) => text.replace(from, to), prompt);

/** Item names that say a garment is open at the crotch. Moderated services refuse them on sight, and a tag model takes them as
 *  a request to show it, cutting away the skirt over it, though the garment is only what it is and its look is in the
 *  reference. So they're left out of every prompt. */
const OPEN_NAMES = /crotch[- ]?less ?|(?:open|split)[- ]crotch ?/gi;
export const forModeration = (prompt: string): string => prompt.replace(OPEN_NAMES, "").replace(/ {2,}/g, " ");

/** What to keep out of a tag model's picture where something worn is open at the crotch: its name is never sent, but the
 *  model still draws the garment as the reference has it, and not the skirt cut away to show it. */
const KEEP_COVERED = "crotchless, upskirt, lifted skirt, cut-away skirt";

/** An unmistakable word for a child in text the player wrote, which is theirs to remove rather than ours to rewrite. Found however it's
 *  spelled to hide: with invisible characters in it, accents on it, or letters of another alphabet that look like ours. */
export function youthWord(text: string): string | undefined {
    return /\b(child(ren|like|ish)?|kids?|loli\w*|shota\w*|(pre-?)?teen(s|age|ager|agers)?|under-?age[d]?|toddlers?|infants?|school ?(girl|boy)s?|(young|little) (girl|boy)s?)\b/i.exec(folded(text))?.[0];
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

/** A way to stand for each of those ranges, for a character whose body nothing holds in place. Without one every
 *  photo is the same front-on stance, whoever it is. One is picked at random per photo. They say "free hand", so they
 *  hold in a selfie, where the other hand has the phone, and none names who or what is nearby. Tags go to the tag models. */
export interface Stance { words: string; tags: string; /** Only for someone wearing something with pockets. */ pockets?: true }
export type Bearing = "dominant" | "confident" | "neutral" | "yielding" | "submissive";
export const STANCES: Record<Bearing, Stance[]> = {
    dominant: [
        { words: "weight on one hip, chin lifted, free hand resting at the waist", tags: "hand on hip, chin up" },
        { words: "standing tall, shoulders squared and back, head tilted slightly back so the gaze falls from above", tags: "straight posture, looking down at viewer" },
        { words: "leaning a shoulder against a wall or doorframe, ankles crossed, utterly at ease", tags: "leaning against wall, crossed ankles" },
        { words: "one eyebrow raised, head cocked, free hand lifted in a slow beckoning gesture", tags: "raised eyebrow, beckoning" },
        { words: "stepping toward the camera with an unhurried stride, shoulders loose, eyes fixed ahead", tags: "walking toward viewer" },
        { words: "free hand straightening a cuff or collar, as if inspecting the viewer", tags: "adjusting clothes, hand on collar" },
        { words: "hair tossed back over one shoulder, chin high, a small curl of the lip", tags: "hair over shoulder, chin up" },
    ],
    confident: [
        { words: "weight on one leg, free hand resting at the hip", tags: "hand on hip, weight on one leg" },
        { words: "weight on one leg, free hand tucked into a pocket", tags: "hand in pocket, weight on one leg", pockets: true },
        { words: "free hand tucking hair behind an ear, a self-assured half smile", tags: "tucking hair behind ear, half smile" },
        { words: "mid-stride, glancing toward the camera as if just noticed", tags: "walking, glancing at viewer" },
        { words: "leaning forward a little, engaged and curious, head tilted", tags: "leaning forward, head tilt" },
        { words: "shoulders back in an easy, open stance, glancing slightly to one side", tags: "open stance, looking to the side" },
        { words: "free hand raised in a small, friendly wave", tags: "waving" },
    ],
    neutral: [
        { words: "weight shifted onto one foot, free hand brushing hair behind an ear", tags: "weight on one leg, hand in hair" },
        { words: "head tilted, a small natural smile, free hand lifted in a casual wave", tags: "head tilt, waving" },
        { words: "caught mid-thought, looking off to one side, shoulders loose", tags: "looking to the side, relaxed" },
        { words: "laughing softly, eyes crinkled, free hand loose at the side", tags: "laughing, closed eyes" },
        { words: "easy slouch, free hand loose at the side, one foot turned out", tags: "slouching, relaxed" },
        { words: "easy slouch, free hand in a pocket, one foot turned out", tags: "hand in pocket, relaxed", pockets: true },
        { words: "leaning to one side as if resting, glancing at the camera", tags: "leaning, glancing at viewer" },
    ],
    yielding: [
        { words: "free hand held loosely at the opposite elbow, head slightly bowed", tags: "holding own arm, head down" },
        { words: "free hand twirling a lock of hair, a shy half smile", tags: "hand in hair, shy smile" },
        { words: "shoulders drawn in a little, glancing up through the lashes", tags: "looking up, shy" },
        { words: "feet together, head tilted, a gentle smile", tags: "feet together, head tilt, gentle smile" },
        { words: "free hand tucked behind the back, glancing up and away", tags: "hand behind back, looking away" },
        { words: "weight on one foot, toe turned inward, eyes slipping aside", tags: "pigeon-toed, looking away" },
    ],
    submissive: [
        { words: "head bowed, chin tucked, free hand clasped around the other wrist", tags: "head down, own wrist grab" },
        { words: "shoulders drawn in, feet together, standing small and still", tags: "shoulders in, feet together" },
        { words: "free hand hanging loosely at the side with the fingers curled, chin tucked, eyes lowered", tags: "arm at side, chin tucked" },
        { words: "bashful, head turned aside, free hand curled near the cheek", tags: "bashful, hand near face, looking away" },
        { words: "free hand fidgeting with the hem of the clothing, hair falling forward", tags: "fidgeting, hair over face" },
        { words: "knees together, standing small, gaze lifted only a little from under the brow", tags: "knees together, looking up" },
    ],
};

export const bearingOf = (dominance: number): Bearing =>
    dominance >= 60 ? "dominant" : dominance >= 20 ? "confident" : dominance <= -60 ? "submissive" : dominance <= -20 ? "yielding" : "neutral";

/** Whether what they wear has pockets to put a hand in: trousers, jeans, shorts, or a jacket, hoodie or coat. Not a skirt, a dress or
 *  leggings, which a hand in a pocket would be drawn into regardless. */
const POCKETED = /jeans|trousers|shorts|pants|jacket|hoodie|blazer|coat|suit/i;
const POCKETLESS = /lace|latex|yoga|harem|legging|bodysuit|swimsuit|catsuit|bikini|babydoll/i;
const hasPockets = (items: Item[]): boolean => items.some(item => {
    const name = `${item.Asset.Name} ${item.Asset.Description ?? ""}`;
    return ["ClothLower", "Cloth", "ClothOuter"].includes(slotOf(item)) && POCKETED.test(name) && !POCKETLESS.test(name);
});

/** One of the stances for how they carry themselves, at random. A hand in a pocket is only for someone who has one. */
export function stanceFor(dominance: number, random: () => number = Math.random, pockets = false): Stance {
    const pool = STANCES[bearingOf(dominance)].filter(stance => pockets || !stance.pockets);
    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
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

/** The colours of an eye, as codes. The newer eyes have a layer each for the white (sclera), the iris and the pupil, which
 *  contact lenses and cosplay change separately. The older ones have one colour, for the iris. */
export type EyePart = "sclera" | "iris" | "pupil";
export interface EyeColors { sclera?: string; iris?: string; pupil?: string; /** Colours of an eye whose layers could not be told apart. */ other?: string[] }
/** BC's eyes with layers number them: the white, the iris, the pupil. Echo's name them. */
const NUMBERED_EYE_LAYER: Record<string, EyePart> = { "1": "sclera", "2": "iris", "3": "pupil" };
const eyeLayerPart = (name: string): EyePart | undefined =>
    /eyeball|sclera/i.test(name) ? "sclera" : /retina|^iris$/i.test(name) ? "iris" : /pupil/i.test(name) ? "pupil" : undefined;
/** What the eye looks like without being changed, which isn't worth a word. */
const NATURAL_EYE: EyeColors = { sclera: "white", pupil: "black" };

/** A layer's name in BC's colour picker: from Echo's own table for its eyes, which only number their layers and name them
 *  in the picker, else from BC's text file. */
function layerLabel(item: Item, layer: AssetLayer): string | undefined {
    const echo = ECHO_EYE_LAYERS[item.Asset.Name]?.[layer.Name ?? ""];
    if (echo) return echo;
    try {
        if (typeof TextPrefetchFile !== "function") return undefined;
        return TextPrefetchFile("Assets/LayerNames.csv").getOptional(`${item.Asset.DynamicGroupName ?? item.Asset.Group.Name}${item.Asset.Name}${layer.Name ?? ""}`);
    } catch {
        return undefined;
    }
}

export function eyeColors(item: Item): EyeColors {
    const set = item.Color;
    const layers = (item.Asset.Layer ?? []).filter(layer => layer.AllowColorize !== false && !!layer.Name);
    // The game's own numbering is only theirs: other mods number theirs differently.
    const numbered = !isOver(item) && layers.filter(layer => !!NUMBERED_EYE_LAYER[layer.Name!]).length >= 3;
    const parts = layers.map(layer => ({
        layer, part: eyeLayerPart(layerLabel(item, layer) ?? "") ?? eyeLayerPart(layer.Name!) ?? (numbered ? NUMBERED_EYE_LAYER[layer.Name!] : undefined),
    })).filter((entry): entry is { layer: AssetLayer; part: EyePart } => !!entry.part);
    if (!parts.length) {
        // Not telling which colour is which is better than guessing.
        if (isOver(item) && layers.length > 1) return { other: visibleColors(item).map(hexOf).filter((c): c is string => !!c) };
        return { iris: colorsOf(item).map(hexOf).find(c => !!c) };
    }
    const colors: EyeColors = {};
    for (const { layer, part } of parts) {
        if (colors[part]) continue;
        // One colour for the whole item is the iris's. A layer left at "Default" has its own, if it has one.
        const chosen = Array.isArray(set) ? set[layer.ColorIndex ?? 0] : part === "iris" ? set : undefined;
        colors[part] = hexOf(!chosen || chosen === "Default" ? (layer as { Color?: string[] }).Color?.[0] : chosen);
    }
    return colors;
}

const EYE_PART_WORD: Record<EyePart, { one: string; many: string }> = {
    iris: { one: "eye", many: "eyes" }, pupil: { one: "pupil", many: "pupils" }, sclera: { one: "sclera", many: "sclera" },
};
const EYE_PARTS = ["iris", "pupil", "sclera"] as const;

/** The part's colour if it says something: a white sclera or black pupil is what eyes look like anyway. */
const notable = (part: EyePart, color?: string) => color && colorName(color) !== NATURAL_EYE[part] ? color : undefined;

/** Both eyes (BC draws each on its own), as a line for the description and the tags. They're one entry when alike. */
function eyesText(left: EyeColors, right: EyeColors): { description: string; tags: string[] } {
    const alike = EYE_PARTS.every(part => left[part] === right[part]) && (left.other ?? []).join() === (right.other ?? []).join();
    /** "blue iris #6b82a2, red sclera #aa0000" */
    const detail = (colors: EyeColors) => EYE_PARTS.map(part => {
        const color = part === "iris" ? colors.iris : notable(part, colors[part]);
        return color && colorName(color) ? `${colorName(color)} ${part} ${color}` : "";
    }).concat(colors.other?.length ? [`colours ${colors.other.map(c => shade(c) ?? c).join(", ")}`] : []).filter(v => !!v).join(", ");
    const name = (color?: string) => color && colorName(color);
    if (alike) {
        const text = detail(left);
        return {
            description: text ? `Eyes (${text})` : "Eyes",
            tags: EYE_PARTS.map(part => {
                const word = name(part === "iris" ? left.iris : notable(part, left[part]));
                return word ? `${word} ${EYE_PART_WORD[part].many}` : "";
            }),
        };
    }
    const sides = [["left", left], ["right", right]] as const;
    return {
        description: sides.map(([side, colors]) => `${side[0].toUpperCase()}${side.slice(1)} eye (${detail(colors) || "natural"})`).join("; "),
        tags: [
            left.iris !== right.iris ? "heterochromia" : "",
            ...EYE_PARTS.flatMap(part => {
                const [l, r] = sides.map(([, colors]) => name(part === "iris" ? colors.iris : notable(part, colors[part])));
                if (l === r) return [l ? `${l} ${EYE_PART_WORD[part].many}` : ""];
                return [l ? `${l} left ${EYE_PART_WORD[part].one}` : "", r ? `${r} right ${EYE_PART_WORD[part].one}` : ""];
            }),
        ],
    };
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

/** The poses that put someone down low: the one thing a close shot still takes from the game's pose. */
const LOW_POSES = ["Kneel", "KneelingSpread", "AllFours"];

/** Garments that sit on the torso. BC says how long a top is only in its name, and most names say nothing about it, so the
 *  waist is judged from a name only where the name says it outright; otherwise the reference picture is what decides. */
const WAIST_SLOTS = ["Cloth", "ClothOuter", "Suit", "Corset"];
/** Names that say outright the midriff is bare. */
const SAYS_BARE = /crop|midriff|bikini|bandeau|bralette|belly/i;

/** What is at the waist: "covered" where a corset or a dress, gown or the like is worn, "bare" where nothing is worn on the torso
 *  or every top says it is cropped, and otherwise "reference": nothing is known, and the picture shows it. */
export function waistOf(items: Item[]): Waist {
    const tops = items.filter(item => WAIST_SLOTS.includes(slotOf(item)));
    if (!tops.length) return "bare";
    const nameOf = (item: Item) => `${item.Asset.Name} ${item.Asset.Description ?? ""}`;
    if (tops.some(item => slotOf(item) === "Corset" || reachesLegs(slotOf(item), nameOf(item)))) return "covered";
    return tops.every(item => SAYS_BARE.test(nameOf(item))) ? "bare" : "reference";
}

/** The poses that hold the hands behind the back. */
const ARMS_BEHIND = ["BackBoxTie", "BackCuffs", "BackElbowTouch", "Hogtied"];

/** Poses a player picks for how they stand, that no item forces. */
const CHOSEN_POSES = ["LegsOpen", "LegsClosed"];

/** The pose as drawn, which includes what items force (bound arms, kneeling), not only what was chosen. */
function poseText(C: Character, poses: readonly string[] = posesOf(C)): string {
    const named = poses.filter(p => !p.startsWith("Base")).map(p => POSE_WORDS[p] ?? words(p)).filter(p => !!p);
    return [...new Set(named)].join(", ") || "standing";
}

/** BC colours the skin on its body parts. The upper body is the main one, and the others stand in if it's missing. */
const SKIN_SLOTS = ["BodyUpper", "BodyLower", "Head"];

/** Skin is one of BC's three presets or a custom colour, which may be a fantasy one. It's on the body, which isn't
 *  otherwise described. */
function skinTone(C: Character, withHex = false): string {
    const body = SKIN_SLOTS.map(slot => C.Appearance.find(item => item.Asset.Group.Name === slot)).find(item => !!item);
    if (!body) return "";
    const color = colorsOf(body)[0] ?? "Default";
    const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
    if (!hex) return color === "Black" ? "dark skin" : color === "Asian" ? "light tan skin" : "fair skin";
    const fantasy = /green|blue|purple|aqua/.exec(colorName(`#${hex}`) ?? "");
    const code = withHex ? ` (#${hex.toLowerCase()})` : "";
    if (fantasy) return `${colorName(`#${hex}`)} skin${code}`;
    const [r, g, b] = hex.match(/../g)!.map(pair => parseInt(pair, 16));
    const light = (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
    return `${light > 0.7 ? "fair" : light > 0.45 ? "tan" : "dark"} skin${code}`;
}

/** The name of the option a "typed" item is set to, such as "BoxTie". */
function typeName(item: Item): string {
    const record = item.Property?.TypeRecord;
    if (!record) return "";
    const data = typeof TypedItemDataLookup === "undefined" ? undefined : TypedItemDataLookup[`${item.Asset.Group.Name}${item.Asset.Name}`];
    return data?.options[record[data.name]]?.Name ?? "";
}

/** A lipstick kiss mark is a modular item whose layers are its places: forehead (f), left cheek (c), right cheek (r), the
 *  right side of the neck (n) and the left (l). Each is on when its option is 1, except the right cheek's, which is inverted:
 *  0 is the one that shows, and a mark with nothing set draws that. */
const KISS_PLACES: { key: string; on: number; place: string }[] = [
    { key: "f", on: 1, place: "the forehead" },
    { key: "c", on: 1, place: "the left cheek" },
    { key: "r", on: 0, place: "the right cheek" },
    { key: "l", on: 1, place: "the left side of the neck" },
    { key: "n", on: 1, place: "the right side of the neck" },
];
const isKissmark = (item: Item) => item.Asset.Name === "Kissmark";

/** Where a kiss mark shows. One over a gag (the mouth's own slot) has no places: it is a print on the mouth. */
export function kissmarkPlaces(item: Item): string[] {
    if (item.Asset.Group.Name.startsWith("ItemMouth")) return ["the mouth, printed over the lips"];
    const record = (item.Property?.TypeRecord ?? {}) as Record<string, number>;
    return KISS_PLACES.filter(({ key, on }) => (record[key] ?? 0) === on).map(({ place }) => place);
}

function kissmarkVariant(item: Item): string | undefined {
    const places = kissmarkPlaces(item);
    if (!places.length) return undefined;
    const list = places.length > 1 ? `${places.slice(0, -1).join(", ")} and ${places.at(-1)}` : places[0];
    return `lipstick kiss marks on ${list}`.replace("on the mouth, printed over the lips", "printed over the mouth");
}

/** BC's splatters are a modular item like a kiss mark, each spot on when its option is 1. Neither its name nor its slot says
 *  where they are, so the spots do, both for the words and for which shots they're in. */
const SPLATTER_SPOTS: { keys: string; place: string; regions: Region[] }[] = [
    { keys: "abc", place: "the forehead", regions: ["head"] },
    { keys: "def", place: "the face", regions: ["head"] },
    { keys: "o", place: "the mouth", regions: ["head", "jaw"] },
    { keys: "ghijr", place: "the chest", regions: ["chest"] }, // r is the nipple drip
    { keys: "klmn", place: "the tummy", regions: ["waist"] },
    { keys: "pq", place: "the inner thighs", regions: ["hips", "thighs"] }, // front and back, both drawn between the legs
];
const isSplatter = (item: Item) => item.Asset.Name === "Splatters";

function splatterSpots(item: Item) {
    const record = (item.Property?.TypeRecord ?? {}) as Record<string, number>;
    return SPLATTER_SPOTS.filter(({ keys }) => [...keys].some(key => record[key] === 1));
}

function splatterVariant(spots: typeof SPLATTER_SPOTS): string | undefined {
    const places = spots.map(spot => spot.place);
    if (!places.length) return undefined;
    return `glossy drips on ${places.length > 1 ? `${places.slice(0, -1).join(", ")} and ${places.at(-1)}` : places[0]}`;
}

/** BC's "Glitter" is face glitter, but its freckle styles are freckles: a model asked for glitter would paint sparkles. */
const FRECKLE_TYPE = /^(Mid|Split)?Freckles(Small)?$/;
const isFreckles = (item: Item) => item.Asset.Name === "Glitter" && FRECKLE_TYPE.test(typeName(item));

/** Where on the face freckles are, and how large, from the glitter's style: "MidFrecklesSmall" is small ones on the nose. */
function frecklesVariant(type: string): string | undefined {
    const [, place, small] = FRECKLE_TYPE.exec(type)!;
    return [place === "Mid" ? "across the nose" : place === "Split" ? "on the cheeks" : "", small ? "small" : ""].filter(v => !!v).join(", ") || undefined;
}

/** How a multi-way item is set, such as a rope's "box tie". Only BC's "typed" items name their options usefully. */
function variant(item: Item): string | undefined {
    if (isKissmark(item)) return kissmarkVariant(item);
    if (isFreckles(item)) return frecklesVariant(typeName(item));
    if (isRunningMascara(item)) return undefined; // said by its name
    const text = words(typeName(item));
    // A one or two letter name is a mod's own code for a style, and says nothing.
    return /^(|none|default|basic|normal|type|.{1,2})$/.test(text) ? undefined : grownUp(text);
}

/** A crafted item's own name and description. They're players' own words, so only sent if asked for, and without
 *  member numbers. Names stay: crafters use them in their descriptions ("a rose gold poinsettia"). */
function craftText(item: Item): string | undefined {
    const craft = item.Craft;
    if (!craft) return undefined;
    const clean = (text: string) => youthWord(text) ? "" : grownUp(withoutNumbers(plainText(text)).replace(/\s+/g, " ")).slice(0, 100);
    const parts = [craft.Name ?? "", craft.Description ? CraftingDescription.Decode(craft.Description) : ""].map(clean).filter(p => !!p);
    return parts.length ? `"${parts.join(": ")}"` : undefined;
}

/** Text without member numbers, which identify a player. Crafted text keeps names: a nickname is often an ordinary word that a
 *  description uses as one ("a rose gold poinsettia"), and cutting it out would leave the line broken. */
function withoutNumbers(text: string): string {
    return text.replace(/\d{4,}/g, "");
}

/** Text without member numbers or the names of anyone here: what someone says of themselves for photos of them may name people,
 *  who aren't for an outside service. */
function withoutNames(text: string): string {
    const names = [Player, ...(ChatRoomCharacter ?? [])].flatMap(c => [c?.Name, c?.Nickname]).filter((n): n is string => !!n);
    return names.reduce((result, name) => result.replace(
        new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:'s)?(?!\\p{L})`, "giu"), ""), withoutNumbers(text));
}

/** A player's own words for a prompt, made safe to put in one: on one line, without anything a template or the sent-prompt view
 *  reads as its own ({{ }}, === headings), without names, and cut to `max`. Anything age-themed and the whole of it goes:
 *  that's theirs to remove, not ours to rewrite around. */
export function cleanOwnText(value: unknown, max: number): string {
    if (typeof value !== "string") return "";
    // Control characters are what's being removed.
    // eslint-disable-next-line no-control-regex
    const text = plainText(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/[{}<>`]|={2,}/g, "").replace(/\s+/g, " ").trim();
    if (!text || youthWord(text) || ageText(text)) return "";
    return grownUp(withoutNames(text)).replace(/\s+/g, " ").replace(/^[\s,;:.]+|[\s,;]+$/g, "").slice(0, max).trim();
}

/** "My character", read and checked: what someone says of themselves for photos of them. */
export interface SelfView {
    hideItems: boolean;
    description: string;
    demeanour: string;
    bust: SelfBust;
    look: SelfLook;
    avoid: string[];
    craft: SelfCraft;
}
export const NO_SELF: SelfView = { hideItems: false, description: "", demeanour: "", bust: "", look: "", avoid: [], craft: "" };

const BUSTS: readonly SelfBust[] = ["", "unsaid", "flat", "Small", "Normal", "Large", "XLarge"];
const LOOKS: readonly SelfLook[] = ["", "female", "male", "neutral"];
const CRAFTS: readonly SelfCraft[] = ["", "always", "never"];
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T => allowed.includes(value as T) ? value as T : allowed[0];

/** What `C` says of themselves, from their shared settings. Someone else's came from their client, which may be any version
 *  or none of ours, so every field is checked and cleaned here, each time. */
export function selfOf(C: Character): SelfView {
    const raw: unknown = (C as { LSCG?: { PhotoArtModule?: { self?: unknown } } }).LSCG?.PhotoArtModule?.self;
    if (!raw || typeof raw !== "object") return NO_SELF;
    const own = raw as Record<string, unknown>;
    const avoid = typeof own.avoid === "string"
        ? [...new Set(own.avoid.slice(0, SELF_LIMITS.avoid).split(/[,;\n]/).map(part => cleanOwnText(part, 40).toLowerCase()).filter(part => !!part))].slice(0, 12)
        : [];
    return {
        hideItems: own.hideItems === true,
        description: cleanOwnText(own.description, SELF_LIMITS.description),
        demeanour: cleanOwnText(own.demeanour, SELF_LIMITS.demeanour),
        bust: oneOf(own.bust, BUSTS),
        look: oneOf(own.look, LOOKS),
        avoid,
        craft: oneOf(own.craft, CRAFTS),
    };
}

/** The player's chosen pronouns, in words, and the tag a tag-based model takes for them. They/them gets no tag. */
const PRONOUNS: Record<string, { words: string; tag: string }> = {
    SheHer: { words: "she/her", tag: "female" },
    HeHim: { words: "he/him", tag: "male" },
    TheyThem: { words: "they/them", tag: "" },
};
const pronounsOf = (C: Character) => PRONOUNS[C.GetPronouns?.() ?? "TheyThem"] ?? PRONOUNS.TheyThem;

/** BC's bust sizes, from the upper body asset that's worn. Flat ones aren't here: build() says those outright. */
const BUST_SIZES: Record<string, { words: string; tag: string; keep?: string; avoid?: string }> = {
    Small: { words: "small bust", tag: "small breasts", keep: "small, about an A to B cup", avoid: "medium breasts, large breasts, huge breasts, gigantic breasts" },
    Normal: { words: "medium bust", tag: "medium breasts", keep: "medium, about a B to C cup", avoid: "large breasts, huge breasts, gigantic breasts" },
    Large: { words: "large bust", tag: "large breasts" },
    XLarge: { words: "very large bust", tag: "huge breasts" },
};

/** The bust size of a character who isn't drawn masculine. Nothing for a flat chest or a name BC adds later. */
function bustSize(C: Character, self: SelfView = NO_SELF): { words: string; tag: string; keep?: string; avoid?: string } | undefined {
    if (self.bust === "unsaid" || self.bust === "flat") return undefined;
    if (self.bust) return BUST_SIZES[self.bust]; // their own word, whatever the body
    if (build(C, self).look === "male" || C.IsFlatChested?.()) return undefined;
    const upper = C.Appearance.find(item => item.Asset.Group.Name === "BodyUpper");
    return upper ? BUST_SIZES[upper.Asset.Name] : undefined;
}

/** How they're drawn: their own say first, else by their pronouns. It's said outright, because BC draws every face and body
 *  soft, and models copy that or fall back on a female shape. Models act on visible features and on the words they were
 *  trained on, so the features are spelled out and tag models get their usual tags, but someone is only called a man or a
 *  woman where their pronouns say so. A chest is left as drawn; only a flat body is called flat. */
function build(C: Character, self: SelfView = NO_SELF): { words: string; tags: string; avoid: string; noun: string; look: Look } {
    const { words: pronouns } = pronounsOf(C);
    const gameFlat = C.IsFlatChested?.() ?? false;
    // Their own say over the chest comes first; the game's body only where they've said nothing.
    const flat = self.bust === "flat" || (!self.bust && gameFlat);
    const look: Look = self.look || (pronouns === "he/him" ? "male" : pronouns === "she/her" ? "female" : "neutral");
    const noun = look === "male" && pronouns === "he/him" ? "man" : look === "female" && pronouns === "she/her" ? "woman" : "";
    if (look === "male") {
        const chest = flat ? `a flat ${noun ? "male" : "masculine"} chest with no breasts` : "the chest as the reference shows it";
        return {
            noun, look,
            words: `This character is ${noun ? "an adult man" : "an adult with a masculine appearance"}. The game draws every body with `
                + "the same soft face and curves: do not copy that, even where asked to keep the reference's face and proportions. "
                + `Draw a masculine face with a defined jaw, broad shoulders, narrow hips, ${chest}, `
                + `and ${noun ? "a man's grounded posture" : "a grounded, masculine posture"}, with both feet planted if standing.`,
            tags: `mature male, male focus, masculine, broad shoulders${flat ? ", pectorals" : ""}`,
            avoid: `${flat ? "breasts, cleavage, " : ""}feminine, wide hips, contrapposto`,
        };
    }
    // Picked, or a flat body with they/them: said, or a model falls back on one shape or the other.
    const androgynous = look === "neutral" && (self.look === "neutral" || gameFlat);
    const words = [
        self.look === "female" ? `This character is ${noun ? "an adult woman" : "an adult with a feminine appearance"}: `
            + "draw a feminine face with soft features, and a feminine figure and posture." : "",
        androgynous ? "This character is an adult with an androgynous appearance: draw a face and build that read as neither "
            + "distinctly masculine nor feminine, with balanced features, a softly defined jaw, and shoulders and hips of similar width." : "",
        flat ? "This adult character has a flat chest with no breasts: keep it that way." : "",
    ].filter(v => !!v).join(" ");
    const tags = [look === "female" ? "mature female" : "", androgynous ? "androgynous" : "", flat ? "pectorals" : ""].filter(v => !!v).join(", ");
    return { noun, look, words, tags, avoid: flat ? "breasts, cleavage" : "" };
}

/** BC backgrounds where there'd be a mirror to take a selfie in, judged by name. A room with a custom picture is judged
 *  by the BC background under it, which is also what the photo shows. */
const MIRROR_ROOM = /^(?!asylum).*(bathroom|bedroom|boudoir|dressing|boutique|lingerie|salon|lockerroom|shower|gymnasium|ballet)/i;

/** Where a selfie is always in the mirror over the sink, never at arm's length. */
const BATHROOM = /^(?!asylum).*bathroom/i;

export const ARMS_LENGTH = "The view is from the phone itself: it is taking the picture, so it can't be seen. No mirror, and no "
    + "phone or camera in any hand of whoever is taking it.";
export const IN_A_MIRROR = "Show it as a reflection, with the phone in the taker's hand and part of the mirror's frame or edge in view, "
    + "so it clearly reads as one.";

/** What covers the eyes and the mouth, if anything. Told to keep the face, its eye colour and a steady gaze, a model draws eyes
 *  over a blindfold, so what covers them is said instead.
 *  - Eyes: BC marks a blindfold or hood by the sight it takes (a Blind effect), not by hiding the eyes: only lenses hide them,
 *    and lenses draw eyes of their own, so they never count, even blacked out.
 *  - Mouth: about every gag hides the mouth, but a ball, ring or bit gag draws its own open mouth around it, lips and all.
 *    Only a mask or a gag that lies over the mouth (tape, a panel, a muzzle) covers it. */
export interface Covered { eyes?: Item; mouth?: Item }
const BLINDS = /^Blind(Light|Normal|Heavy|Total)$/;
const MOUTH_COVERS = /tape|panel|muzzle|mask|cover|plate|shield|stitch|glue|otm|veil|scarf|bandana/i;
const hideList = (item: Item): readonly string[] => [...(item.Asset.Hide ?? []), ...(item.Property?.Hide ?? [])];
const effectList = (item: Item): readonly string[] => [...(item.Asset.Effect ?? []), ...(item.Property?.Effect ?? [])];
const nameOf = (item: Item) => `${item.Asset.Name} ${item.Asset.Description ?? ""}`;
export function coveredFeatures(items: Item[]): Covered {
    return {
        // A mod's blindfold may say nothing of sight: its name still says what it is.
        eyes: items.find(item => !/lens/i.test(nameOf(item))
            && (effectList(item).some(effect => BLINDS.test(effect)) || /blindfold/i.test(nameOf(item)))),
        mouth: items.find(item => hideList(item).includes("Mouth") && !/exposed|hook/i.test(nameOf(item))
            && (baseGroup(item) === "Mask" || MOUTH_COVERS.test(nameOf(item)))),
    };
}

/** What asks for the eyes or the mouth, in a list such as "commanding, poised, direct gaze, knowing smile". */
const EYE_WORDS = /\bgaze\b|\blook(s|ing)?\b|\bglanc|eye contact|\beyes?\b|wide-eyed/i;
const MOUTH_WORDS = /smil|smirk|grin|laugh|\blips?\b|pout/i;
const BROW_WORDS = /brow/i;
/** Drops the parts of a list that ask for what's covered. */
const uncovered = (text: string, covered: { eyes?: unknown; mouth?: unknown; brows?: unknown; expression?: unknown }, separator = ", "): string => text.split(separator)
    .filter(part => !(covered.eyes && EYE_WORDS.test(part)) && !(covered.mouth && MOUTH_WORDS.test(part))
        && !(covered.brows && BROW_WORDS.test(part)) && !(covered.expression && /expression/i.test(part))).join(separator);

/** A photo of yourself is a selfie, if your arms were free to take one. With their eyes covered they face the lens, but can't look into it. */
function selfie(C: Character, items: Item[], zone: PhotoZone, blind = false): string {
    const tied = items.some(item => ["ItemArms", "ItemHands"].includes(slotOf(item)) && item.Asset.IsRestraint)
        || posesOf(C).some(pose => ["BackBoxTie", "BackCuffs", "BackElbowTouch", "Yoked", "OverTheHead", "Hogtied", "AllFours"].includes(pose));
    if (!C.IsPlayer?.() || tied) return "";
    // Where their face isn't in the shot, or they're not looking its way, there's no looking into the lens.
    const looks = facesCamera(zone);
    return mirrorShot
        ? `This is a mirror selfie, taken by the character. ${IN_A_MIRROR}${looks ? blind ? " The character faces the mirror." : " The character looks at the phone or into the mirror." : ""}`
        : `This is a selfie, taken by the character at arm's length. ${ARMS_LENGTH}${looks ? blind ? " The character's face is turned toward the lens." : " The character looks into the lens." : ""}`;
}

export interface PromptValues {
    /** Whether a picture of yourself is in a mirror, rather than at arm's length. */
    mirror?: boolean;
    /** Whether what's behind them is the room's custom picture, which only a model shown the photo can know. */
    customRoom?: boolean;
    /** The poses it could have been in, and the one it is, for choosing another. */
    poses?: PartPose[];
    part?: PartPose;
    /** An instruction to frame it as a selfie, if it was one. */
    selfie: string;
    /** How it's framed, for a selfie or a photo of one part of them. Empty for a photo of someone else, whole. */
    frame: string;
    /** Where the camera is, varied from photo to photo. */
    view: string;
    description: string;
    tags: string;
    pose: string;
    background: string;
    attitude: string;
    pronouns: string;
    /** The expression they're wearing, as much as this shot says of it, and whether their mouth is set. */
    wornFace?: { words: string; tags: string; mouth: boolean };
    /** For tag-based models: expression and gaze as tags. */
    mood: string;
    /** The part of the tags saying how they're held, to be weighted up. Empty if nothing holds them. */
    held: string;
    /** One plain sentence of who is where, which tags can't say. */
    scene: string;
    /** A sentence about the body, where a model would otherwise get it wrong. */
    body: string;
    /** Their Dominant (positive) or submissive (negative) reputation, -100 to 100. */
    dominance?: number;
    /** Whether they're down low: kneeling, or on all fours. */
    low?: boolean;
    /** The stance suggested for them, kept to be taken back out of what's said when it doesn't fit the shot. */
    stance?: Stance;
    /** What to keep out, for backends that take that separately. */
    avoid: string;
    /** Extra things for a tag model to keep out because of what is worn (see KEEP_COVERED), sent to those only: a service that
     *  moderates refuses the very words. */
    covers: string;
    /** How to pose them, for a shot of the whole body. Empty for a close one, whose framing says it. */
    posing: string;
    /** Perspective, anatomy and quality advice for this kind of shot, a line each. */
    guards: string;
    /** What the reference decides: a shot without the face doesn't ask for the face kept. */
    fidelity?: string;
    /** Whether the face is out of the picture, as it is in one of a hand or the feet. */
    faceless?: boolean;
}

/** What the templates' placeholders stand for. Worn things go by their asset name and colour: no character names,
 *  member numbers or crafted text, which are other players' own words and identities. */
/** The last pose given to each kind of close shot, so the next one differs. */
const lastPart: Partial<Record<PhotoZone, PartPose>> = {};

/** Forgets what the last close shots were posed as, so the next is chosen freely. */
export const forgetPoses = (): void => { for (const zone of Object.keys(lastPart) as PhotoZone[]) delete lastPart[zone]; };

/** The game draws every bare foot pointing down, as if in heels, so everyone in the reference looks to be on tiptoe. A model
 *  copies it unless told it's only how the game draws them, and what unshod feet really do. */
const UNSHOD_STANCE = "In the reference, feet without shoes are drawn pointing down on tiptoe, as if in heels: that is only how the game draws them, "
    + "so do not copy it. Unshod feet rest naturally: soles flat on the floor, the weight shifting onto one foot while the other is relaxed, "
    + "flat too, or with its heel lifted a little, its toes tipped up, or crossed over the other, as a barefoot person really stands.";

/** The first half of that, for a shot of the feet, whose pose is named in its framing: the warning is needed (the reference crop is
 *  nothing but those tiptoe feet), the advice on how to stand would only contradict the pose. */
const UNSHOD_NOT_TIPTOE = "In the reference, feet without shoes are drawn pointing down on tiptoe, as if in heels: that is only how the game draws them, "
    + "so do not copy it. The feet rest as the pose says.";

/** Said for a close shot: no whole-body advice, as there is no body to see. */
const CANDID_CLOSE = "Keep it natural and candid, as if caught in a moment rather than posed, and nothing held stiffly or balanced impossibly.";

/** Whether they're bound or held: something restraining is showing, or BC says they can't move. */
export const isRestrained = (C: Character): boolean =>
    !!C.IsRestrained?.() || C.Appearance.some(item => item.Asset.IsRestraint && shows(C, item));

export interface DescribeOptions {
    /** Whether crafted item names and descriptions are included. */
    craft?: boolean;
    /** Whether items moved, scaled, turned or faded from how they're normally drawn are left out (see adjusted). */
    skipAdjusted?: boolean;
}

const isLips = (item: Item) => baseGroup(item) === "Mouth";
/** A part of the body that's described for its colour: hair, eyes or lips. */
const isBody = (item: Item) => DESCRIBED_BODY_SLOTS.includes(baseGroup(item));
const isEye = (item: Item) => EYE_SLOTS.includes(baseGroup(item));

/** How one worn item is put into words in one shot. */
interface ItemWording {
    /** What it's called: "Bandana", "Wig", "Drips". */
    name: string;
    /** How it's set, or where on the body it is: "box tie", "glossy drips on the chest". */
    style?: string;
    /** Its colours as the description says them, with their codes where the shade matters. */
    colors: string[];
    /** Its main colour, for tags. */
    color?: string;
    /** Where on the body it is, which decides the shots it's in. */
    regions: Region[];
    /** Whether it's said and coloured as hair. */
    hair: boolean;
    /** What tag-based models are told of it. */
    tags: string[];
    /** Its entry in the description, given the name of what it's under and what its crafter said of it. */
    /** `spots` names only the piercings there; without it, all of them. */
    entry(under?: string, craft?: string, spots?: PiercingSpot[]): string;
}

/** Every way a worn item is reworded for the prompt. The description, a close shot's list of what to keep, the notes on what
 *  covers the face and the tags all read this, so what an item is called or said to be is changed here. (What the restraints
 *  and pet gear add up to is in tags.ts.) */
function itemWording(C: Character, items: Item[], { zone, covered, mirrorButt }: { zone: PhotoZone; covered: Covered; mirrorButt: boolean }): (item: Item) => ItemWording {
    // A mask that shows only as its wig is hair, and is named and coloured as that.
    const wigs = new Set(items.filter(item => wornAsWig(C, item)));
    // Each eye is its own item. They're described together, where the first of them is, unless they differ.
    const eyeItems = items.filter(isEye);
    const [firstEye] = eyeItems;
    const eyes = firstEye && (() => {
        const colors = (slot: string) => { const item = eyeItems.find(i => baseGroup(i) === slot); return item && eyeColors(item); };
        const left = colors("Eyes") ?? colors("Eyes2")!;
        return eyesText(left, colors("Eyes2") ?? left);
    })();
    // Hair, eyes and some shoes are only numbered ("Style 1"), so they go by their slot's name.
    // "Splatters" reads as paint thrown about: they're named for what they look like.
    const nameFor = (item: Item) => wigs.has(item) ? "Wig" : isFreckles(item) ? "Freckles" : isSplatter(item) ? "Drips" : grownUp(slotName(item,
        isBody(item) || /^style ?\d+$/i.test(item.Asset.Description) ? overless(item.Asset.Group.Description) : item.Asset.Description));
    const top = items.filter(item => CHEST_SLOTS.includes(slotOf(item))).sort((a, b) => drawnAt(b) - drawnAt(a))[0];

    const wording = (item: Item): ItemWording => {
        const hair = baseGroup(item).startsWith("Hair") || wigs.has(item);
        const name = nameFor(item);
        const regions: Region[] = isSplatter(item) ? splatterSpots(item).flatMap(spot => spot.regions)
            : regionsOf(baseGroup(item).split("_")[0], `${item.Asset.Name} ${item.Asset.Description ?? ""}`, overless(item.Asset.Group.Description));
        // Of a splatter's spots, only those in the picture are said, and not the mouth's where it's covered.
        const style = isSplatter(item)
            ? splatterVariant(splatterSpots(item).filter(spot => (mirrorButt || zoneShows(zone, spot.regions)) && !(covered.mouth && spot.keys === "o")))
            : variant(item);

        const visible = wigs.has(item) ? visibleColors(item, layer => WIG_LAYER.test(layer.Name ?? "")) : visibleColors(item);
        // Splatters left at the default colour are drawn white.
        const set = isSplatter(item) && !visible.some(c => colorName(c)) ? ["#ffffff"] : visible;
        // The lips' own colour is the first: the rest belong to a ring in the lip. Where the shade matters, its code goes too.
        const own = isLips(item) ? colorsOf(item).slice(0, 1) : set;
        // Close on the eyes or mouth, makeup's exact shade matters too, and the reference is too small to read it from.
        const exact = isBody(item) || ((zone === "eyes" || zone === "mouth") && FACE_SLOTS.includes(baseGroup(item)));
        const colors = [...new Set(own.map(c => exact ? shade(c, hair) : colorName(c, hair)).filter((c): c is string => !!c))].slice(0, 3);
        const color = own.map(c => colorName(c, hair)).find(c => !!c);
        const nails = nailsOf(item);

        // A decal's name isn't sent: models letter it wherever they like, and "Hogtied" as a tag would pose them so.
        const decal = slotOf(item) === "Decals" || textOnlyBib(item); // a bib worn for its lettering reads as printed lettering

        const pierced = piercingsOf(item, baseGroup(item));
        // Close on the eyes or mouth, only the piercings in the frame are tagged: an ear tagged there has it drawn.
        const piercedTags = pierced.filter(({ spot }) => !IN_FRAME[zone] || IN_FRAME[zone]!.includes(spot)).flatMap(found => found.tags);
        // A piercing set is only its piercings: its own name says nothing more.
        const chosenSet = isPiercingSet(item) && !!item.Property?.TypeRecord;

        const tags = (): string[] => {
            if (decal) return top ? ["print shirt"] : [];
            if (chosenSet) return piercedTags;
            if (eyes && isEye(item)) return item === firstEye ? eyes.tags.filter(tag => !!tag) : [];
            if (isBody(item)) return [color ? `${color} ${BODY_PART_WORD(baseGroup(item))}` : "", ...piercedTags].filter(v => !!v);
            const nailTags = nails.map(({ word, color: fill }) => [fill && colorName(fill), word].filter(v => !!v).join(" "));
            if (item.Asset.Name === "Fingernails") return nailTags;
            const tag = [color, name.toLowerCase().replace(/ ?\d+$/, "")].filter(v => !!v).join(" ");
            return [tag, style ?? "", ...nailTags, ...piercedTags].filter(v => !!v);
        };

        const entry = (under?: string, craft?: string, spots?: PiercingSpot[]): string => {
            const said = pierced.filter(({ spot }) => !spots || spots.includes(spot)).map(found => found.said);
            if (chosenSet && !said.length) return "";
            if (eyes && isEye(item)) return item === firstEye ? eyes.description : "";
            if (isLips(item) && !colors.length && !said.length) return ""; // uncoloured, unpierced lips are nothing to say
            if (decal) return `Printed logo on the chest${top ? ` of the ${nameFor(top)}` : ""} (copy it from the picture)`;
            const group = item.Asset.Group;
            const details = [
                ...nails.map(nailWords),
                isLips(item) ? "" : style, // a ring in the lip is not something to read as a style
                group.Category === "Item" ? `on ${words(group.Description || group.Name.replace(/^Item/, ""))}` : "",
                colors.join(" and "),
                said.length ? `with ${said.join(", ")}` : "",
                // Faded part way: drawn solid, it would hide what the reference shows through it.
                !isBody(item) && sheer(item) ? "see-through" : "",
                under ? `under the ${under}${ONLY_AS_SHOWN}` : "",
                isCollarCharm(item) ? (SIDE_UNIT.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`)
                    ? "fastened to the side of the collar, on top of it, a part of the collar and never a separate necklace, never under the collar"
                    : HANGS.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`)
                    ? "hangs from a ring at the front of the collar, resting over the collar and the skin below it, joined to the collar and never a separate necklace or chain, never under the collar"
                    : "fastened to the front of the collar, on top of it, a part of the collar and never a separate necklace, never under the collar") : "",
                isFootless(item) ? "loose and slouchy, covering the heel, ending above the toes, with nothing worn under or below it" : "",
                isHarem(item) ? "sheer, featherlight chiffon, nearly see-through, with the skin or any clothing underneath clearly visible through it, light and fluid, fitting and draping as the reference shows, never opaque or thick" : "",
                isLegSleeve(item) ? "a sleeve of it worn from the thigh down to the ankle, not leggings, ending at the ankle bone, with the whole foot bare: heel, sole and toes, and nothing worn under or below it" : "",
                craft,
            ].filter(v => !!v);
            // Without its slot, too: "Body Markings" would have them drawn as a tattoo.
            const label = isLips(item) || wigs.has(item) || isSplatter(item) ? name : withSlot(item, name);
            return details.length ? `${label} (${details.join(", ")})` : label;
        };

        return { name, style, colors, color, regions, hair, tags: tags(), entry };
    };

    const known = new Map<Item, ItemWording>();
    return item => known.get(item) ?? (known.set(item, wording(item)), known.get(item)!);
}

/** `minDominance` lifts how they carry themselves to at least that, for a picture where who they are with calls for it.
 *  `options` may be just whether crafted text is included, as it once was. */
export function promptValues(C: Character, options: DescribeOptions | boolean = false, zone: PhotoZone = "body", minDominance = -Infinity, chosen?: PartPose): PromptValues {
    const described: DescribeOptions = typeof options === "boolean" ? { craft: options } : options;
    const { craft: craftAllowed = false, skipAdjusted = false } = described;
    // What they say of themselves decides over what the game's appearance and the photographer's settings would.
    const self = selfOf(C);
    const includeCraft = self.craft === "never" ? false : self.craft === "always" ? true : craftAllowed;
    const dominance = Math.max(minDominance, getDominance(C));
    // A moved or faded item is left out as though not worn, so nothing else said contradicts the picture: shoes faded to
    // nothing aren't footwear. What the photo may be sent to is still judged from all of it (see contentCheck).
    const items = worn(C, skipAdjusted);
    // What this kind of shot is of decides what is said about the character: a hand has no hair or shoes in it.
    const needs = shotNeeds(zone);
    const hangsOver = (item: Item) => !!needs.reaches && reachesLegs(slotOf(item), `${item.Asset.Name} ${item.Asset.Description ?? ""}`);
    // From behind, bound arms put the hands at the back, in the picture: so what's on them is too.
    const handsBehind = zone === "butt" && posesOf(C).some(pose => ARMS_BEHIND.includes(pose));
    // Hogtied they lie on their front, and the view that shows their back is from above.
    const hogtied = zone === "butt" && posesOf(C).includes("Hogtied");
    // What covers the eyes or mouth: nothing then asks for eyes, a gaze or a smile.
    const covered = coveredFeatures(items);
    // The expression they're wearing, from the parts that show: an expression on a hidden mouth isn't in the picture.
    const face = faceOf(C.Appearance.filter(item => EXPRESSION_SLOTS.includes(item.Asset.Group.Name) && shows(C, item)));
    const closed = face.closed && !covered.eyes;
    const selfieText = selfie(C, items, zone, !!covered.eyes || closed || !!face.eyes?.rolled);
    // In a mirror the picture can be of them full length, so all of what they wear is in it.
    const mirrorButt = zone === "butt" && mirrorShot && !!selfieText;
    const wordingOf = itemWording(C, items, { zone, covered, mirrorButt });
    // Where each thing is worn decides whether a close shot shows it. An echo layer can go by any group name, so it is placed as
    // the slot it stands in for: its hair is still hair.
    const regions = (item: Item) => wordingOf(item).regions;
    const onHands = (item: Item) => regions(item).includes("hands");
    // A picture of one hand shows one side: the one most is worn on, and what's worn only on the other is out of frame.
    const sides = zone === "hands" ? items.filter(onHands).map(sideOf).filter(side => !!side) : [];
    const handSide = sides.length ? sides.filter(side => side === "right").length > sides.length / 2 ? "right" : "left" : undefined;
    const inShot = (item: Item) => zoneShows(zone, regions(item)) && zoneSays(zone, baseGroup(item), `${item.Asset.Name} ${item.Asset.Description ?? ""}`) && !(handSide && sideOf(item) && sideOf(item) !== handSide);
    const underCover = (item: Item) => (!!covered.eyes && (isEye(item) || baseGroup(item) === "EyeShadow")) || (!!covered.mouth && isLips(item)) || (closed && isEye(item));
    const shown = items.filter(item => (mirrorButt || inShot(item) || hangsOver(item) || (handsBehind && onHands(item))) && !underCover(item)
        // A splatter with none of its spots in the picture has no style.
        && !(isSplatter(item) && !wordingOf(item).style));
    // A close shot doesn't show how the body is held, so the game's pose is ignored in it, but for one thing: whether they're down
    // low, kneeling (which players use for sitting) or on all fours.
    const zoomed = zone !== "body";
    const low = posesOf(C).filter(pose => LOW_POSES.includes(pose));
    const poses = zoomed ? low : posesOf(C);
    const asState = (item: Item) => ({ item, color: wordingOf(item).color, variant: wordingOf(item).style });
    const state = stateTags(items.map(asState), poses);
    // The tags and the sentence of who is where say only what's in the picture: a collar named in a picture of the feet draws a neck.
    const inFrame = zoomed && !mirrorButt ? stateTags(shown.map(asState), poses) : state;
    const demeanour = self.demeanour || attitude(dominance);
    // A mask over the whole face hides what's painted under it: listed, face paint or lipstick gets drawn over the mask.
    // Only where its face is drawn over the skin: put under it, the face shows, and the mask is only its wig.
    const facesOver = (item: Item) => FACE_COVER.test(nameOf(item)) && !PART_FACE.test(nameOf(item)) && regions(item).includes("head") && maskCoversFace(C, item);
    const expression = faceShown(face, zone, { eyes: covered.eyes, mouth: covered.mouth, mask: items.some(facesOver) });
    // What the face can't show: covered, or for a picture of the eyes alone, the mouth. Nor is anything asked of it that
    // its own expression already settles: theirs decides over how their reputation would have them look. That goes for eyes
    // that are set but left unsaid, too.
    const unseen = {
        eyes: covered.eyes || zone === "mouth" || !!face.eyes, mouth: covered.mouth || expression.mouth || zone === "eyes",
        // Tears or drool alone leave their expression open.
        brows: expression.brows, expression: faceWords({ ...expression, tears: undefined, drool: undefined }),
    };
    const basePose = state.pet?.pose ?? poseText(C, poses);
    // Something is only suggested where nothing holds the body: standing, with no restraint placing a limb. A whole body
    // gets a stance, and feet or a hand get how they're held, which may sit them down.
    // Legs open or closed is how they chose to stand, not something holding them.
    const held = posesOf(C).filter(p => !p.startsWith("Base") && !CHOSEN_POSES.includes(p));
    const free = zoomed ? !state.pet : !state.pet && !held.length && !state.placed.length;
    // A stance is picked to suit their reputation: one they've described themselves wouldn't match it.
    const stance = zone === "body" && free && !self.demeanour ? stanceFor(dominance, Math.random, hasPockets(items)) : undefined;
    // Down low, they're not standing: a pose that has them sit, lounge or lie is chosen.
    const waist = waistOf(items);
    // With the hands behind the back that's the pose: a random one that moves the arms would contradict it.
    // Not wearing shoes is something to say: a model draws heels on anyone it isn't told otherwise.
    const shod = items.some(isFootwear);
    // Warmers leave the foot bare, so only socks proper cover it.
    const socked = items.some(isSock);
    const barefoot = !shod && !socked;
    const warmers = !shod && items.some(isFootless);
    const sleeves = !shod && !warmers && items.some(isLegSleeve);
    // Close on the toes, open-toed shoes leave them as they'd be without: bare, or in their socks.
    const openShoes = zone === "toes" && !items.some(coversToes);
    const posed = free && !handsBehind;
    const longHair = items.some(item => baseGroup(item) === "HairBack" && !/none|bald|shaved/i.test(item.Asset.Name));
    const gagged = !!covered.mouth || items.some(item => /^ItemMouth\d?$/.test(baseGroup(item)));
    // Nothing to do with covered eyes, or with a mouth that has something in or over it.
    const still = (zone === "eyes" && !!covered.eyes) || (zone === "mouth" && gagged);
    // Eyes or a mouth with an expression of their own are only angled, not posed.
    const expressive = zone === "eyes" ? !!(expression.eyes || expression.brows) : zone === "mouth" && !!expression.mouth;
    const part = posed && !still ? chosen ?? partPoseFor(zone, Math.random, low.length > 0, lastPart[zone], mirrorButt, barefoot || warmers, !!selfieText, longHair, expressive) : undefined;
    if (part) lastPart[zone] = part;
    const pose = part?.posture ?? basePose;
    const customRoom = !!customRoomURL();
    // Standing in water on the map: how deep, and in a close shot, whether what it shows is under it, crossed by it or wet.
    const water = (found => found && waterWords(found, low.length > 0, needs.shows))(waterAt(C));
    const background = (customRoom ? CUSTOM_ROOM : grownUp(words(ChatRoomData?.Background ?? "plain"))) + (water?.setting ?? "");
    const drawn = build(C, self);
    const { noun } = drawn;
    // Keeping their appearance out, nothing worn is named, restraints included: the reference shows them.
    const named = self.hideItems ? stateTags([], poses) : inFrame;
    const listed = self.hideItems ? [] : shown;
    const placed = named.placed.length > 1 ? `${named.placed.slice(0, -1).join(", ")} and ${named.placed.at(-1)}` : named.placed[0];
    const framing = framingFor(zone, !!selfieText, part, { blind: !!covered.eyes, shod: openShoes ? items.some(item => isSock(item) && !OPEN_TOED.test(`${item.Asset.Name} ${item.Asset.Description ?? ""}`)) : shod || socked, shoes: shod && !openShoes, warmers, sleeves, mirror: mirrorShot, waist, handsBehind, armsPose: posesOf(C).find(pose => ARMS_BEHIND.includes(pose) && pose !== "Hogtied"), handsDressed: items.some(onHands), hogtied, look: drawn.look, gagged, closed });
    // One worn thing in words: "Hemp Rope (box tie, on arms, white)".
    // What's drawn under a garment over the same part shows only as far as the reference shows it. Named plainly, a garter
    // under a skirt has a model hike the skirt up to show it, whatever the pose.
    const coverRegions = (item: Item): Region[] => facesOver(item) ? [...new Set([...regions(item), "head", "jaw"] as Region[])]
        : reachesLegs(slotOf(item), `${item.Asset.Name} ${item.Asset.Description ?? ""}`) ? [...regions(item), "thighs", "shins"] : regions(item);
    const coverOf = (item: Item): Item | undefined => {
        if (wordingOf(item).hair || isEye(item)) return undefined;
        const onFace = FACE_SLOTS.includes(baseGroup(item));
        if (isBody(item) && !onFace) return undefined;
        const mine = regions(item);
        // Only a solid layer above it hides it: what a faded garment or mask is drawn over still shows.
        return items.filter(other => other !== item && drawnOver(other, item)
            && ((!isBody(item) && COVERING_SLOTS.includes(slotOf(other))) || (onFace && facesOver(other)))
            && coverRegions(other).some(region => mine.includes(region))).sort((x, y) => drawnAt(y) - drawnAt(x))[0];
    };
    // Covered all over by it, and not a garment itself (a shirt under an open jacket still shows): what a tag or a "keep every one"
    // list can't say "only as far as it shows" of, so neither names it.
    const hiddenUnder = (item: Item) => {
        const cover = !COVERING_SLOTS.includes(slotOf(item)) ? coverOf(item) : undefined;
        return !!cover && regions(item).every(region => coverRegions(cover).includes(region));
    };
    const describeItem = (item: Item, spots?: PiercingSpot[]): string => {
        const cover = coverOf(item);
        return wordingOf(item).entry(cover && wordingOf(cover).name, includeCraft ? craftText(item) : undefined, spots);
    };
    // What a close shot must keep on the part it shows, said outright: the reference is small, and models drop or invent details.
    // Not piercings: told to draw every one, a model opens the mouth or turns the head to fit them in.
    // Markings are skin, not something worn: one listed as worn on the waist would bare it through the clothes. Splatters in
    // that slot are different, being drawn over the clothes.
    const kept = listed.filter(item => !hiddenUnder(item)).filter(item => (zoneKeeps(zone, regions(item)) && (baseGroup(item) !== "BodyMarkings" || isSplatter(item))) || hangsOver(item)).map(item => describeItem(item, [])).filter(text => !!text);
    // A picture of the face lists all its jewellery and ear piercings, those past the frame's edge too: a close shot may
    // catch some. Lips and eyebrows out of frame give just their piercings.
    const facial = !self.hideItems && ["eyes", "mouth", "face"].includes(zone) && !items.some(facesOver);
    const beyond = !facial ? [] : items.filter(item => !listed.includes(item) && !underCover(item) && isFaceJewelry(item, baseGroup(item))).map(item => {
        const part = isLips(item) ? "Lip" : baseGroup(item) === "Eyebrows" ? "Eyebrow" : undefined;
        return part ? `${part} piercings (${piercingsOf(item, baseGroup(item)).map(found => found.said).join(", ")})` : describeItem(item);
    });
    // Keeping their appearance out, the game's bust size is part of it: only a size they gave is said.
    const bust = needs.build ? bustSize(C, self.hideItems && !self.bust ? { ...self, bust: "unsaid" } : self) : undefined;
    // What the build says of shoulders, a chest or hips is for a picture with them in it.
    const buildTags = drawn.tags.split(", ").filter(tag => tag === "broad shoulders" ? zoneShows(zone, ["shoulders"]) : tag === "pectorals" ? zoneShows(zone, ["chest"]) : true).join(", ");
    const buildAvoid = drawn.avoid.split(", ").filter(tag => tag === "contrapposto" ? zone === "body" : tag === "wide hips" ? zoneShows(zone, ["hips"]) : true).join(", ");
    // Said outright where the face is in the picture: kept silent, a model fills the gap with eyes.
    const eyesHidden = !!covered.eyes && zoneShows(zone, ["head"]);
    const mouthHidden = !!covered.mouth && zoneShows(zone, ["jaw"]);
    const coverNotes = [
        eyesHidden ? `eyes covered${self.hideItems ? "" : ` by the ${wordingOf(covered.eyes!).name}`}: no eyes are drawn on, through or around it` : "",
        mouthHidden ? `mouth covered${self.hideItems ? "" : ` by the ${wordingOf(covered.mouth!).name}`}: no lips or mouth are drawn on, through or around it` : "",
    ];
    const expressed = faceWords(expression);
    // Close on the face, its expression is part of the framing; for a whole body, part of how they carry themselves.
    const expressionLine = expressed && zone !== "body" ? ` The expression they are wearing, which the picture keeps: ${expressed}. It decides the face, whatever their demeanour suggests.` : "";
    return {
        mirror: mirrorShot,
        customRoom,
        poses: posed && !still && !mirrorButt ? partPoolFor(zone, low.length > 0, mirrorButt, barefoot || warmers, !!selfieText, longHair, expressive) : undefined,
        part,
        selfie: selfieText,
        frame: framing.words + expressionLine + (water?.frame ?? "") + keepFor(zone, kept) + (handSide ? ` The hand in the picture is the character's ${handSide} hand.` : ""),
        fidelity: fidelityFor(zone, !!covered.eyes || closed || zone === "mouth"),
        faceless: !needs.face,
        view: viewFor(zone, !!selfieText, mirrorShot),
        // A smile and a look at the viewer are for a shot with a face in it: in one of a foot they draw the face.
        mood: [faceTags(expression), uncovered([needs.demeanour ? self.demeanour || moodTags(dominance, !!state.pet, state.gagged) : "", stance?.tags].filter(v => !!v).join(", "), unseen)].filter(v => !!v).join(", "),
        held: named.held ? named.tags.join(", ") : "",
        scene: `An adult${noun ? ` ${noun}` : ""}, ${pose}${placed ? `, with ${placed}` : ""}. The setting is the ${background}.`,
        // "Hemp Rope (box tie, on arms, white); Hat: Bandana (white)"
        description: [self.description ? `in their own words: ${self.description}` : "", self.hideItems ? "" : skinTone(C, true), bust?.words, ...listed.map(item => describeItem(item)), ...beyond, ...coverNotes, shod || !needs.footwear ? "" : barefoot ? "no footwear: no shoes, boots or heels" : "no shoes, boots or heels over the socks"].filter(v => !!v).join("; "),
        // For tag-based models: pose and restraints first, then "blonde hair, blue eyes, black skirt". Hair styles are
        // only numbered, so their shape can't be put into words.
        tags: [...new Set([framing.tags, water?.tags ?? "", buildTags, ...named.tags.filter(tag => (tag !== "standing" || (pose === "standing" && zone !== "hands" && zone !== "toes")) && !(part && tag === "legs together") && (zone === "body" || tag !== "natural pose")), self.hideItems ? "" : skinTone(C), bust?.tag ?? "", barefoot && needs.footwear ? "barefoot" : "", eyesHidden ? "covered eyes" : "", mouthHidden ? "covered mouth" : "", ...listed.filter(item => !inFrame.handled.has(item) && !hiddenUnder(item)).flatMap(item => wordingOf(item).tags)].filter(tag => !!tag))].join(", ").split(", ").filter((tag, at, all) => all.indexOf(tag) === at).join(", "), // each tag once
        pose,
        background,
        attitude: !needs.demeanour ? "" : [uncovered(self.demeanour ? demeanour : state.pet ? "playful, pet-like body language, looking up at the viewer" : state.gagged ? demeanour.replace(", knowing smile", "") : demeanour, unseen),
            stance ? `pose: ${uncovered(stance.words, unseen)}` : "",
            // A demeanour is otherwise shown in the face too, and a model would smirk or blush over theirs.
            expressed && zone === "body" ? `facial expression: ${expressed} (keep it: the demeanour is for body language, not the face)` : ""].filter(v => !!v).join("; "),
        pronouns: pronounsOf(C).words,
        wornFace: expressed ? { words: expressed, tags: faceTags(expression), mouth: !!expression.mouth } : undefined,
        dominance,
        low: low.length > 0,
        stance: stance && { ...stance, words: uncovered(stance.words, unseen), tags: uncovered(stance.tags, unseen) },
        // A pose for the feet is given in the framing: weight, hips and "crossed over the other" here would only contradict it.
        posing: (zone === "feet" || zone === "toes") && part ? (needs.footwear && !shod ? UNSHOD_NOT_TIPTOE : "") : [zone !== "body" ? CANDID_CLOSE : expressed ? posingFor(zone).replace("with life in the face and gaze", "with life in the body language, the face as they have it") : covered.eyes ? posingFor(zone).replace("with life in the face and gaze", "with life in the face and body language") : posingFor(zone), needs.footwear && !shod ? UNSHOD_STANCE : ""].filter(v => !!v).join(" "),
        guards: guardsFor(zone, { eyes: !!covered.eyes, mouth: !!covered.mouth, closed }),
        // Models enlarge a bust under a corset or low neckline, and copy the reference's too: smaller sizes are held to.
        body: [needs.build ? drawn.words : "", needs.build && bust?.keep ? `Bust size: ${bust.keep}, modest and in proportion to the frame. This overrides the reference image and its proportions: if the reference looks fuller, draw this size anyway. Do not enlarge, push up or exaggerate it, whatever the clothing, neckline, corset or pose.` : "", needs.build ? state.pet?.words : "",
            self.avoid.length ? `Never draw any of these on this character: ${self.avoid.join(", ")}.` : ""].filter(v => !!v).join("\n\n"),
        covers: items.some(item => new RegExp(OPEN_NAMES.source, "i").test(`${item.Asset.Description ?? ""} ${item.Asset.Name}`)) ? KEEP_COVERED : "",
        avoid: [buildAvoid, framing.avoid, bust?.avoid, outlineOnly(listed), self.avoid.join(", "), ...inFrame.avoid, ...(state.pet ? state.avoid : []), eyesHidden ? "eye contact, looking at viewer" : "", ONE_CHARACTER_AVOID, selfieText && !mirrorShot ? "holding phone, phone, smartphone, camera" : "", shod || !needs.footwear ? "" : "shoes, high heels, boots, sandals, tiptoes, standing on tiptoes"].filter(v => !!v).join(", ").split(", ").filter((tag, at, all) => all.indexOf(tag) === at).join(", "),
    };
}

/** For tag models: the colour of a nail outline, as nails to avoid, so a red nail with a black outline isn't drawn black. Not
 *  said where some nails are that colour themselves. */
function outlineOnly(items: Item[]): string {
    const sets = items.flatMap(nailsOf);
    const fills = new Set(sets.map(set => set.color && colorName(set.color)));
    const lines = new Set(sets.map(set => set.outline && colorName(set.outline)).filter((line): line is string => !!line && !fills.has(line)));
    return [...lines].map(line => `${line} nails`).join(", ") + (lines.size ? ", two-tone nails" : "");
}

/** Fills a template's placeholders. A line that only had placeholders to give, and got nothing, goes: "Demeanour:" alone is noise. */
export function fillPrompt(template: string, values: PromptValues): string {
    const holes = /\{\{(description|tags|pose|background|attitude|pronouns|body|scene|selfie|frame|view|posing|guards|fidelity)\}\}/g;
    const given = (name: string) => values[name as Exclude<keyof PromptValues, "mirror" | "customRoom" | "faceless" | "poses" | "part" | "dominance" | "low" | "stance" | "wornFace">];
    return template.split("\n").map(line => {
        const names = [...line.matchAll(holes)].map(match => match[1]);
        return names.length && names.every(name => !given(name)) ? undefined : line.replace(holes, (_, name: string) => given(name) ?? "");
    }).filter(line => line !== undefined).join("\n");
}

// How a character is posed and tied, in the words tag-trained image models (NovelAI) know. Game names such as
// "Hemp Rope (box tie)" mean little to them, so poses and restraints are translated.

export interface TaggedItem {
    item: Item;
    color?: string;
    /** How a multi-way item is set, such as "box tie". */
    variant?: string;
}

/** An asset name pattern and its tags. The first tag takes the item's colour. */
type Rule = [RegExp, string];

/** By slot, the first match wins. */
const RULES: Record<string, Rule[]> = {
    ItemArms: [
        [/bitchsuit|petsuit|petcrawler/i, "petsuit, bound arms"],
        [/strait|transportjacket|tightjacket|prisonsj/i, "straitjacket, bound arms"],
        [/armbinder/i, "armbinder, bound arms"],
        [/yoke/i, "yoke, bound wrists"],
        [/pillory/i, "pillory"],
        [/sleepsac|mermaid|wrappedblanket/i, "sleep sack, bound arms"],
        [/rope/i, "rope, bound arms"],
        [/chain/i, "chains, bound arms"],
        [/tape|plasticwrap/i, "tape, bound arms"],
        [/cuffs|shackles|manacles|zipties/i, "cuffs, bound wrists"],
        [/./, "bound arms"],
    ],
    ItemHands: [[/paw/i, "paw gloves"], [/mitt/i, "mittens, bound hands"], [/tape|rope|cuffs/i, "bound hands"]],
    ItemMouth: [
        [/ballgag|ball\d?$|wiffle/i, "ball gag"],
        [/tape|sticker/i, "tape gag"],
        [/ringgag|spidergag|dentalgag|funnel/i, "ring gag"],
        [/bitgag|bits|bone|bamboo|canegag|cropgag|chopstick|carrot|ponygag/i, "bit gag"],
        [/muzzle/i, "muzzle"],
        [/rope/i, "rope gag"],
        [/cloth|scarf|otn|ribbon/i, "cloth gag"],
        [/stuffing/i, "mouth stuffed"],
        [/gag|plasticwrap|stitches|web|tentacles|slime/i, "gag"],
    ],
    ItemHead: [
        [/lenses/i, ""],
        [/visor|headset/i, "visor"],
        [/blindfold|sleepmask|pantyhose|ducttape|ribbons|slime|web|tentacles/i, "blindfold"],
        [/mask/i, "mask"],
    ],
    ItemHood: [
        [/gasmask|gas|snorkel/i, "gas mask"],
        [/paperbag/i, "paper bag on head"],
        [/helmet/i, "helmet"],
        [/openface/i, "hood"],
        [/./, "mask, covered face"],
    ],
    ItemEars: [[/headphone|headset|earphone|earbud/i, "headphones"], [/plug/i, "earplugs"]],
    ItemNose: [[/hook/i, "nose hook"]],
    ItemNeck: [[/collar|choker/i, "collar"], [/rope/i, "rope around neck"]],
    ItemNeckRestraints: [[/chain|post/i, "chain leash"], [/./, "leash"]],
    ItemTorso: [[/rope/i, "rope, shibari"], [/corset/i, "corset"], [/harness|strap/i, "harness"], [/chain/i, "chains"]],
    ItemPelvis: [[/chastity/i, "chastity belt"], [/rope/i, "crotch rope"], [/harness/i, "harness"]],
    ItemBreast: [[/chastity/i, "chastity bra"]],
    ItemLegs: [
        [/petsuit/i, "bound legs"],
        [/frogtie/i, "frogtie, bound legs"],
        [/hobbleskirt/i, "hobble skirt"],
        [/legbinder|mermaid/i, "leg binder, bound legs"],
        [/rope/i, "rope, bound legs"],
        [/chain/i, "chains, bound legs"],
        [/./, "bound legs"],
    ],
    ItemFeet: [
        [/spreader/i, "spreader bar, spread legs"],
        [/rope/i, "rope, bound ankles"],
        [/chain|cuffs|shackles/i, "shackles, bound ankles"],
        [/./, "bound ankles"],
    ],
    // Animal ears and tails, in plain words: "puppy" and "kitten" would ask for young animals.
    HairAccessory: [
        [/kitten|catears|blackcat|lynx/i, "cat ears"],
        [/puppy/i, "dog ears"],
        [/wolfears/i, "wolf ears"],
        [/foxears/i, "fox ears"],
        [/bunnyears/i, "rabbit ears"],
        [/mouseears/i, "mouse ears"],
        [/cowears/i, "cow ears"],
    ],
    TailStraps: [
        [/kitten|^tailstrap$/i, "cat tail"],
        [/puppy/i, "dog tail"],
        [/wolf/i, "wolf tail"],
        [/fox|kitsune/i, "fox tail"],
        [/bunny/i, "rabbit tail"],
        [/mouse/i, "mouse tail"],
        [/cow/i, "cow tail"],
        [/horse/i, "horse tail"],
    ],
    ItemButt: [
        [/kitten|^tailbuttplug$/i, "cat tail"],
        [/puppy/i, "dog tail"],
        [/fox/i, "fox tail"],
        [/bunnytail/i, "rabbit tail"],
        [/raccoon/i, "raccoon tail"],
        [/horsetail/i, "horse tail"],
    ],
    ItemBoots: [[/ballet/i, "ballet boots"], [/hoof|pony/i, "hoof boots"]],
    ItemDevices: [
        [/x-?cross|xframe/i, "x-shaped cross"],
        [/stocks/i, "stocks"],
        [/cage|kennel|prison|crate/i, "cage"],
        [/pole/i, "tied to pole"],
        [/woodenhorse/i, "wooden horse"],
        [/bench/i, "bondage bench"],
        [/vac/i, "vacuum bed"],
        [/bed/i, "on bed"],
        [/box|coffin|locker|case/i, "in box"],
    ],
};

/** Named ties, found in how an item is set. */
const TIES: Rule[] = [
    [/box ?tie/i, "box tie"],
    [/hog ?tie/i, "hogtie"],
    [/frog ?tie/i, "frogtie"],
    [/strappado/i, "strappado"],
    [/spread ?eagle/i, "spread eagle"],
    [/inverted|upside/i, "upside-down, suspension"],
    [/suspen/i, "suspension"],
];

/** The game's drawn poses. */
const POSE_TAGS: Record<string, { tags: string; avoid?: string }> = {
    Kneel: { tags: "kneeling", avoid: "standing" },
    KneelingSpread: { tags: "kneeling, spread legs", avoid: "standing" },
    AllFours: { tags: "all fours", avoid: "standing" },
    Hogtied: { tags: "hogtie, lying, on stomach", avoid: "standing" },
    Suspension: { tags: "suspension" },
    BackBoxTie: { tags: "arms behind back", avoid: "arms at sides" },
    BackCuffs: { tags: "arms behind back", avoid: "arms at sides" },
    BackElbowTouch: { tags: "arms behind back, elbows together", avoid: "arms at sides" },
    Yoked: { tags: "arms up", avoid: "arms at sides" },
    OverTheHead: { tags: "arms up, arms above head", avoid: "arms at sides" },
    LegsClosed: { tags: "legs together" },
    Spread: { tags: "spread legs" },
    TapedHands: { tags: "clenched hands" },
};

/** Which animal a pet suit's wearer is playing, going by the ears, tail or face they've put on. */
const SPECIES: Rule[] = [
    [/kitt|catears|catmask|blackcat|lynx|^tail(strap|buttplug)$/i, "cat"],
    [/puppy|dog|doberman|wolf/i, "dog"],
    [/fox/i, "fox"],
    [/bunny/i, "rabbit"],
];
const SPECIES_SLOTS = ["HairAccessory", "TailStraps", "ItemButt", "ItemHood", "ItemMouth", "ItemHead", "Mask", "Hat"];

/** A pet suit folds the limbs. The game draws that with its kneeling and arms-behind-back poses, which would describe
 *  the wrong picture, so these take their place. */
const PET_STANCES = {
    fours: { tags: "all fours, crawling", words: "on all fours, down on elbows and knees like a pet" },
    sitting: { tags: "kneeling", words: "sitting back on folded legs the way a pet sits" },
    upright: { tags: "standing", words: "standing" },
};
/** Said of a suit's arms. Hands aren't mentioned, which would get them drawn. */
const FOLDED_ARMS = "each forearm folded up against the upper arm inside a closed sleeve with a rounded end";
/** Arm items that cover the hands. */
const HANDS_ENCLOSED = /bitchsuit|petsuit|petcrawler|armbinder|strait|sleepsac/i;

export interface Pet {
    /** The pose, in words. */
    pose: string;
    /** A sentence for backends that take sentences. */
    words: string;
}

const slotName = (item: Item) => (item.Asset.Group.Name as string).split("_")[0].replace(/\d$/, "");

function petStance(items: TaggedItem[], poses: readonly string[]) {
    const suit = (slot: string) => items.some(({ item }) => slotName(item) === slot && /bitchsuit|petsuit|petcrawler/i.test(item.Asset.Name));
    const arms = suit("ItemArms");
    if (!arms && !suit("ItemLegs")) return undefined;
    const down = suit("ItemLegs") || poses.some(pose => pose.startsWith("Kneel"));
    const stance = poses.includes("AllFours") ? PET_STANCES.fours : down ? PET_STANCES.sitting : PET_STANCES.upright;
    const upright = stance === PET_STANCES.upright;
    // With the arms free, the hands can play at paws.
    const paws = !arms && stance !== PET_STANCES.fours;
    return {
        upright,
        tags: paws ? `${stance.tags}, paw pose` : stance.tags,
        words: arms ? `${stance.words}, ${FOLDED_ARMS}` : paws ? `${stance.words}, hands held up like paws` : stance.words,
    };
}

function pet(items: TaggedItem[], stance: { words: string }): Pet {
    const names = items.filter(({ item }) => SPECIES_SLOTS.includes(slotName(item))).map(({ item }) => item.Asset.Name);
    const animal = SPECIES.find(([pattern]) => names.some(name => pattern.test(name)))?.[1];
    return {
        pose: stance.words,
        words: `This is pet play: an adult person in a pet suit, posed and behaving like a pet${animal ? ` ${animal}` : ""}, `
            + `${stance.words}. Draw a human in a costume, not an animal, and keep this pose rather than choosing a more natural one.`,
    };
}

/** Worn things that don't by themselves make a character look tied up. */
const NOT_BINDING = ["ItemNeck", "ItemEars", "ItemNose", "ItemBoots"];

/** Where each slot's item is, for saying it in a sentence. */
const PLACES: Record<string, string> = {
    ItemArms: "on the arms", ItemHands: "on the hands", ItemMouth: "in the mouth", ItemHead: "over the eyes", ItemHood: "over the head",
    ItemNeck: "around the neck", ItemNeckRestraints: "from the collar", ItemTorso: "around the torso", ItemPelvis: "around the hips",
    ItemBreast: "over the chest", ItemLegs: "on the legs", ItemFeet: "at the ankles", ItemEars: "on the ears",
};

export interface StateTags {
    /** Each restraint and where it is, such as "white rope on the arms". */
    placed: string[];
    /** Whether anything holds the character: restraints or a pet suit. */
    held: boolean;
    /** Pose and restraints, most telling first. */
    tags: string[];
    /** What would contradict them. */
    avoid: string[];
    /** The items these tags stand for, so they aren't listed again by name. */
    handled: Set<Item>;
    gagged: boolean;
    /** Set when a pet suit is worn. */
    pet?: Pet;
}

export function stateTags(items: TaggedItem[], poses: readonly string[]): StateTags {
    const handled = new Set<Item>();
    const restraints: string[] = [];
    const placed: string[] = [];
    let bound = false;
    let gagged = false;

    for (const { item, color, variant } of items) {
        const slot = slotName(item);
        const match = RULES[slot]?.find(([name]) => name.test(item.Asset.Name));
        if (!match) continue;
        handled.add(item);
        const [first, ...rest] = match[1].split(", ");
        const ties = TIES.filter(([name]) => name.test(variant ?? "")).map(([, tags]) => tags);
        const named = [color, first].filter(v => !!v).join(" ");
        if (first) restraints.push(named, ...rest, ...ties);
        if (first && PLACES[slot]) placed.push(`${named} ${PLACES[slot]}`);
        if (item.Asset.IsRestraint && !NOT_BINDING.includes(slot)) bound = true;
        if (slot === "ItemMouth" && first) gagged = true;
    }

    const suited = petStance(items, poses);
    const folded = ["Kneel", "KneelingSpread", "AllFours", "BackElbowTouch", "BackCuffs", "BackBoxTie"];
    const posed = poses.filter(pose => !suited || !folded.includes(pose)).flatMap(pose => POSE_TAGS[pose] ? [POSE_TAGS[pose]] : []);
    const upright = !poses.some(pose => ["Kneel", "KneelingSpread", "AllFours", "Hogtied", "Suspension"].includes(pose));
    const stance = suited ? ["pet play", suited.tags]
        : upright ? [bound || posed.length ? "standing" : "standing, natural pose"] : [];
    const tags = [bound ? "bondage, restrained" : "", ...posed.map(p => p.tags), ...stance, gagged ? "gagged" : "", ...restraints];
    const split = (list: string[]) => [...new Set(list.flatMap(entry => entry.split(", ")).filter(v => !!v))];
    const avoid = posed.map(p => p.avoid ?? "");
    // Keep the wearer human, and don't let the arms go back where the game's base pose has them.
    if (suited) avoid.push("furry, animal focus, no humans, arms behind back", suited.upright ? "" : "standing");
    if (items.some(({ item }) => slotName(item) === "ItemArms" && HANDS_ENCLOSED.test(item.Asset.Name))) avoid.push("hands, fingers, fists, paw pose");
    const state = { tags: split(tags), avoid: split(avoid), handled, gagged, placed, held: bound || !!suited };
    return suited ? { ...state, pet: pet(items, suited) } : state;
}

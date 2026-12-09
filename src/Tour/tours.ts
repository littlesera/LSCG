import { WHATS_NEW_SCREEN } from "changelog/navigate";
import { MENU_AREAS } from "Settings/menuAreas";

/** What a step points at. */
export type TourTarget =
    /** A tab, row label or heading on a settings screen. */
    | { reveal: string }
    /** Part of the main menu, which is drawn on the canvas, in BC's 2000x1000 coordinates. */
    | { area: RectTuple }
    /** Any element, for screens that aren't built from the kit's rows. */
    | { selector: string }
    /** A settings screen's button on the main menu, by the screen's name. */
    | { menuButton: string };

export interface TourStep {
    /** The settings screen's title, or "MainMenu". */
    screen: string;
    title: string;
    body: string;
    /** What to point at. A list is tried in order, for a screen that shows something else until a feature is on. */
    target?: TourTarget | TourTarget[];
    /** The step waits for the player to open this screen themselves, rather than offering a Next button. */
    awaits?: string;
    /** Left out when what it points at isn't showing, such as a tab that only exists once a feature is on. */
    optional?: boolean;
    /** Set on the steps of a part of a longer tour, so that part can be skipped as a whole. */
    section?: string;
}

/** The settings screens that have a tour of their own, in the order of the main menu. */
export interface FeatureTour {
    /** The tour's id. */
    id: string;
    /** The screen it is about. */
    screen: string;
    steps: Omit<TourStep, "screen" | "section">[];
}

export const FEATURE_TOURS: FeatureTour[] = [
    {
        id: "general", screen: "General",
        steps: [
            {
                target: { reveal: "LSCG scripts enabled" },
                title: "Switch LSCG on",
                body: "Nothing in LSCG does anything until this is ticked. You can untick it whenever.",
            },
            {
                target: { reveal: "Remote Access" },
                title: "Who can change your settings",
                body: "The defaults for who gets to change your settings remotely. Each feature has its own switch for allowing that at all.",
            },
        ],
    },
    {
        id: "outfits", screen: "Outfit Collection",
        steps: [
            {
                target: { selector: "#lscg-outfits-button-grid-outer" },
                title: "Your outfits",
                body: "The outfits you save will show up here.",
            },
            {
                target: { selector: "#lscg-outfits-new-outfit-button" },
                title: "Make a new outfit",
                body: "Give it a name, then build it in the editor or paste in an outfit code.",
            },
            {
                target: { selector: "#lscg-outfits-storage-type" },
                title: "Where outfits live",
                body: "BC's server has limited room (the gauge shows how much you've used). Local storage has no limit, but stays in this browser.",
            },
        ],
    },
    {
        id: "hypnosis", screen: "Triggered Hypnosis",
        steps: [
            {
                target: { reveal: "Enabled" },
                title: "Switch hypnosis on",
                body: "Off until you tick this. Then a trigger word can put you under: pick your own, or tick Random trigger and let it pick for you.",
            },
            {
                target: { reveal: "Whitelist member IDs" },
                title: "Who can use your triggers",
                body: "Only the people listed can use your triggers and suggestions. Leave it empty to go by your usual item permissions.",
            },
            {
                target: { reveal: "Suggestions" },
                title: "Suggestions",
                body: "While you're in trance, other people can program suggestions into you, if you allow it here. You can block individual instructions too.",
            },
        ],
    },
    {
        id: "breathplay", screen: "Breathplay",
        steps: [
            {
                target: [{ selector: ".lscg-kit-promo:not([hidden]) footer button" }, { reveal: "Enabled" }],
                title: "Breathplay is opt-in",
                body: "Off until you take a deep breath with the button, or tick this. Real breathplay is dangerous, so this is for roleplay only.",
            },
            {
                target: { reveal: "Control collar" }, optional: true,
                title: "Control collar",
                body: "Pick who can tighten and loosen your collar, and the words that do it.",
            },
        ],
    },
    {
        id: "drugs", screen: "Drug Enhancements",
        steps: [
            {
                target: { reveal: "Enabled" },
                title: "Enhanced drinks and injectors",
                body: "Off until you tick this. The screen effects of drugs live here too, if you'd rather not see the swaying.",
            },
            {
                target: { reveal: "Gases & soaked items" },
                title: "Gases and soaked items",
                body: "How strong gases and soaked items are, and whether chloroform can put you to sleep.",
            },
        ],
    },
    {
        id: "activities", screen: "Activities",
        steps: [
            {
                target: { selector: ".lscg-kit-zones" },
                title: "Pick a zone",
                body: "Zones you've already set up are highlighted.",
            },
            {
                target: { selector: ".lscg-kit-zone-layout > .lscg-kit-panel" },
                title: "Choose what an activity does",
                body: "For each activity done to that zone, decide whether it can trance you, put you to sleep, wake you or cause an orgasm, and who's allowed to.",
            },
        ],
    },
    {
        id: "magic", screen: "Magic™",
        steps: [
            {
                target: [{ reveal: "Enabled" }, { area: [800, 740, 400, 80] }],
                title: "Switch Magic™ on",
                body: "Off until you tick this, or sign the scroll. Then spells can affect you.",
            },
            {
                target: { reveal: "Defense" }, optional: true,
                title: "Defense",
                body: "Whether you roll to resist spells, who can cast on you, and how long effects last.",
            },
            {
                target: { reveal: "Astral projection" }, optional: true,
                title: "Astral projection",
                body: "How your spirit form looks and sounds while you're projected.",
            },
        ],
    },
    {
        id: "splatters", screen: "Splatters",
        steps: [
            {
                target: { reveal: "Enable splatters" },
                title: "Splatters",
                body: "Off until you tick this. Give them, receive them, or both.",
            },
            {
                target: { reveal: "Who can splatter you" },
                title: "Who can splatter you",
                body: "Keep it to lovers and your whitelist, or block people outright.",
            },
        ],
    },
    {
        id: "cursed", screen: "Cursed Items",
        steps: [
            {
                target: { reveal: "Enable cursed items" },
                title: "Cursed items",
                body: "Off until you tick this. Whether you're vulnerable, and whose curses can reach you, are separate settings.",
            },
            {
                target: { reveal: "Cursed items" },
                title: "Make a cursed item",
                body: "Name it with the phrase a crafted item needs, and pick the outfit it applies.",
            },
        ],
    },
    {
        id: "map", screen: "Map Enhancements",
        steps: [
            {
                target: { reveal: "Enhance map lighting" },
                title: "Better map lighting",
                body: "Lighting that reacts to light sources. It's marked experimental.",
            },
            {
                target: { reveal: "Light quality" },
                title: "If maps run slowly",
                body: "Half quality is quicker on slow devices, and \"Disable lighting animation\" helps too.",
            },
        ],
    },
    {
        id: "speech", screen: "Speech Analysis",
        steps: [
            {
                target: { reveal: "Enabled" },
                title: "Speech analysis",
                body: "Off until you tick this. It reads your own chat lines and runs the reaction rules you set up.",
            },
            {
                target: { reveal: "Phrases" },
                title: "Phrase lists",
                body: "Groups of words to listen for, like release phrases or banned words.",
            },
            {
                target: { reveal: "Reactions" },
                title: "Reactions",
                body: "Rules that do something when a detector fires or a phrase gets said.",
            },
        ],
    },
    {
        id: "photolab", screen: "Photolab",
        steps: [
            {
                target: { reveal: "Enable external image processing" },
                title: "Turn processing on",
                body: "After Take Photo, you'll be offered the chance to send the picture out.",
            },
            {
                target: { reveal: "Who can send images of me" },
                title: "Decide who may send images of you",
                body: "Applies to everyone, even with your own processing off. Starts at Nobody.",
            },
            {
                target: { reveal: "Backend" },
                title: "Pick where photos go",
                body: "Hand them off yourself, or use a service with your own API key.",
            },
        ],
    },
];

/** The settings screens that have a tour, by the tour's id. */
export const SCREEN_TOURS: Record<string, string> = Object.fromEntries(FEATURE_TOURS.map(t => [t.screen, t.id]));

const featureSteps = (tour: FeatureTour, section?: string): TourStep[] =>
    tour.steps.map(step => ({ ...step, screen: tour.screen, ...(section ? { section } : {}) }));

/** A part of the welcome tour: the main menu pointing at the screen's button, until the player opens it, then its own tour. */
const welcomePart = (tour: FeatureTour): TourStep[] => [
    {
        screen: "MainMenu", target: { menuButton: tour.screen }, awaits: tour.screen, section: tour.screen,
        title: tour.screen,
        body: `Click ${tour.screen} to take a look, or skip it if it's not your thing.`,
    },
    ...featureSteps(tour, tour.screen),
];

/** Guided tours by id. A release note's `tour` names one, so keep ids stable once released. */
export const TOURS: Record<string, TourStep[]> = {
    // The main menu, then each feature's own tour in the menu's order (each can be skipped), then the menu's other buttons.
    welcome: [
        {
            screen: "MainMenu", target: { area: MENU_AREAS.features },
            title: "Welcome to LSCG",
            body: "Each of these open the settings for a different feature set. Almost everything is opt-in by default.",
        },
        ...FEATURE_TOURS.flatMap(welcomePart),
        {
            screen: "MainMenu", target: { area: MENU_AREAS.whatsNew },
            title: WHATS_NEW_SCREEN,
            body: "After an update, this lists what changed, with shortcuts to the new settings.",
        },
        {
            screen: "MainMenu", target: { area: MENU_AREAS.help },
            title: "Help",
            body: "The wiki explains each feature. The Tour button replays this any time, and every settings screen has a ? button for a short tour of just that screen.",
        },
    ],
    ...Object.fromEntries(FEATURE_TOURS.map(tour => [tour.id, featureSteps(tour)])),
    waking: [
        {
            screen: "General", target: { reveal: "Waking up" },
            title: "Waking up has its own tab",
            body: "Choose what can wake you from sleep.",
        },
        {
            screen: "General", target: { reveal: "True love's kiss" },
            title: "True love's kiss",
            body: "Off until you turn it on. A kiss from one of your lovers on your lips or gag wakes you.",
        },
    ],
};

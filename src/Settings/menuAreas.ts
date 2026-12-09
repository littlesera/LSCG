/** Where things are on the canvas-drawn main menu, in BC's 2000x1000 coordinates, for the menu and the tour. */
/** The button for the settings screen at this place in the main menu's grid of them (six to a column). */
export const featureButton = (index: number): RectTuple => [150 + 480 * Math.floor(index / 6), 190 + 120 * (index % 6), 450, 90];

export const MENU_AREAS: Record<"features" | "whatsNew" | "tour" | "help", RectTuple> = {
    features: [150, 190, 960, 690],
    whatsNew: [1500, 720, 190, 80],
    tour: [1710, 720, 190, 80],
    help: [1500, 820, 400, 80],
};

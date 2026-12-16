// The layer names of the eyes in Echo's clothing mod (https://github.com/SugarChain-Studio/echo-clothing-ext), which the
// photo prompt needs to tell which colour of an eye is the white, the iris and the pupil. Echo numbers its layers, and puts
// their names only into the colour picker while it is open, so there is nothing to read them from while a photo is taken.
// Only the names are copied here, from Echo's "新眼睛.js" and "落落/眼睛.js". An eye added to Echo later isn't known until
// it's added here, and is then described by its colours alone.

const COMMON: Record<string, string> = { 1: "Eyelid", 2: "Eyeball", 3: "Iris", 4: "Highlight", 5: "Lash", 6: "Lash (Secondary)" };

/** Echo's eye assets, by asset name, with the English name of each layer by the layer's name. */
export const ECHO_EYE_LAYERS: Record<string, Record<string, string>> = {
    "眼睛1": { 1: "Eyeball", 2: "Iris (Dark)", 3: "Iris", 4: "Lash" },
    "眼睛2": { 1: "Lower Eyelid", 2: "Upper Eyelid", 3: "Eyeball", 4: "Iris", 5: "Iris Edge", 6: "Pupil", 7: "Lower Lash", 8: "Upper Lash" },
    ...Object.fromEntries(
        ["眼睛3", "眼睛3微调", "眼睛4", "眼睛5", "眼睛6", "眼睛7", "眼睛8", "眼睛9", "眼睛10", "眼睛11", "眼睛12", "眼睛13"].map(name => [name, COMMON])),
};

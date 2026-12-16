// What the prompt must and must not say for each capture, checked against the game's own picture of it (its `reference`).
// A `gap` case is a known limitation: it's expected to fail, and fails the run once it passes, so it gets graduated.
import type { PhotoZone } from "PhotoArt/framing";

export interface AppearanceCase {
	capture: string;
	name: string;
	/** Leave out repurposed or faded-out items (the player's setting). */
	skipAdjusted?: boolean;
	zone?: PhotoZone;
	/** Checked against the description (the list of what's worn), unless `in` says the tags. */
	says?: RegExp[];
	never?: RegExp[];
	in?: "description" | "tags";
	/** Why it's a known limitation. */
	gap?: string;
}

const GOWN = "kneeling-gown-wig";

export const CASES: AppearanceCase[] = [
	// A rubber mask with its face put under the skin, showing only its wig and painted cheeks.
	{ capture: GOWN, name: "names the mask's wig as a wig, not a mask", says: [/(^|; )Wig \(/], never: [/rubber ?mask/i] },
	{ capture: GOWN, name: "doesn't put the face's makeup under the mask", never: [/under the (Rubber Mask|Wig)/] },
	{ capture: GOWN, name: "tags the wig, not a mask", in: "tags", says: [/\bwig\b/], never: [/rubber ?mask/i] },
	// The White Dress is faded to its pattern: it covers nothing, and shows only see-through.
	{ capture: GOWN, name: "doesn't count a dress faded to its pattern as covering", never: [/under the White Dress/] },
	{ capture: GOWN, name: "says the faded dress is see-through", says: [/White Dress \(see-through\)/] },
	// Fitted or lightly faded, these are still what they're called, and in the picture.
	{
		capture: GOWN, name: "keeps fitted and lightly faded jewellery and clothes", skipAdjusted: true,
		says: [/Gemmed Tiara/, /Flower/, /Rose Pendant/, /Piercing Set/, /Harem Gloves/, /Half Cup Corset/, /Bow Belt/, /Elegant Skirt/, /White Dress Scarf/],
	},
	// The crown is turned upside down and dropped 161px: not on the head. The leotard is faded to its shine. The face crests are
	// stretched and moved off where they'd be.
	{ capture: GOWN, name: "leaves out the repurposed crown and the faded-away leotard", skipAdjusted: true, never: [/Crown/, /Leotard/, /Face Crests/] },
	{ capture: GOWN, name: "names them all where asked not to leave any out", says: [/Crown/, /Leotard/] },
	{ capture: GOWN, name: "doesn't put the tiara on the head under a garment", never: [/Gemmed Tiara \([^)]*under/] },
	{ capture: GOWN, name: "never lists the body's parts", never: [/Arm \((Left|Right)\)/, /Hand \((Left|Right)\)/, /\bSmall\b/, /Pronouns|Height/] },
	{ capture: GOWN, name: "keeps the bunny suit's name sensible", says: [/Latex Bunny Bodysuit/], never: [/bunny woman/i] },
	{ capture: GOWN, name: "has the pantyhose under the skirt", says: [/Customizable Pantyhose \([^)]*under the Elegant Skirt/] },
	{ capture: GOWN, name: "sees the socks, so says no shoes over them", says: [/no shoes, boots or heels over the socks/] },
	// Known limitations.
	{
		capture: GOWN, name: "names the wig's own colour", says: [/Wig \((blonde|silver|white|pale)/],
		gap: "the version 1 capture has no colour indexes, so the wig takes the mask's first colour (grey): recapture to graduate",
	},
	{
		capture: GOWN, name: "leaves out the face paint the picture doesn't show", never: [/Face Paint/],
		gap: "BC draws it after the skin at the same priority, so by the layer data it shows: why it doesn't is unknown",
	},
	{
		capture: GOWN, name: "colours the tiara by its gems, not its metal", never: [/Gemmed Tiara \(red/],
		gap: "an item's colour is its first visible layer's, here the metal",
	},
];

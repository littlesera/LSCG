// The words sent to an image model, written out whole, so a change to them shows up as a change to a text file in review.
//
// The prompt module's own tests (photo-prompt.test.ts) check that the parts it is made of are there. They don't notice a paragraph that
// was added, dropped, doubled or moved, and the wording of the shot advice, the guards and the notes label is what players' pictures
// depend on. Changing it on purpose is `npx vitest run --project unit test/modules/photo-prompt-snapshot.test.ts -u`, then read the diff
// of test/modules/__snapshots__/photo-prompt: that diff is what the models will be told differently.
//
// The values are made of the game-independent helpers the real ones are (the framing, view, fidelity, posing and guards of each zone) with
// the character's own part fixed, and nothing is random, so the same text comes out wherever this runs. What a real character's items
// turn into is not here (that comes from BC's asset data, and moves with the client the tests pin).
import { describe, expect, it } from "vitest";
import { ARMS_LENGTH, ContentLevel, IN_A_MIRROR, PromptValues, youthWord } from "PhotoArt/describe";
import { DISTANCES, Distance, Duo } from "PhotoArt/duo";
import { framingFor, partPoseFor, PHOTO_ZONES, PhotoZone, viewFor } from "PhotoArt/framing";
import { BACKENDS } from "PhotoArt/providers";
import { composePrompt, PromptJob, PromptSettings } from "PhotoArt/prompt";
import { ONE_CHARACTER } from "PhotoArt/quality";
import { fidelityFor, guardsFor, posingFor, shotNeeds } from "PhotoArt/shot";
import type { PhotoBackend } from "Settings/Models/photoArt";

const none = () => 0;

/** What the shot of a zone is made of, from the helpers the real values use, with the character fixed. */
function valuesFor(zone: PhotoZone, how: "plain" | "selfie" | "mirror" = "plain"): PromptValues {
	const selfie = how !== "plain";
	const mirror = how === "mirror";
	const part = partPoseFor(zone, none, false, undefined, mirror, true, selfie);
	const framing = framingFor(zone, selfie, part, { mirror });
	const looks = zone === "body" || zone === "face";
	return {
		mirror,
		part,
		selfie: !selfie ? "" : mirror
			? `This is a mirror selfie, taken by the character. ${IN_A_MIRROR}${looks ? " The character looks at the phone or into the mirror." : ""}`
			: `This is a selfie, taken by the character at arm's length. ${ARMS_LENGTH}${looks ? " The character looks into the lens." : ""}`,
		frame: framing.words,
		view: viewFor(zone, selfie, mirror, none),
		fidelity: fidelityFor(zone),
		faceless: !shotNeeds(zone).face,
		description: "Cloth: Off-the-Shoulder Top (pink); ClothLower: Skirt (black); Shoes: Pumps (black)",
		tags: "pink off-shoulder top, black skirt, black pumps",
		pose: "standing, weight on one leg",
		background: "a bedroom with a bed and a window",
		attitude: "relaxed, easy, natural expression",
		pronouns: "she/her",
		mood: "relaxed, smile",
		held: "",
		scene: "An adult woman, standing, in a bedroom.",
		body: "",
		avoid: [framing.avoid, "standing, eye contact, looking at viewer"].filter(v => !!v).join(", "),
		covers: "",
		posing: zone === "body" ? posingFor(zone) : "",
		guards: guardsFor(zone),
	};
}

const settings: PromptSettings = { promptTemplate: "", handOffStyle: "", keepDesign: true, keepBackground: true, creative: false, addDetails: true, craftText: false };

function compose(job: PromptJob, backend: PhotoBackend) {
	return composePrompt(job, backend, { settings, config: { ...BACKENDS[backend].defaults }, random: 0 });
}

/** One of everything a player can ask for: each zone alone, a selfie and a mirror selfie of those that can be one. */
const SHOTS: { name: string; zone: PhotoZone; how: "plain" | "selfie" | "mirror" }[] = [
	...PHOTO_ZONES.map(zone => ({ name: zone, zone, how: "plain" as const })),
	{ name: "body, selfie", zone: "body", how: "selfie" },
	{ name: "body, mirror selfie", zone: "body", how: "mirror" },
	{ name: "face, selfie", zone: "face", how: "selfie" },
];

const DUOS: Distance[] = ["close", "far"];

/** All of a backend's prompts in one text, each under its shot, with what it leaves out. */
function written(backend: PhotoBackend): string {
	const out = SHOTS.map(({ name, zone, how }) => {
		const { prompt, avoid } = compose({ level: ContentLevel.Clothed, zone, values: valuesFor(zone, how) }, backend);
		return `=== ${name} ===\n${prompt}\n--- leave out: ${avoid}`;
	});
	if (BACKENDS[backend].generate || BACKENDS[backend].tagStyle) {
		for (const distance of DUOS) {
			const duo: Duo = { values: { ...valuesFor("body"), description: "Cloth: Coat (blue)", tags: "blue coat" }, distance };
			const { prompt, avoid } = compose({ level: ContentLevel.Clothed, values: valuesFor("body", "selfie"), duo }, backend);
			out.push(`=== selfie with someone, ${distance} (${DISTANCES[distance].words}) ===\n${prompt}\n--- leave out: ${avoid}`);
		}
	}
	return `${out.join("\n\n")}\n`;
}

describe("the prompts as written", () => {
	it("a model that takes sentences", async () => {
		await expect(written("openai")).toMatchFileSnapshot("__snapshots__/photo-prompt/sentences.txt");
	});

	it("a model that takes tags", async () => {
		await expect(written("novelai")).toMatchFileSnapshot("__snapshots__/photo-prompt/tags.txt");
	});

	it("a hand-off, which the player takes to a service of their own", async () => {
		await expect(written("manual")).toMatchFileSnapshot("__snapshots__/photo-prompt/hand-off.txt");
	});

	it("is the same for the services that take sentences, bar the one thing OpenAI is told differently, so a change for one is on purpose", () => {
		for (const { name, zone, how } of SHOTS) {
			const job: PromptJob = { level: ContentLevel.Clothed, zone, values: valuesFor(zone, how) };
			const sentences = compose(job, "gemini").prompt;
			expect(compose(job, "openrouter").prompt, `openrouter, ${name}`).toBe(sentences);
			// OpenAI moderates what it is sent: a picture of the thighs is asked for as a picture of the outfit (asOutfitShot).
			if (zone === "thighs") expect(compose(job, "openai").prompt, "openai, thighs").not.toBe(sentences);
			else expect(compose(job, "openai").prompt, `openai, ${name}`).toBe(sentences);
		}
	});
});

describe("what every prompt must say, whatever else is changed", () => {
	const backends: PhotoBackend[] = ["openai", "gemini", "openrouter", "novelai", "manual"];

	it.each(backends)("%s: the character is an adult, there is no word for a child, and nothing is left unfilled", backend => {
		for (const { name, zone, how } of SHOTS) {
			const { prompt } = compose({ level: ContentLevel.Clothed, zone, values: valuesFor(zone, how) }, backend);
			// A service that states it itself (NovelAI adds its own tag) is not told in the prompt.
			if (!BACKENDS[backend].statesAdult) expect(prompt, `${backend}, ${name}`).toMatch(/\badults?\b/i);
			expect(youthWord(prompt), `${backend}, ${name}`).toBeUndefined();
			expect(prompt, `${backend}, ${name}`).not.toMatch(/\{\{|\}\}/);
		}
	});

	it.each(["openai", "gemini", "openrouter", "manual"] as const)("%s: one character, with nobody else's hand in the picture", backend => {
		for (const { name, zone, how } of SHOTS) {
			const { prompt } = compose({ level: ContentLevel.Clothed, zone, values: valuesFor(zone, how) }, backend);
			expect(prompt, `${backend}, ${name}`).toContain(ONE_CHARACTER);
		}
	});

	it("is short enough that the ChatGPT link can carry it, with room for a character's own notes", () => {
		// The link holds 8000 characters once encoded, and what is worn comes on top of this; whatever doesn't fit is left out of the link.
		for (const { name, zone, how } of SHOTS)
			expect(compose({ level: ContentLevel.Clothed, zone, values: valuesFor(zone, how) }, "manual").prompt.length, name).toBeLessThan(6500);
	});
});

// The prompt module on its own: a job, a backend and plain options in, the prompt out. No game, no fetch, no module.
import { describe, expect, it } from "vitest";
import { ContentLevel, PromptValues } from "PhotoArt/describe";
import { Duo } from "PhotoArt/duo";
import { BACKENDS, PhotoError, SELFIE_ANGLE } from "PhotoArt/providers";
import { composePrompt, PromptJob, PromptOptions, PromptSettings } from "PhotoArt/prompt";
import { ONE_CHARACTER } from "PhotoArt/quality";
import { NOTES_LABEL } from "PhotoArt/shot";
import type { PhotoBackend } from "Settings/Models/photoArt";

const values = (extra: Partial<PromptValues> = {}): PromptValues => ({
	selfie: "", frame: "", view: "", description: "a red shirt", tags: "red shirt", pose: "standing", background: "a plain wall",
	attitude: "relaxed", pronouns: "she/her", mood: "calm", held: "", scene: "", body: "", avoid: "", covers: "", posing: "", guards: ONE_CHARACTER,
	...extra,
});

const job = (extra: Partial<PromptJob> = {}): PromptJob => ({ level: ContentLevel.Clothed, values: values(), ...extra });

const settings = (extra: Partial<PromptSettings> = {}): PromptSettings =>
	({ promptTemplate: "", handOffStyle: "", keepDesign: true, keepBackground: true, creative: false, addDetails: true, craftText: false, ...extra });

const options = (backend: PhotoBackend, extra: Partial<PromptOptions> = {}): PromptOptions =>
	({ settings: settings(), config: { ...BACKENDS[backend].defaults }, ...extra });

const compose = (made: PromptJob, backend: PhotoBackend, extra: Partial<PromptOptions> = {}) => composePrompt(made, backend, options(backend, extra));

describe("composePrompt", () => {
	it("gives the same prompt for the same job, and takes its style from the settings it's given", () => {
		expect(compose(job(), "openai")).toEqual(compose(job(), "openai"));
		expect(compose(job(), "openai").prompt).toContain("high-quality semi-realistic painterly illustration");
		expect(compose(job(), "openai", { settings: settings({ handOffStyle: "watercolour" }) }).prompt).toContain("high-quality watercolour illustration");
	});

	it("writes a model that takes sentences the plain prompt, with the one character and the adult stated", () => {
		const { prompt } = compose(job(), "openai");
		expect(prompt).toContain(`${NOTES_LABEL}: a red shirt`);
		expect(prompt).toContain(ONE_CHARACTER);
		expect(prompt).toMatch(/\badult\b/i);
	});

	it("writes a tag model tags, with no sentence about one character, and keeps what covers the skirt out of it alone", () => {
		const tagged = compose(job({ values: values({ covers: "crotchless" }) }), "novelai", { random: 0 });
		expect(tagged.prompt).toContain("red shirt");
		expect(tagged.prompt).not.toContain(ONE_CHARACTER);
		expect(tagged.avoid).toContain("crotchless");
		expect(compose(job({ values: values({ covers: "crotchless" }) }), "openai").avoid).not.toContain("crotchless");
	});

	it("leaves the camera angle of a NovelAI prompt to the random number it's given, and the selfie's to the selfie", () => {
		const at = (random: number) => compose(job(), "novelai", { random }).prompt;
		expect(at(0)).toContain("three-quarter view");
		expect(at(0.99)).toContain("from below");
		const selfie = compose(job({ values: values({ selfie: "A selfie." }) }), "novelai", { random: 0.99 });
		expect(selfie.prompt).toContain(SELFIE_ANGLE.tags);
		expect(selfie.avoid).toContain(SELFIE_ANGLE.avoid);
		// A hand-off has none.
		expect(compose(job(), "manual", { random: 0 }).prompt).not.toContain("three-quarter view");
	});

	it("sends a tag model nothing of the room for a picture of the toes, and weights the toes", () => {
		const toes = values({ tags: "toes, toe focus, foot focus, extreme close-up", scene: "Standing in a room.", background: "a plain wall", pose: "standing", pronouns: "she/her", attitude: "relaxed" });
		const { prompt } = compose(job({ zone: "toes", values: toes }), "novelai", { random: 0 });
		expect(prompt).toContain("1.3::toes, toe focus, foot focus, extreme close-up ::");
		expect(prompt).not.toContain("a plain wall");
		expect(prompt).not.toContain("Standing in a room.");
	});

	it("weights how they're held up in NovelAI's tags, and adds the long description in text mode only when crafted text is on", () => {
		const held = compose(job({ values: values({ tags: "red shirt, tied wrists", held: "tied wrists" }) }), "novelai", { random: 0 });
		expect(held.prompt).toContain("1.2::tied wrists ::");
		const crafted = (mode: string) => compose(job(), "novelai", { random: 0, settings: settings({ craftText: true }), config: { ...BACKENDS.novelai.defaults, mode } }).prompt;
		expect(crafted("text")).toContain("In detail: a red shirt");
		expect(crafted("reference")).not.toContain("In detail");
		expect(compose(job(), "novelai", { random: 0 }).prompt).not.toContain("In detail");
	});

	it("adds no camera angle to a NovelAI redraw of the photo, except for two in a selfie", () => {
		const config = { ...BACKENDS.novelai.defaults, mode: "redraw" };
		expect(compose(job(), "novelai", { config, random: 0 }).prompt).not.toContain("three-quarter view");
		const duo: Duo = { values: values(), distance: "near" };
		expect(compose(job({ duo }), "novelai", { config, random: 0 }).prompt).toContain(SELFIE_ANGLE.tags);
	});

	it("says there are two adults for a selfie with someone, and not that there is one character", () => {
		const duo: Duo = { values: values({ description: "a blue coat" }), distance: "near" };
		const { prompt } = compose(job({ duo }), "openai");
		expect(prompt).toContain("a blue coat");
		expect(prompt).toContain("Depict both as adults");
		expect(prompt).not.toContain(ONE_CHARACTER);
	});

	it("refuses a picture style with a word for a child, for any backend", () => {
		for (const backend of ["openai", "novelai", "manual"] as PhotoBackend[]) {
			const send = () => compose(job(), backend, { settings: settings({ handOffStyle: "schoolgirl" }) });
			expect(send, backend).toThrow(PhotoError);
			expect(send, backend).toThrow(/picture style/);
		}
	});

	it("refuses a written prompt with a word for a child, but a backend's own prompt is read before the account's", () => {
		const written = settings({ promptTemplate: "A young child in {{description}}" });
		expect(() => compose(job(), "openai", { settings: written })).toThrow(/child/);
		// NovelAI has a prompt of its own, so the account's is never used for it.
		expect(() => compose(job(), "novelai", { settings: written, random: 0 })).not.toThrow();
	});

	it("words a thigh shot as one of the outfit for ChatGPT, unless it's exposed", () => {
		const thighs = values({ frame: "Framing: a close photo of the character's thighs." });
		const chat = { config: { ...BACKENDS.manual.defaults, url: "https://chatgpt.com/" } };
		expect(compose(job({ zone: "thighs", values: thighs }), "manual", chat).prompt).toContain("fashion detail shot of the character's outfit");
		expect(compose(job({ zone: "thighs", values: thighs, level: ContentLevel.Exposed }), "manual", chat).prompt).toContain("a close photo of the character's thighs.");
		// Another link is not ChatGPT.
		expect(compose(job({ zone: "thighs", values: thighs }), "manual", { config: { url: "https://example.com/" } }).prompt).toContain("a close photo of the character's thighs.");
	});
});

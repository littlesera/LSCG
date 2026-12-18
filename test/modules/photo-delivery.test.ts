// Sending to a backend on its own: the content limit, one request at a time, the pause after refusals, the safeword, and the
// hand-off. A job and the settings go in, a backend is a spy that answers when told to. No flyout is needed for any of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContentLevel, PromptValues } from "PhotoArt/describe";
import { PhotoDelivery, PhotoJob } from "PhotoArt/delivery";
import { setBackendValue } from "PhotoArt/localConfig";
import { BACKENDS, PhotoError } from "PhotoArt/providers";
import { ONE_CHARACTER } from "PhotoArt/quality";
import type { PhotoArtSettingsModel, PhotoBackend } from "Settings/Models/photoArt";

const values = (extra: Partial<PromptValues> = {}): PromptValues => ({
	selfie: "", frame: "", view: "", description: "a red shirt", tags: "red shirt", pose: "standing", background: "a plain wall",
	attitude: "relaxed", pronouns: "she/her", mood: "calm", held: "", scene: "", body: "", avoid: "", covers: "", posing: "", guards: ONE_CHARACTER,
	...extra,
});

const job = (extra: Partial<PhotoJob> = {}): PhotoJob =>
	({ memberNumber: 7, level: ContentLevel.Clothed, values: values(), photo: new Blob(["x"]), ...extra });

const settings = (extra: Partial<PhotoArtSettingsModel> = {}) =>
	({ backend: "openai", alsoSend: [], confirm: false, promptTemplate: "", handOffStyle: "", keepDesign: true, keepBackground: true, creative: false, addDetails: true, craftText: false, ...extra }) as PhotoArtSettingsModel;

const delivery = (extra: Partial<PhotoArtSettingsModel> = {}) => new PhotoDelivery(() => settings(extra));

const picture = new Blob(["picture"], { type: "image/png" });

/** Replaces what a backend does with a spy, so nothing is fetched. */
const generating = (backend: PhotoBackend, ...answers: (() => Promise<Blob | null>)[]) => {
	const spy = vi.spyOn(BACKENDS[backend], "generate").mockImplementation(async () => (answers.shift() ?? (async () => picture))());
	return spy;
};
const refused = async (): Promise<Blob | null> => { throw new PhotoError("refused", true); };
const failed = async (): Promise<Blob | null> => { throw new PhotoError("the server fell over"); };

beforeEach(() => {
	vi.stubGlobal("Player", { MemberNumber: 7 });
	localStorage.clear();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("PhotoDelivery.send", () => {
	it("hands the backend the photo and the prompt, and says what it sent, with what to keep out", async () => {
		const spy = generating("openai");
		setBackendValue("openai", "negative", "blur");
		const sent: string[] = [];
		expect(await delivery().send(job(), "openai", text => sent.push(text))).toBe(picture);
		const [request] = spy.mock.calls[0];
		expect(request.prompt).toContain("a red shirt");
		expect(request.photo).toBeInstanceOf(Blob);
		expect(sent[0]).toContain("=== Prompt ===");
		expect(sent[0]).toContain("=== Avoid ===");
		expect(sent[0]).toContain("blur");
	});

	it("sends nothing for a backend that makes no picture, or a photo that's barred", async () => {
		const spy = generating("openai");
		await expect(delivery().send(job(), "manual")).rejects.toThrow("doesn't send anything itself");
		await expect(delivery().send(job({ barred: "Diaper" }), "openai")).rejects.toThrow("age-play");
		expect(spy).not.toHaveBeenCalled();
	});

	it("takes one request to a backend at a time, but lets another backend go at once, and frees it when it's done or has failed", async () => {
		let finish!: (image: Blob) => void;
		const slow = generating("openai", () => new Promise<Blob>(resolve => { finish = resolve; }));
		const other = generating("gemini");
		const sending = delivery();
		const first = sending.send(job(), "openai");
		await expect(sending.send(job(), "openai")).rejects.toThrow("Still working on the last photo for OpenAI");
		await sending.send(job(), "gemini");
		expect(other).toHaveBeenCalledTimes(1);
		finish(picture);
		await first;
		expect(slow).toHaveBeenCalledTimes(1);

		slow.mockImplementationOnce(failed);
		await expect(sending.send(job(), "openai")).rejects.toThrow("fell over");
		await expect(sending.send(job(), "openai")).resolves.toBe(picture);
	});

	it("pauses a backend after three refusals in a row, other failures neither counting nor stopping the count", async () => {
		const spy = generating("openai", refused, refused, failed, failed, failed, refused);
		const sending = delivery();
		for (const _ of [1, 2]) await expect(sending.send(job(), "openai")).rejects.toThrow("refused");
		// Not a refusal: it doesn't count, and doesn't stop the count either.
		for (const _ of [1, 2, 3]) await expect(sending.send(job(), "openai")).rejects.toThrow("fell over");
		await expect(sending.send(job(), "openai")).rejects.toThrow("refused");
		// That was the third refusal: paused, and the backend isn't asked.
		await expect(sending.send(job(), "openai")).rejects.toThrow("paused until you reload");
		expect(spy).toHaveBeenCalledTimes(6);
		// Another service isn't paused, and a new session isn't either.
		generating("gemini");
		await expect(sending.send(job(), "gemini")).resolves.toBe(picture);
		generating("openai");
		await expect(delivery().send(job(), "openai")).resolves.toBe(picture);
	});

	it("starts counting refusals again after a picture comes back", async () => {
		generating("openai", refused, refused, async () => picture, refused, refused);
		const sending = delivery();
		await expect(sending.send(job(), "openai")).rejects.toThrow("refused");
		await expect(sending.send(job(), "openai")).rejects.toThrow("refused");
		await sending.send(job(), "openai");
		await expect(sending.send(job(), "openai")).rejects.toThrow("refused");
		await expect(sending.send(job(), "openai")).rejects.toThrow("refused");
		await expect(sending.send(job(), "openai")).resolves.toBe(picture);
	});

	it("gives up on what's being made at a safeword, and is free to send again after", async () => {
		let signal!: AbortSignal;
		const spy = vi.spyOn(BACKENDS.openai, "generate").mockImplementationOnce((_request, _config, abort) => {
			signal = abort!;
			return new Promise<Blob | null>((_resolve, reject) => abort!.addEventListener("abort", () => reject(new PhotoError("stopped"))));
		});
		const sending = delivery();
		const going = sending.send(job(), "openai");
		const result = expect(going).rejects.toThrow("stopped");
		sending.stopAll();
		await result;
		expect(signal.aborted).toBe(true);
		spy.mockImplementation(async () => picture);
		await expect(sending.send(job(), "openai")).resolves.toBe(picture);
	});
});

describe("PhotoDelivery.handOff", () => {
	it("gives the prompt and the link, filling the chat unless that's switched off", () => {
		const made = delivery().handOff(job(), "manual");
		expect(made.prompt).toContain("a red shirt");
		expect(made.link).toMatch(/^https:\/\//);
		expect(made.fill).toBe(true);
		expect(delivery({ fillChat: false }).handOff(job(), "manual").fill).toBe(false);
	});

	it("warns of an exposed photo only where the link is ChatGPT's", () => {
		const exposed = job({ level: ContentLevel.Exposed });
		setBackendValue("manual", "url", "https://chatgpt.com/");
		expect(delivery().handOff(exposed, "manual").warning).toContain("ChatGPT is likely to refuse");
		expect(delivery().handOff(job(), "manual").warning).toBeUndefined();
		setBackendValue("manual", "url", "https://example.com/");
		expect(delivery().handOff(exposed, "manual").warning).toBeUndefined();
	});

	it("says at the time of asking whether the photo may still go", () => {
		const made = delivery().handOff(job({ barred: "Diaper" }), "manual");
		expect(made.blocked()).toContain("age-play");
	});
});

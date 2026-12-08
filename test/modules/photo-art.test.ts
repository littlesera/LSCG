// Photolab: who may be photographed, what may be sent where, what each backend is sent, and where keys are kept.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreModule } from "Modules/core";
import { canSendPhotoOf, PhotoArtModule, PhotoJob } from "Modules/photo-art";
import { colorName, contentCheck, ContentLevel, fillPrompt, frameSelfie, promptValues } from "PhotoArt/describe";
import { distanceTo, duoCaptions } from "PhotoArt/duo";
import { backendConfig, contentLimit, setBackendValue } from "PhotoArt/localConfig";
import { handOffPrompt, handOffUrl, photoPanel } from "PhotoArt/panel";
import { BACKENDS, blobToDataUrl, dataUrlToBlob, fillTemplate, PhotoRequest, safeUrl, cameraAngle } from "PhotoArt/providers";
import { deflateRawSync } from "node:zlib";
import { boot, resetWorld, player, addToRoom } from "../harness/world";
import { FixtureCharacter, makeAsset, makeCharacter, makeGroup, makeItem, wear } from "../harness/fixtures";
import { sent } from "../harness/room";

const PNG = "data:image/png;base64,aGVsbG8=";

function put(C: FixtureCharacter, group: string, name: string, extra: Record<string, unknown> = {}) {
	const category = group.startsWith("Item") ? "Item" : "Appearance";
	const item = makeItem(Object.assign(makeAsset(makeGroup({ Name: group, Category: category }), { Name: name }), { IsRestraint: ["ItemArms", "ItemTorso"].includes(group) }), extra);
	wear(C, item);
	return C;
}
const dressed = (C: FixtureCharacter) => put(put(C, "Cloth", "Shirt"), "ClothLower", "Skirt");
const level = (C: FixtureCharacter) => contentCheck(C as unknown as Character).level;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let core: CoreModule;
let photos: PhotoArtModule;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

beforeAll(() => {
	[core, photos] = boot(new CoreModule(), new PhotoArtModule());
	URL.createObjectURL = vi.fn(() => "blob:photo");
	URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
	resetWorld({ MemberNumber: 1, Nickname: "Sera", LSCG: { GlobalModule: { enabled: true } } });
	photos.registerDefaultSettings();
	dressed(player());
	addToRoom(player());
	localStorage.clear();
	fetchMock.mockReset();
	vi.stubGlobal("fetch", fetchMock);
	vi.stubGlobal("DialogCanTakePhotos", () => true);
	vi.stubGlobal("CharacterAppearanceVisible", vi.fn(() => true));
	vi.stubGlobal("CharacterAppearanceItemIsHidden", vi.fn(() => false));
});

afterEach(() => {
	photoPanel.close();
	vi.unstubAllGlobals();
});

const job = (extra: Partial<PhotoJob> = {}): PhotoJob =>
	({ memberNumber: 1, level: ContentLevel.Clothed, values: { description: "shirt", tags: "shirt", pose: "standing", background: "plain", attitude: "relaxed", pronouns: "she/her", body: "", avoid: "", mood: "", held: "", scene: "", selfie: "" }, photo: dataUrlToBlob(PNG), ...extra });

describe("content level", () => {
	it("covered is clothed, and items BC doesn't call restraints don't count", () => {
		const C = put(put(dressed(makeCharacter()), "ItemHandheld", "Camera1"), "ItemMisc", "BountySuitcase");
		expect(level(C)).toBe(ContentLevel.Clothed);
		expect(JSON.stringify(promptValues(C as unknown as Character))).not.toMatch(/suitcase/i);
	});

	it("leaves your own camera out of your selfie, but not one someone else is holding", () => {
		const phone = (C: FixtureCharacter) => promptValues(put(C, "ItemHandheld", "Phone1") as unknown as Character);
		const mine = phone(dressed(Object.assign(makeCharacter(), { IsPlayer: () => true })));
		expect(mine.description + mine.tags).not.toMatch(/phone/i);
		expect(mine.selfie).toContain("it can't be seen");
		expect(mine.avoid).toContain("holding phone");
		expect(phone(dressed(makeCharacter())).description).toMatch(/Phone1/);

		// A mirror shows it. Where there is one, the shot is settled either way before the picture is drawn.
		vi.stubGlobal("ChatRoomData", { Background: "DressingRoom1" });
		const random = vi.spyOn(Math, "random").mockReturnValue(0.9);
		frameSelfie();
		expect(phone(dressed(Object.assign(makeCharacter(), { IsPlayer: () => true }))).description).not.toMatch(/phone/i);
		random.mockReturnValue(0.1);
		frameSelfie();
		random.mockRestore();
		const mirrored = phone(dressed(Object.assign(makeCharacter(), { IsPlayer: () => true })));
		expect(mirrored.description).toMatch(/Phone1/);
		expect(mirrored.selfie).toContain("with the phone in the taker's hand");
		expect(mirrored.tags).toMatch(/phone/i);
		expect(mirrored.avoid).not.toMatch(/phone/);
		vi.stubGlobal("ChatRoomData", { Background: "MainHall" });
		frameSelfie();
	});

	it("a restraint is restrained", () => {
		expect(level(put(dressed(makeCharacter()), "ItemArms", "HempRope"))).toBe(ContentLevel.Restrained);
	});

	it("an uncovered slot or an intimate item is exposed", () => {
		expect(level(makeCharacter())).toBe(ContentLevel.Exposed);
		expect(level(put(makeCharacter(), "Cloth", "Shirt"))).toBe(ContentLevel.Exposed);
		expect(level(put(dressed(makeCharacter()), "ItemVulva", "Egg"))).toBe(ContentLevel.Exposed);
	});

	it("hair goes by its slot, not its style number, and is left out of tags", () => {
		const C = makeCharacter();
		wear(C, makeItem(makeAsset(makeGroup({ Name: "HairFront", Category: "Appearance", AllowNone: false, Description: "Front hair" } as never), { Name: "Style1" })));
		const values = promptValues(C as unknown as Character);
		expect(values.description).toBe("Front hair");
		expect(values.tags).toBe("mature female, standing, natural pose");
	});

	it("items covered by clothing don't count, and aren't described", () => {
		const C = put(put(dressed(makeCharacter()), "ItemVulva", "Egg"), "ItemTorso", "Rope");
		vi.mocked(CharacterAppearanceVisible).mockImplementation((_, name) => name !== "Egg" && name !== "Rope");
		expect(level(C)).toBe(ContentLevel.Clothed);
		expect(promptValues(C as unknown as Character).description).not.toMatch(/Egg|Rope/);
		vi.mocked(CharacterAppearanceVisible).mockImplementation(() => true);
		expect(contentCheck(C as unknown as Character)).toEqual({ level: ContentLevel.Exposed, why: "Egg is showing" });
	});

	it("counts coats and clothing mods' extra layers, and says what's missing", () => {
		expect(level(put(put(makeCharacter(), "ClothOuter", "Coat"), "ClothLower_Extra", "Skirt"))).toBe(ContentLevel.Clothed);
		expect(contentCheck(put(makeCharacter(), "Cloth", "Top") as unknown as Character).why).toBe("nothing is worn on the lower body");
		expect(level(put(makeCharacter(), "Cloth", "EveningGown"))).toBe(ContentLevel.Clothed);
	});

	it("rewords item and room names that read as asking for a child", () => {
		const C = put(put(put(makeCharacter(), "Cloth", "LolitaShortDress"), "Bra", "Lace Babydoll"), "ClothAccessory", "SchoolBag");
		vi.stubGlobal("ChatRoomData", { Background: "StudentBedroom1" });
		const values = promptValues(C as unknown as Character);
		expect(Object.values(values).join(" ")).not.toMatch(/loli|baby|school|student/i);
		expect(values.tags).toContain("gothic frilled");
		expect(values.background).toBe("bedroom");
	});

	it("tags colours in words, hair and eyes included", () => {
		const C = makeCharacter();
		const wearing = (group: string, name: string, Color: string[], AllowNone = true) => wear(C, Object.assign(makeItem(
			makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone, Description: group } as never), { Name: name })), { Color }));
		wearing("HairFront", "Style 3", ["#F2D16B"], false);
		wearing("HairBack", "Style 9", ["#f2d16b"], false);
		wearing("Eyes", "Style 1", ["#2a5bd7"], false);
		wearing("Cloth", "Maid Top 2", ["Default", "#101010"]);
		expect(promptValues(C as unknown as Character).tags).toBe("mature female, standing, natural pose, blonde hair, blue eyes, black maid top");
		expect(["#8B4513", "#ff0000", "#fff", "#808080", "#ff69b4", "Default"].map(c => colorName(c)))
			.toEqual(["brown", "red", "white", "grey", "pink", undefined]);
	});

	it("puts the drawn pose and the room into words", () => {
		vi.stubGlobal("ChatRoomData", { Background: "PaddedCell2" });
		const values = promptValues(Object.assign(makeCharacter(), { DrawPose: ["Kneel", "BackElbowTouch"], ActivePose: [] }) as unknown as Character);
		expect(values.pose).toBe("kneeling, arms behind back");
		expect(values.background).toBe("padded cell");
	});

	it("gives the pronouns in words, and as a tag where they say one", () => {
		const values = (pronouns: string) => promptValues(Object.assign(makeCharacter(), { GetPronouns: () => pronouns }) as unknown as Character);
		expect(["SheHer", "HeHim", "TheyThem"].map(p => values(p).pronouns)).toEqual(["she/her", "he/him", "they/them"]);
		expect(["SheHer", "HeHim", "TheyThem"].map(p => values(p).tags)).toEqual(["mature female", "mature male, male focus, masculine, broad shoulders", ""].map(first => [first, "standing, natural pose"].filter(v => !!v).join(", ")));
	});

	it("says outright that a man is a man, and only calls a flat chest flat", () => {
		const values = (pronouns: string, flat: boolean) => promptValues(Object.assign(makeCharacter(),
			{ GetPronouns: () => pronouns, IsFlatChested: () => flat }) as unknown as Character);
		expect(values("HeHim", true).body).toContain("adult man");
		expect(values("HeHim", true).body).toContain("no breasts");
		expect(values("HeHim", true).avoid).toContain("breasts");
		expect(values("HeHim", false).body).toContain("the chest as the reference shows it");
		expect(values("HeHim", false).avoid).not.toContain("breasts");
		expect(values("TheyThem", true).body).toContain("adult man");
		expect(values("SheHer", true).body).not.toContain("man.");
		expect(values("SheHer", false).body).toBe("");
		const prompt = handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, values("HeHim", true));
		expect(prompt.indexOf("adult man")).toBeLessThan(prompt.indexOf("Keep the recognisable setting"));
	});

	it("names the skin tone, which is on the body", () => {
		const skin = (Color: string) => {
			const C = makeCharacter();
			wear(C, Object.assign(makeItem(makeAsset(makeGroup({ Name: "BodyUpper", Category: "Appearance", AllowNone: false } as never), { Name: "Medium" })), { Color }));
			return promptValues(C as unknown as Character).tags;
		};
		expect(["White", "Asian", "Black", "#c68642", "#f1d3c2"].map(skin)).toEqual(["fair skin", "light tan skin", "dark skin", "tan skin", "fair skin"].map(tone => `mature female, standing, natural pose, ${tone}`));
	});

	it("says how an item is tied and where", () => {
		vi.stubGlobal("TypedItemDataLookup", { ItemArmsHempRope: { name: "typed", options: [{ Name: "WristTie" }, { Name: "BoxTie" }] } });
		const C = put(makeCharacter(), "ItemArms", "HempRope", { Property: { TypeRecord: { typed: 1 } } });
		const values = promptValues(C as unknown as Character);
		expect(values.description).toBe("HempRope (box tie, on arms)");
		expect(values.tags).toBe("mature female, bondage, restrained, standing, rope, bound arms, box tie");
	});

	it("adds crafted text only when asked, without names or numbers", () => {
		vi.stubGlobal("CraftingDescription", { Decode: (text: string) => text });
		addToRoom(makeCharacter({ MemberNumber: 4242, Name: "Alice", Nickname: "Alice" }));
		const C = put(makeCharacter(), "Cloth", "Dress", { Craft: { Name: "Alice's midnight gown", Description: "silver crosses, for 4242" } });
		expect(promptValues(C as unknown as Character).description).toBe("Dress");
		expect(promptValues(C as unknown as Character, true).description).toBe('Dress ("midnight gown: silver crosses, for")');
	});

	it("takes the demeanour from the Dominant reputation", () => {
		const demeanour = (Value?: number) => promptValues(
			makeCharacter({ Reputation: Value === undefined ? [] : [{ Type: "Dominant", Value }] } as never) as unknown as Character).attitude;
		expect(demeanour(80)).toContain("commanding");
		expect(demeanour(30)).toContain("confident");
		expect(demeanour()).toContain("relaxed");
		expect(demeanour(-30)).toContain("deferential");
		expect(demeanour(-80)).toContain("yielding");
	});

	it("the prompt names worn things, not people or crafted text", () => {
		const C = put(dressed(makeCharacter({ Nickname: "Alice", MemberNumber: 4242 })), "ItemArms", "HempRope", { Craft: { Name: "Alice's secret" } });
		const prompt = fillPrompt("{{description}} / {{tags}} / {{pose}}", promptValues(C as unknown as Character));
		expect(prompt).toContain("HempRope");
		expect(prompt).toContain("standing");
		expect(prompt).not.toMatch(/Alice|4242|secret/);
	});
});

describe("whose photo may be sent", () => {
	const alice = (allowance?: string, extra: Record<string, unknown> = {}) => addToRoom(makeCharacter({
		MemberNumber: 2, Nickname: "Alice", LSCG: { PhotoArtModule: allowance ? { enabled: false, allowance } : undefined }, ...extra,
	} as never)) as unknown as Character;

	it("yourself, always", () => {
		expect(canSendPhotoOf(player() as unknown as Character)).toBe(true);
	});

	it("no one without LSCG, without the setting, or set to Nobody", () => {
		expect(canSendPhotoOf(addToRoom(makeCharacter({ MemberNumber: 3 })) as unknown as Character)).toBe(false);
		expect(canSendPhotoOf(alice())).toBe(false);
		expect(canSendPhotoOf(alice("Nobody"))).toBe(false);
	});

	it("follows their level and their item permission", () => {
		expect(canSendPhotoOf(alice("Public"))).toBe(true);
		expect(canSendPhotoOf(alice("Whitelist"))).toBe(false);
		expect(canSendPhotoOf(alice("Whitelist", { WhiteList: [1] }))).toBe(true);
		expect(canSendPhotoOf(alice("Lovers", { WhiteList: [1] }))).toBe(false);
		expect(canSendPhotoOf(alice("Lovers", { LoverMemberNumber: [1] }))).toBe(true);
		vi.mocked(ServerChatRoomGetAllowItem).mockReturnValueOnce(false);
		expect(canSendPhotoOf(alice("Public"))).toBe(false);
	});

	it("shares only the permission with the room", () => {
		photos.settings.allowance = "Lovers";
		photos.settings.promptTemplate = "private words";
		expect(core.publicSettings.PhotoArtModule).toEqual({ enabled: false, allowance: "Lovers" });
	});
});

describe("sending", () => {
	beforeEach(() => {
		setBackendValue("openai", "key", "sk-test");
		photos.settings.enabled = true;
		photos.settings.backend = "openai";
	});

	const click = (label: string) => Array.from(document.querySelectorAll("button")).filter(b => b.textContent === label).pop()!.click();

	it("keeps keys out of the account's settings", () => {
		expect(JSON.stringify(player().LSCG)).not.toContain("sk-test");
		expect(backendConfig("openai").key).toBe("sk-test");
	});

	it("never lets a hosted backend take exposed photos, whatever was saved", () => {
		setBackendValue("openai", "limit", ContentLevel.Exposed);
		expect(contentLimit("openai")).toBe(ContentLevel.Restrained);
	});

	it("makes no request for a photo over the limit", async () => {
		await expect(photos.send(job({ level: ContentLevel.Restrained }), "openai")).rejects.toThrow("over the limit");
		put(player(), "ItemArms", "HempRope");
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(document.body.textContent).toContain("Not sent to OpenAI");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("waits for the Send button when asked to confirm", async () => {
		fetchMock.mockResolvedValue(json({ data: [{ b64_json: "aGVsbG8=" }] }));
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(fetchMock).not.toHaveBeenCalled();
		click("Send to OpenAI");
		await vi.waitFor(() => expect(document.body.textContent).toContain("Your picture from OpenAI"));
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("only shows the photo when switched off, and sends nothing from a room that blocks photos", () => {
		photos.settings.confirm = false;
		photos.settings.enabled = false;
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(photoPanel.count).toBe(1);
		expect(document.body.textContent).not.toContain("OpenAI");
		photos.settings.enabled = true;
		vi.stubGlobal("DialogCanTakePhotos", () => false);
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(document.body.textContent).toContain("doesn't allow photos");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("checks permission again when the button is clicked", async () => {
		const alice = addToRoom(dressed(makeCharacter({ MemberNumber: 2, Nickname: "Alice", LSCG: { PhotoArtModule: { allowance: "Public" } } })));
		photos.OnPhoto(alice as unknown as Character, PNG);
		alice.LSCG.PhotoArtModule.allowance = "Nobody";
		click("Send to OpenAI");
		await vi.waitFor(() => expect(document.body.textContent).toContain("doesn't allow photos of them"));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("always asks before sending to NovelAI, with its own tags", () => {
		setBackendValue("novelai", "key", "pst-test");
		photos.settings.backend = "novelai";
		photos.settings.confirm = false;
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(document.body.textContent).toContain("Send to NovelAI");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("adds what's in the photo to a prompt you wrote, unless it places it or you turn that off", async () => {
		fetchMock.mockImplementation(async () => json({ data: [{ b64_json: "aGVsbG8=" }] }));
		const sentPrompt = async (template: string) => {
			photos.settings.promptTemplate = template;
			await photos.send(job(), "openai");
			return (fetchMock.mock.lastCall![1]!.body as FormData).get("prompt") as string;
		};
		expect(await sentPrompt("run my workflow")).toContain("From this photo:\nCharacter: shirt\nPosition: standing\nDemeanour: relaxed\nSetting: plain");
		expect(await sentPrompt("{{description}} {{pose}} {{attitude}} {{background}} {{pronouns}}")).not.toContain("From this photo");
		photos.settings.addDetails = false;
		expect(await sentPrompt("run my workflow")).toBe("run my workflow\nThe character is an adult.");
	});

	it("adds the long description for NovelAI only to carry crafted text", async () => {
		setBackendValue("novelai", "key", "pst-test");
		fetchMock.mockImplementation(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]) as BodyInit));
		const sentPrompt = async () => {
			await photos.send(job(), "novelai");
			const form = fetchMock.mock.lastCall![1]!.body as FormData;
			const text = await new Promise<string>(resolve => {
				const reader = new FileReader();
				reader.onload = () => resolve(reader.result as string);
				reader.readAsText(form.get("request") as Blob);
			});
			return (JSON.parse(text) as { input: string }).input;
		};
		setBackendValue("novelai", "angle", "side");
		expect(await sentPrompt()).toContain("cel shading, vivid colors, from side, ");
		setBackendValue("novelai", "mode", "redraw");
		expect(cameraAngle("front")).toEqual({ tags: "straight-on", avoid: "" });
		expect([0, 0.3, 0.6, 0.99].map(n => cameraAngle("varied", n).tags))
			.toEqual(["three-quarter view", "from side", "three-quarter view, from above", "three-quarter view, from below"]);
		setBackendValue("novelai", "mode", "text");
		expect(await sentPrompt()).not.toContain("In detail");
		photos.settings.craftText = true;
		expect(await sentPrompt()).toContain("In detail: shirt");
	});

	it("says the character is an adult even if the template doesn't", async () => {
		fetchMock.mockResolvedValue(json({ data: [{ b64_json: "aGVsbG8=" }] }));
		photos.settings.promptTemplate = "draw {{tags}}";
		photos.settings.addDetails = false;
		await photos.send(job(), "openai");
		expect((fetchMock.mock.calls[0][1]!.body as FormData).get("prompt")).toBe("draw shirt\nThe character is an adult.");
	});

	it("won't send a prompt with a word for a child in it", async () => {
		for (const word of ["a young girl", "teenage", "loli", "child"]) {
			photos.settings.promptTemplate = `draw ${word}`;
			await expect(photos.send(job(), "openai"), word).rejects.toThrow("words for children");
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("never sends age-play or school-themed items anywhere", async () => {
		put(player(), "Cloth", "AdultBabyDress1");
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(document.body.textContent).toContain("doesn't send photos with age-play");
		await expect(photos.send(job({ barred: "Diaper" }), "openai")).rejects.toThrow("age-play");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("pauses a backend after three refusals in a row", async () => {
		setBackendValue("openrouter", "key", "or-test");
		fetchMock.mockImplementation(async () => json({ error: { code: "moderation_blocked", message: "no" } }, 400));
		for (let i = 0; i < 3; i++) await expect(photos.send(job(), "openrouter")).rejects.toThrow("moderation_blocked");
		await expect(photos.send(job(), "openrouter")).rejects.toThrow("paused");
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});
});

describe("manual hand-off", () => {
	const panel = () => document.querySelector<HTMLElement>('[aria-label="Photos"]')!;
	const button = (label: string) => Array.from(panel().querySelectorAll("button")).find(b => b.textContent === label)!;
	const writeText = vi.fn<(text: string) => Promise<void>>();
	const write = vi.fn<(items: unknown[]) => Promise<void>>();
	const open = vi.fn<(url: string) => object | null>();
	const take = () => photos.OnPhoto(player() as unknown as Character, PNG);
	const note = () => photoPanel.current!.note;
	const esc = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
	const OPEN = "Copy photo and open ChatGPT";

	beforeEach(() => {
		writeText.mockReset().mockResolvedValue(undefined);
		write.mockReset().mockResolvedValue(undefined);
		open.mockReset().mockReturnValue({});
		vi.stubGlobal("open", open);
		vi.stubGlobal("ClipboardItem", class { constructor(public items: unknown) { } });
		Object.defineProperty(navigator, "clipboard", { value: { writeText, write }, configurable: true });
		photos.settings.enabled = true;
		photos.settings.backend = "manual";
	});

	it("readies a photo without sending or opening anything", () => {
		take();
		expect(button(OPEN)).toBeTruthy();
		expect(open).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("copies the photo and opens ChatGPT with the prompt filled in", async () => {
		setBackendValue("manual", "url", "https://chatgpt.com/g/g-abc-redraw");
		setBackendValue("manual", "prompt", "run my workflow for an adult character: {{pose}}");
		take();
		button(OPEN).click();
		await vi.waitFor(() => expect(open).toHaveBeenCalled());
		expect(write).toHaveBeenCalledOnce();
		expect(note()).toBe(""); // nothing left to say
		const url = new URL(open.mock.calls[0][0]);
		expect(url.pathname).toBe("/g/g-abc-redraw");
		const filled = url.searchParams.get("prompt")!;
		expect(filled).toContain("run my workflow for an adult character: standing");
		expect(filled).toContain("Character: Shirt; Skirt");
	});

	it("puts the prompt in the link only for ChatGPT, and only if asked to", () => {
		const url = (link: string, fill = true) => handOffUrl({ link, fill, prompt: "p", blocked: () => null });
		expect(url("https://chatgpt.com/")).toBe("https://chatgpt.com/?prompt=p");
		expect(url("https://chatgpt.com/", false)).toBe("https://chatgpt.com/");
		expect(url("https://chatgpt.com.example/")).toBe("https://chatgpt.com.example/");
	});

	it("keeps the occasional buttons in a menu, and copies the prompt from it", async () => {
		take();
		const menu = panel().querySelector("details")!;
		expect(menu.open).toBe(false);
		expect(menu.textContent).toContain("Save prompt as text");
		button("Copy prompt").click();
		await vi.waitFor(() => expect(note()).toBe("Prompt copied."));
		expect(writeText.mock.calls[0][0]).toContain("semi-realistic painterly");
	});

	const labelled = (label: string) => panel().querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;

	it("Esc closes the menu, then shrinks the flyout to a tab, and only then does the game get it", () => {
		const game = vi.fn();
		window.addEventListener("keydown", game);
		take();
		panel().querySelector("details")!.open = true;
		esc();
		expect(panel().querySelector("details")!.open).toBe(false);
		esc();
		expect(button("Show photos (1)")).toBeTruthy();
		expect(panel().querySelector("img")).toBeNull();
		expect(game).not.toHaveBeenCalled();
		esc();
		expect(game).toHaveBeenCalledOnce();
		window.removeEventListener("keydown", game);
	});

	it("closes outright from the flyout, keeping the photos for next time", () => {
		take();
		labelled("Close until the next photo").click();
		expect(panel()).toBeNull();
		take();
		expect(panel().textContent).toContain("2 of 2");
	});

	it("brings the photos back from the tab, and keeps them even if the tab is closed", () => {
		take();
		labelled("Minimize").click();
		button("Show photos (1)").click();
		expect(panel().querySelector("img")).toBeTruthy();
		labelled("Minimize").click();
		labelled("Close").click();
		expect(panel()).toBeNull();
		take();
		expect(panel().textContent).toContain("2 of 2");
	});

	it("checks permission again when an earlier photo is shown", () => {
		const alice = addToRoom(dressed(makeCharacter({ MemberNumber: 2, Nickname: "Alice", LSCG: { PhotoArtModule: { allowance: "Public" } } })));
		photos.OnPhoto(alice as unknown as Character, PNG);
		take();
		alice.LSCG.PhotoArtModule.allowance = "Nobody";
		button("‹").click();
		expect(button(OPEN)).toBeUndefined();
		expect(panel().textContent).toContain("doesn't allow photos of them");
	});

	it("says when the copy or the new tab is blocked", async () => {
		writeText.mockRejectedValue(new Error("denied"));
		open.mockReturnValue(null);
		take();
		button("Copy prompt").click();
		await vi.waitFor(() => expect(panel().textContent).toContain("wouldn't copy"));
		button(OPEN).click();
		await vi.waitFor(() => expect(panel().textContent).toContain("blocked the new tab"));
	});

	it("warns before an exposed photo goes to ChatGPT, but not to a commission page", () => {
		player().Appearance = [];
		take();
		expect(panel().textContent).toContain("likely to refuse");
		photoPanel.close();
		setBackendValue("manual", "url", "https://commissions.example/order");
		take();
		expect(panel().textContent).not.toContain("likely to refuse");
		expect(button("Copy photo and open link")).toBeTruthy();
	});

	it("builds the prompt from the options, unless you wrote your own", async () => {
		const copied = async () => {
			photoPanel.close();
			writeText.mockClear();
			take();
			button("Copy prompt").click();
			return writeText.mock.calls[0][0];
		};
		Object.assign(photos.settings, { handOffStyle: "ink wash", keepBackground: false, creative: false });
		const built = await copied();
		expect(built).toContain("ink wash illustration");
		expect(built).toContain("choose a setting");
		expect(built).toContain("Keep the source pose");
		photos.settings.promptTemplate = "my adult brief";
		const own = await copied();
		expect(own).toContain("my adult brief\n\nThis is a selfie");
		expect(own).toContain("\n\nFrom this photo:\nCharacter: ");
	});
});

describe("backends", () => {
	const req: PhotoRequest = { prompt: 'a "quoted"\nprompt', photo: dataUrlToBlob(PNG) };
	const signal = new AbortController().signal;
	const call = (n = 0) => ({ url: fetchMock.mock.calls[n][0], init: fetchMock.mock.calls[n][1]!, headers: new Headers(fetchMock.mock.calls[n][1]!.headers) });
	const body = (n = 0) => JSON.parse(call(n).init.body as string) as any;

	it("OpenAI: the photo and prompt as a form to the edits endpoint", async () => {
		fetchMock.mockResolvedValue(json({ data: [{ b64_json: "aGVsbG8=" }] }));
		const image = await BACKENDS.openai.generate!(req, { ...BACKENDS.openai.defaults, key: "k" }, signal);
		expect(image!.size).toBe(5);
		expect(call().url).toBe("https://api.openai.com/v1/images/edits");
		expect(call().headers.get("Authorization")).toBe("Bearer k");
		const form = call().init.body as FormData;
		expect(form.get("model")).toBe("gpt-image-2.6-flare");
		expect(form.get("prompt")).toBe(req.prompt);
		expect(form.get("image[]")).toBeTruthy();
	});

	it("Gemini: inline photo, skips thinking parts, and reports a refusal", async () => {
		const cfg = { ...BACKENDS.gemini.defaults, key: "k" };
		fetchMock.mockResolvedValueOnce(json({ candidates: [{ content: { parts: [
			{ thought: true, inlineData: { data: "eA==" } }, { text: "here" }, { inlineData: { data: "aGVsbG8=", mimeType: "image/png" } },
		] } }] }));
		expect((await BACKENDS.gemini.generate!(req, cfg, signal))!.size).toBe(5);
		expect(call().url).toContain("/models/gemini-nano-banana-2.1:generateContent");
		expect(call().headers.get("x-goog-api-key")).toBe("k");
		expect(body().contents[0].parts[1].inline_data).toEqual({ mime_type: "image/png", data: "aGVsbG8=" });
		fetchMock.mockResolvedValueOnce(json({ candidates: [{ finishReason: "IMAGE_SAFETY" }] }));
		await expect(BACKENDS.gemini.generate!(req, cfg, signal)).rejects.toMatchObject({ refused: true });
	});

	it("OpenRouter: the photo as a reference", async () => {
		fetchMock.mockResolvedValue(json({ data: [{ b64_json: "aGVsbG8=" }] }));
		await BACKENDS.openrouter.generate!(req, { ...BACKENDS.openrouter.defaults, key: "k" }, signal);
		expect(call().url).toBe("https://openrouter.ai/api/v1/images");
		expect(body().input_references[0].image_url.url).toBe(PNG);
	});

	it("custom: fills the template safely and reads the image path", async () => {
		fetchMock.mockResolvedValue(json({ out: [PNG] }));
		const image = await BACKENDS.custom.generate!(req, { ...BACKENDS.custom.defaults, url: "https://example.com/hook", key: "k", path: "out.0" }, signal);
		expect(image!.size).toBe(5);
		expect(call().headers.get("Authorization")).toBe("Bearer k");
		expect(body()).toEqual({ prompt: req.prompt, image: PNG });
	});

	it("custom: send only, with the photo attached to a form", async () => {
		fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
		const cfg = { url: "https://example.com/hook", bodyType: "form" as const, response: "none" as const, body: '{ "content": "{{prompt}}", "files[0]": "{{image}}" }' };
		expect(await BACKENDS.custom.generate!(req, cfg, signal)).toBeNull();
		const form = call().init.body as FormData;
		expect(form.get("content")).toBe(req.prompt);
		expect((form.get("files[0]") as File).name).toBe("photo.png");
	});

	describe("NovelAI", () => {
		const cfg = () => ({ ...BACKENDS.novelai.defaults, key: "k", mode: "reference" });
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

		/** A one-file zip: local header, data, central directory, end record. */
		function zip(data: Uint8Array, method: number): Uint8Array {
			const bytes = new Uint8Array(30 + 1 + data.length + 46 + 1 + 22);
			const view = new DataView(bytes.buffer);
			view.setUint32(0, 0x04034b50, true);
			view.setUint16(26, 1, true);
			bytes.set(data, 31);
			const entry = 31 + data.length;
			view.setUint32(entry, 0x02014b50, true);
			view.setUint16(entry + 10, method, true);
			view.setUint32(entry + 20, data.length, true);
			view.setUint32(entry + 42, 0, true);
			const end = entry + 47;
			view.setUint32(end, 0x06054b50, true);
			view.setUint32(end + 16, entry, true);
			return bytes;
		}

		beforeEach(() => {
			vi.stubGlobal("createImageBitmap", vi.fn(async () => ({})));
			vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as never);
			vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(dataUrlToBlob(PNG)));
		});
		afterEach(() => vi.restoreAllMocks());

		const sentRequest = async () => {
			const part = (fetchMock.mock.calls[0][1]!.body as FormData).get("request") as Blob;
			return JSON.parse(atob((await blobToDataUrl(part)).split(",")[1])) as any;
		};

		it("draws larger and follows the prompt harder when asked", async () => {
			fetchMock.mockResolvedValue(new Response(zip(png, 0) as BodyInit));
			await BACKENDS.novelai.generate!({ prompt: "solo", photo: dataUrlToBlob(PNG) }, { ...cfg(), mode: "text", size: "large", guidance: "6" }, signal);
			expect((await sentRequest()).parameters).toMatchObject({ width: 1024, height: 1536, scale: 6, steps: 28 });
		});

		it("sends the photo as its own part, redrawn, with the age tags", async () => {
			fetchMock.mockResolvedValue(new Response(zip(png, 0) as BodyInit));
			const image = await BACKENDS.novelai.generate!({ prompt: "solo", photo: dataUrlToBlob(PNG) }, { ...cfg(), negative: "" }, signal);
			expect(image).toMatchObject({ type: "image/png", size: png.length });
			expect(fetchMock.mock.calls[0][0]).toBe("https://image.novelai.net/ai/generate-image");
			expect((fetchMock.mock.calls[0][1]!.body as FormData).get("director_ref_0")).toBeTruthy();
			const sentBody = await sentRequest();
			expect(sentBody).toMatchObject({ model: "nai-diffusion-5-full", action: "generate", input: "adult, solo" });
			expect(sentBody.parameters).toMatchObject({
				params_version: 4, width: 832, height: 1216, scale: 5, steps: 28,
				director_reference_images_cached: [{ data: "director_ref_0" }],
				director_reference_descriptions: [{ caption: { base_caption: "character_mainoutfit" } }],
				director_reference_strength_values: [1.5], director_reference_secondary_strength_values: [0],
			});
			expect(sentBody.parameters.image).toBeUndefined();
			expect(sentBody.parameters.negative_prompt).toBe("child, loli, shota, young, underage");
		});

		it("sends an enlarged character on white, and a style example as a second reference", async () => {
			const draw = vi.fn();
			const pixels = new Uint8ClampedArray(4 * 4 * 4).fill(255);
			pixels.set([10, 10, 10, 255], 4 * 5); // one dark pixel at (1, 1)
			vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 4, height: 4 })));
			vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
				{ drawImage: draw, fillRect: vi.fn(), getImageData: () => ({ data: pixels }) } as never);
			fetchMock.mockResolvedValueOnce(new Response(png as BodyInit));
			await BACKENDS.novelai.generate!({ ...req, character: dataUrlToBlob(PNG) }, { ...cfg(), styleImage: PNG, refStrength: "3" }, signal);
			// The one pixel that isn't white is cropped out and enlarged to fill the character's side.
			expect(draw.mock.calls.some(call => call.slice(1, 5).join() === "1,1,1,1" && call[7] === 600)).toBe(true);
			const form = fetchMock.mock.calls[0][1]!.body as FormData;
			expect(form.get("director_ref_1")).toBeTruthy();
			const { parameters } = await sentRequest();
			expect(parameters.director_reference_descriptions.map((d: any) => d.caption.base_caption)).toEqual(["character_mainoutfit", "style"]);
			expect(parameters.director_reference_strength_values).toEqual([3, 1]);
		});

		it("sends only words by default", async () => {
			fetchMock.mockResolvedValueOnce(new Response(png as BodyInit));
			await BACKENDS.novelai.generate!(req, { ...BACKENDS.novelai.defaults, key: "k" }, signal);
			const parts: string[] = [];
			(fetchMock.mock.calls[0][1]!.body as FormData).forEach((_, name) => parts.push(name));
			expect(parts).toEqual(["request"]);
			const sentBody = await sentRequest();
			expect(sentBody.action).toBe("generate");
			expect(Object.keys(sentBody.parameters).filter(key => /^(image|director_|strength)/.test(key))).toEqual(["image_format"]);
		});

		it("can paint over the photo instead", async () => {
			fetchMock.mockResolvedValueOnce(new Response(png as BodyInit));
			await BACKENDS.novelai.generate!(req, { ...cfg(), mode: "redraw" }, signal);
			expect((fetchMock.mock.calls[0][1]!.body as FormData).get("image")).toBeTruthy();
			const sentBody = await sentRequest();
			expect(sentBody.action).toBe("img2img");
			expect(sentBody.parameters).toMatchObject({ image: "image", strength: 0.45, width: 704, height: 1408 });
			expect(sentBody.parameters.director_reference_images_cached).toBeUndefined();
		});

		it("reads a compressed zip or a bare picture", async () => {
			const run = () => BACKENDS.novelai.generate!(req, cfg(), signal);
			fetchMock.mockResolvedValueOnce(new Response(zip(new Uint8Array(deflateRawSync(png)), 8) as BodyInit));
			expect((await run())!.size).toBe(png.length);
			fetchMock.mockResolvedValueOnce(new Response(png as BodyInit));
			expect((await run())!.type).toBe("image/png");
			fetchMock.mockResolvedValueOnce(json({ message: "nothing" }));
			await expect(run()).rejects.toThrow("no image");
		});
	});

	describe("PixAI", () => {
		const cfg = () => ({ ...BACKENDS.pixai.defaults, key: "k" });
		const run = async () => {
			vi.useFakeTimers();
			const done = BACKENDS.pixai.generate!(req, cfg(), signal);
			done.catch(() => { /* asserted by the caller */ });
			await vi.runAllTimersAsync();
			vi.useRealTimers();
			return done;
		};
		const upTo = (...after: Response[]) => {
			for (const answer of [json({ uploadUrl: "https://storage.example/put?sig=1", externalId: "ext" }), new Response(null), json({ id: "m1" }), json({ id: "t1", status: "waiting" }), ...after])
				fetchMock.mockResolvedValueOnce(answer);
		};

		it("uploads the photo, draws with it as a reference, and downloads the result", async () => {
			upTo(json({ code: "NOT_FOUND" }, 404), json({ status: "running" }),
				json({ status: "completed", outputs: { mediaIds: ["m2"], mediaUrls: ["https://images.example/out.webp"] } }), new Response("img"));
			expect(await run()).toBeTruthy();
			expect(call(0).url).toBe("https://api.pixai.art/v2/media/image/upload-url");
			expect(call(1).init.method).toBe("PUT");
			expect(call(1).headers.has("Authorization")).toBe(false);
			expect(body(2)).toEqual({ externalId: "ext", isEphemeral: true });
			expect(body(3)).toEqual({
				modelVersionId: "2024383379556065549", prompt: req.prompt, negativePrompt: "child, loli, shota, young, underage",
				contextImages: ["m1"], aspectRatio: "9:16", batchSize: 1, promptHelper: "disable", style: { type: "preset", key: "semi-realistic" },
			});
			expect(call(7).headers.has("Authorization")).toBe(false);
		});

		it("counts a rejected prompt as a refusal, and reports a failed task", async () => {
			upTo(json({ status: "failed", taskStatusMsgI18n: { defaultMessage: "out of memory" } }));
			await expect(run()).rejects.toThrow("out of memory");
			fetchMock.mockReset();
			fetchMock.mockResolvedValueOnce(json({ code: "NSFW_PROMPT_REJECTED", message: "rejected" }, 422));
			await expect(run()).rejects.toMatchObject({ refused: true });
		});

		it("gives the link if the finished picture can't be downloaded", async () => {
			upTo(json({ status: "completed", outputs: { mediaUrls: ["https://images.example/out.webp"] } }));
			fetchMock.mockRejectedValueOnce(new TypeError("blocked"));
			await expect(run()).rejects.toThrow("https://images.example/out.webp");
		});
	});

	it("never puts the key in an error", async () => {
		fetchMock.mockResolvedValue(json({ error: { message: "bad key sk-secret" } }, 401));
		await expect(BACKENDS.openai.generate!(req, { ...BACKENDS.openai.defaults, key: "sk-secret" }, signal))
			.rejects.toThrow("bad key ***");
	});

	it("ComfyUI: uploads, queues the workflow, waits, and fetches the result", async () => {
		vi.useFakeTimers();
		fetchMock
			.mockResolvedValueOnce(json({ name: "up.png", subfolder: "" }))
			.mockResolvedValueOnce(json({ prompt_id: "abc" }))
			.mockResolvedValueOnce(json({}))
			.mockResolvedValueOnce(json({ abc: { outputs: { 9: { images: [{ filename: "out.png", subfolder: "", type: "output" }] } } } }))
			.mockResolvedValueOnce(new Response("img"));
		const workflow = '{ "1": { "inputs": { "text": "{{prompt}}", "image": "{{image}}", "seed": "{{seed}}" } } }';
		const done = BACKENDS.comfyui.generate!(req, { ...BACKENDS.comfyui.defaults, workflow }, signal);
		await vi.runAllTimersAsync();
		vi.useRealTimers();
		expect(await done).toBeTruthy();
		const inputs = body(1).prompt["1"].inputs;
		expect(inputs).toMatchObject({ text: req.prompt, image: "up.png" });
		expect(typeof inputs.seed).toBe("number");
		expect(call(4).url).toBe("http://127.0.0.1:8188/view?filename=out.png&subfolder=&type=output");
	});

	it("only fills placeholders once, so a prompt can't pull in the key", () => {
		expect(fillTemplate({ a: "{{prompt}}", b: "x {{prompt}} y" }, { prompt: "{{key}}", key: "secret" }))
			.toEqual({ a: "{{key}}", b: "x {{key}} y" });
	});

	it("refuses plain http except to this computer", () => {
		expect(() => safeUrl("http://192.168.0.5:8188")).toThrow("https");
		expect(() => safeUrl("javascript:alert(1)")).toThrow();
		expect(safeUrl("http://localhost:8188")).toBe("http://localhost:8188/");
	});
});

describe("selfie with someone", () => {
	const friend = (extra: Record<string, unknown> = {}) => {
		const C = dressed(makeCharacter({ MemberNumber: 2, Nickname: "Mira", LSCG: { PhotoArtModule: { enabled: true, allowance: "Public" } } } as never));
		addToRoom(C);
		return C as unknown as Character;
	};

	it("judges how far off they are by their place in the room, or by map tiles in the map view", () => {
		const C = friend();
		vi.stubGlobal("ChatRoomMapViewIsActive", () => false);
		vi.stubGlobal("ChatRoomCharacter", [player(), C]);
		expect(distanceTo(C)).toBe("close");
		vi.stubGlobal("ChatRoomCharacter", [player(), {}, {}, C]);
		expect(distanceTo(C)).toBe("near");
		vi.stubGlobal("ChatRoomCharacter", [player(), {}, {}, {}, C]);
		expect(distanceTo(C)).toBe("far");

		vi.stubGlobal("ChatRoomMapViewIsActive", () => true);
		Object.assign(player(), { MapData: { Pos: { X: 5, Y: 5 } } });
		Object.assign(C, { MapData: { Pos: { X: 6, Y: 4 } } });
		expect(distanceTo(C)).toBe("close");
		Object.assign(C, { MapData: { Pos: { X: 20, Y: 5 } } });
		expect(distanceTo(C)).toBe("far");
	});

	it("is judged by the stricter of the two, and needs the other's say-so", () => {
		const C = friend();
		put(C as unknown as FixtureCharacter, "ItemArms", "HempRope");
		const duo = photos.createDuoJob(C, PNG, "near");
		expect(duo.level).toBe(ContentLevel.Restrained);
		expect(duo.memberNumber).toBe(2);
		expect(canSendPhotoOf(C)).toBe(true);
		Object.assign(C, { LSCG: {} });
		expect(canSendPhotoOf(C)).toBe(false);
	});

	it("asks a drawing model for both, telling them apart by side and not by name", () => {
		photos.settings.backend = "manual";
		const job = photos.createDuoJob(friend(), PNG, "far");
		const prompt = (photos as unknown as { promptFor(j: PhotoJob, b: string): string }).promptFor(job, "manual");
		expect(prompt).toContain("selfie of two adults");
		expect(prompt).toContain("Left, taking the selfie:");
		expect(prompt).toContain("it is not the layout of the shot");
		expect(prompt).toContain("the character on the right of the reference is well back across the room");
		expect(prompt).toContain("No mirror");
		expect(prompt).not.toMatch(/Mira|Sera|the character looking into the lens/);
	});

	it("gives NovelAI each one's tags apart", () => {
		const job = photos.createDuoJob(friend(), PNG, "close");
		const prompt = (photos as unknown as { promptFor(j: PhotoJob, b: string): string }).promptFor(job, "novelai");
		expect(prompt).toMatch(/^duo, /);
		expect(prompt).not.toMatch(/solo|full body|shirt|, ,/i);
		const [mine, theirs] = duoCaptions(job.values, job.duo!);
		expect(mine.prompt).toContain("taking selfie");
		expect(theirs.prompt).toContain("close together");
		expect(theirs.prompt).toContain("shirt");
		expect(mine.x).toBeLessThan(theirs.x);
	});
});

describe("settings every service shares", () => {
	const promptFor = (backend: string) => (photos as unknown as { promptFor(j: PhotoJob, b: string): string }).promptFor(job(), backend);

	it("asks every written prompt for your picture style", () => {
		photos.settings.handOffStyle = "watercolour";
		for (const backend of ["manual", "openai", "comfyui"]) expect(promptFor(backend), backend).toContain("high-quality watercolour illustration");
		photos.settings.promptTemplate = "My {{style}} workflow";
		expect(promptFor("openai")).toContain("My watercolour workflow");
		photos.settings.handOffStyle = "loli";
		expect(() => promptFor("openai")).toThrow(/picture style/);
	});

	it("tells ComfyUI and custom endpoints what to keep out, wherever they ask", async () => {
		const req = { prompt: "p", photo: dataUrlToBlob(PNG), avoid: "wide hips" };
		fetchMock.mockResolvedValue(json({}));
		const cfg = { url: "https://example.com/draw", response: "none" as const, body: '{ "no": "{{negative}}" }' };
		await BACKENDS.custom.generate!(req, cfg, new AbortController().signal);
		expect((JSON.parse(fetchMock.mock.calls[0][1]!.body as string) as { no: string }).no).toBe("child, loli, shota, young, underage, wide hips");
	});

	it("sends OpenAI a quality only if one is chosen", async () => {
		const send = async (quality?: string) => {
			fetchMock.mockReset();
			fetchMock.mockResolvedValue(json({ data: [{ b64_json: "aGVsbG8=" }] }));
			await BACKENDS.openai.generate!({ prompt: "p", photo: dataUrlToBlob(PNG) }, { key: "k", model: "m", quality }, new AbortController().signal);
			return (fetchMock.mock.calls[0][1]!.body as FormData).get("quality");
		};
		expect(await send()).toBeNull();
		expect(await send("low")).toBe("low");
	});
});

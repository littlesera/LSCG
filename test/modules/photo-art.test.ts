// Photolab: who may be photographed, what may be sent where, what each backend is sent, and where keys are kept.
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { CoreModule } from "Modules/core";
import { PhotoArtModule } from "Modules/photo-art";
import { PhotoJob } from "PhotoArt/delivery";
import { canSendPhotoOf, choosePhotoLevel, photoAccessPending, photoLevelChosen, settlePhotoAccess } from "PhotoArt/permission";
import { ASK_TIMEOUT_MS, forgetPhotoAccess } from "PhotoArt/access";
import { cleanOwnText, colorName, contentCheck, ContentLevel, customRoomURL, fillPrompt, selfOf, forgetPoses, frameSelfie, promptValues as promptValuesWithFeet, STANCES, waistOf, youthWord } from "PhotoArt/describe";
import { ANATOMY_AVOID } from "PhotoArt/anatomy";
import { faceOf, faceShown, faceWords } from "PhotoArt/expression";
import { FOOT_POSES, framingFor, MOUTH_POSES, partPoolFor, poseLabel, HAND_POSES, HAND_VIEWS, NECK_POSES, partPoseFor, PHOTO_ZONES, PhotoZone, REFERENCE_BAND, THIGH_POSES, TUMMY_POSES, viewFor, ZONE_ACTIVITIES } from "PhotoArt/framing";
import { ONE_CHARACTER, ONE_CHARACTER_AVOID, PERSPECTIVE_AVOID, QUALITY_AVOID } from "PhotoArt/quality";
import { guardsFor, posingFor } from "PhotoArt/shot";
import { awarenessOf, cuddleWith, distanceInRoom, distanceTo, duoCaptions } from "PhotoArt/duo";
import { keepsLocal } from "PhotoArt/accountBlock";
import { backendConfig, migrateShare, setBackendValue, setShareValue, shareConfig } from "PhotoArt/localConfig";
import { accountVault, forgetSecrets, keyStatus, needsUnlock, saveSecrets, setKeepLocal, shareLocked, unlockSecrets } from "PhotoArt/secrets";
import { openVault, sealVault } from "PhotoArt/vault";
import { fetchHistory, historyAvailable, historyItem, objectName, removeUpload, ShareLabels, shareConfigured, slug, uploadPhoto } from "PhotoArt/share";
import { itemFromKey, signRequest } from "PhotoArt/s3";
import { captionOf, filterHistory } from "PhotoArt/history";
import { dayOf, filterStacks, layoutStacks, mergeStacks, openStacks, stackCaption, StackHost, stacksFromHistory } from "PhotoArt/stacks";
import { attachGallery, galleryLink, galleryLinks, linkMessages } from "PhotoArt/gallery";
import { addBackend, backendList, makeMain, removeBackend, reorderBackends, unlisted } from "PhotoArt/backendList";
import { GuiPhotoArt } from "Settings/photoArt";
import { handOffUrl, PhotoSharer, photoPanel, shortForLink, whenTaken } from "PhotoArt/panel";
import { PhotoStore, SavedPhoto } from "PhotoArt/store";
import { composePrompt, DEFAULT_PHOTO_PROMPT, handOffPrompt } from "PhotoArt/prompt";
import { contentLimit } from "PhotoArt/backendStatus";
import type { PhotoBackend } from "Settings/Models/photoArt";
import { BACKENDS, blobToDataUrl, dataUrlToBlob, fillTemplate, PhotoRequest, safeUrl, cameraAngle, shapeFor } from "PhotoArt/providers";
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
/** A character with nothing on the feet is also told to be barefoot. Most tests are about something else, so it's left out
 *  of what they compare; the "feet" tests below look at it. */
const promptValues = (...args: Parameters<typeof promptValuesWithFeet>) => {
	const v = promptValuesWithFeet(...args);
	const without = (list: string, sep: string, drop: (part: string) => boolean) => list.split(sep).filter(part => !drop(part)).join(sep);
	return {
		...v,
		description: without(v.description, "; ", part => part.startsWith("no footwear")),
		tags: without(v.tags, ", ", part => part === "barefoot"),
		avoid: without(v.avoid, ", ", part => ["shoes", "high heels", "boots", "sandals"].includes(part)),
	};
};
const dressed = (C: FixtureCharacter) => put(put(C, "Cloth", "Shirt"), "ClothLower", "Skirt");
const level = (C: FixtureCharacter) => contentCheck(C as unknown as Character).level;

/** What's in the flyout. The rail's buttons are known by their labels, and what's in a menu by its words. */
const flyout = () => document.querySelector<HTMLElement>('[aria-label="Photos"]')!;
const tool = (label: string) => flyout().querySelector<HTMLButtonElement>(`.lscg-photo-tool[aria-label="${label}"]`)!;
const menuOf = () => flyout().querySelector<HTMLElement>(".lscg-photo-popover");
/** Opens one of the rail's menus if it isn't open already, and returns it. */
const openMenu = (label: string) => { if (tool(label).getAttribute("aria-expanded") !== "true") tool(label).click(); return menuOf()!; };
const inMenu = (text: string) => Array.from(menuOf()!.querySelectorAll<HTMLElement>("button, label")).find(b => b.textContent === text)!;
/** Sends what's ticked in "Make a rendering", checking the button says what it should. */
const sendTicked = (label: string) => {
	const send = openMenu("Make a rendering").querySelector<HTMLButtonElement>(".lscg-photo-send")!;
	expect(send.textContent).toBe(label);
	send.click();
};
const tickOf = (label: string) => Array.from(openMenu("Make a rendering").querySelectorAll<HTMLElement>(".lscg-photo-check"))
	.find(l => l.querySelector("b")?.textContent === label)!.querySelector("input")!;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let core: CoreModule;
let photos: PhotoArtModule;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

beforeAll(() => {
	// The game's function hands back the line it made, which the module adds galleries to.
	(globalThis as any).ChatRoomMessageDisplay = (_data: unknown, msg: string) => {
		const line = document.createElement("div");
		line.append(msg);
		return line;
	};
	// A gag, which the module keeps off links.
	(globalThis as any).SpeechTransformProcess = () => ({ text: "mmph", effects: ["gagGarble"] });
	[core, photos] = boot(new CoreModule(), new PhotoArtModule());
	URL.createObjectURL = vi.fn(() => "blob:photo");
	URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
	forgetPoses();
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

/** The prompt a job sends to a backend, with the settings and the backend config this test has set. */
const composedPrompt = (made: PhotoJob, backend: string) =>
	composePrompt(made, backend as PhotoBackend, { settings: photos.settings, config: backendConfig(backend as PhotoBackend) }).prompt;

const job = (extra: Partial<PhotoJob> = {}): PhotoJob =>
	({ memberNumber: 1, level: ContentLevel.Clothed, values: { description: "shirt", tags: "shirt", pose: "standing", background: "plain", attitude: "relaxed", pronouns: "she/her", body: "", avoid: "", mood: "", held: "", scene: "", selfie: "", posing: posingFor("body"), guards: guardsFor("body") }, photo: dataUrlToBlob(PNG), ...extra });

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

	it("always takes a selfie in the mirror in a bathroom, except of feet, thighs or a hand", () => {
		vi.stubGlobal("ChatRoomData", { Background: "Bathroom" });
		const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
		onTestFinished(() => { random.mockRestore(); vi.stubGlobal("ChatRoomData", { Background: "MainHall" }); frameSelfie(); });
		const me = Object.assign(makeCharacter(), { IsPlayer: () => true }) as unknown as Character;
		for (const zone of ["body", "face", "torso", "tummy", "butt"] as const) {
			frameSelfie(zone);
			expect(promptValues(me, false, zone).mirror, zone).toBe(true);
		}
		for (const zone of ["feet", "thighs", "hands"] as const) {
			frameSelfie(zone);
			expect(promptValues(me, false, zone).mirror, zone).toBeFalsy();
		}
		// Elsewhere it's still a coin toss.
		vi.stubGlobal("ChatRoomData", { Background: "DressingRoom1" });
		frameSelfie("body");
		expect(promptValues(me, false, "body").mirror).toBeFalsy();
	});

	it("frames a selfie from the knees up, and a photo of one part as that part", () => {
		const me = () => Object.assign(makeCharacter(), { IsPlayer: () => true }) as unknown as Character;
		const other = () => makeCharacter() as unknown as Character;
		// Of someone else, whole: nothing is added. Of yourself: never the whole body, which a phone's lens warps.
		expect(promptValues(other()).frame).toBe("");
		const selfieBody = promptValues(me());
		expect(selfieBody.frame).toContain("framed from about the knees up");
		expect(selfieBody.frame).toContain("Never show the whole body from head to feet");
		expect(selfieBody.tags).toContain("cowboy shot");
		expect(selfieBody.avoid).toContain("full body");
		// Each part, by someone else and by themselves.
		const zones: [PhotoZone, RegExp, string][] = [
			["eyes", /eyes alone, as a wide landscape/, "eye focus"],
			["mouth", /mouth alone, as a wide landscape/, "mouth focus"],
			["face", /Head and shoulders only/, "portrait"],
			["neck", /The neck and collarbone fill the frame|neck and collarbone fill/, "neck focus"],
			["torso", /Centred on the bust, from the collarbone to the ribs/, "breast focus"],
			["thighs", /thighs/, "thigh focus"],
			["feet", /feet/, "foot focus"],
			["toes", /pedicure advert, as a wide landscape/, "toe focus"],
			["hands", /One hand fills the frame|own hand/, "hand focus"],
		];
		for (const [zone, words, tag] of zones) {
			for (const C of [me(), other()]) {
				const v = promptValues(C, false, zone);
				expect(v.frame).toMatch(words);
				expect(v.frame).toContain("for the character's clothing, appearance and details only, never for pose");
				expect(v.tags).toContain(tag);
				expect(v.avoid).toContain("full body");
				// Where it's not a portrait or the whole of them, the face is left out.
				if (zone !== "face") expect(v.avoid).toContain("face");
			}
		}
		expect(promptValues(other(), false, "torso").frame).toContain("The head is out of frame");
		expect(promptValues(other(), false, "thighs").frame).toContain("The head, torso and feet are out of frame");
		// A picture of your own feet is first-person, looking down, and nobody looks into the lens or into a mirror.
		vi.stubGlobal("ChatRoomData", { Background: "DressingRoom1" });
		vi.spyOn(Math, "random").mockReturnValue(0.1);
		frameSelfie("feet");
		const feet = promptValues(me(), false, "feet");
		expect(feet.frame).toContain("first-person");
		expect(feet.selfie).toContain("at arm's length");
		expect(feet.selfie).not.toContain("looks into the lens");
		expect(feet.tags).toContain("pov");
		// A portrait does look at it, and a mirror is possible for it.
		frameSelfie("face");
		expect(promptValues(me(), false, "face").selfie).toContain("mirror selfie");
		vi.restoreAllMocks();
		vi.stubGlobal("ChatRoomData", { Background: "MainHall" });
		frameSelfie();
		expect(promptValues(me(), false, "face").selfie).toContain("looks into the lens");
		// Poses to suggest are for a shot of the whole of them.
		expect(promptValues(me(), false, "feet").attitude).not.toContain(";");
	});

	it("lists each foot pose once, by its own name, and turns the camera a little to one side", () => {
		const labels = FOOT_POSES.map(poseLabel);
		expect(new Set(labels).size).toBe(labels.length);
		expect(new Set(FOOT_POSES.map(p => p.words)).size).toBe(FOOT_POSES.length);
		expect(new Set(FOOT_POSES.map(p => p.tags)).size).toBe(FOOT_POSES.length);
		// 22 to 30 degrees, left or right, for their own feet or someone else's.
		for (const selfie of [true, false]) {
			const low = viewFor("feet", selfie, false, () => 0);
			const high = viewFor("feet", selfie, false, () => 0.99);
			expect(low).toMatch(/about 22 degrees/);
			expect(low).toContain("left");
			expect(high).toMatch(/about 30 degrees/);
			expect(high).toContain("right");
		}
		expect(viewFor("feet", true, true)).toBe("");
	});

	it("poses feet and a hand differently each time, and sits them down where the pose says so", () => {
		const me = () => Object.assign(makeCharacter(), { IsPlayer: () => true }) as unknown as Character;
		const seen = new Set<string>();
		// Their own feet, standing: only standing poses they can hold with a phone in one hand.
		const own = partPoolFor("feet", false, false, true, true);
		expect(own.every(p => p.posture === "standing")).toBe(true);
		expect(own.length).toBeGreaterThan(2);
		// Down low nothing stands, and a photo of someone else's feet draws from them all.
		expect(partPoolFor("feet", true, false, true, true).every(p => p.posture !== "standing")).toBe(true);
		expect(partPoolFor("feet")).toEqual(FOOT_POSES);
		for (let i = 0; i < own.length; i++) {
			vi.spyOn(Math, "random").mockReturnValue(i / own.length);
			const v = promptValues(me(), false, "feet");
			const pose = own[i];
			expect(v.frame).toContain(`Pose the feet and legs: ${pose.words}`);
			expect(v.frame).toContain("This pose replaces the reference's pose entirely");
			expect(v.tags).toContain(pose.tags);
			expect(v.pose).toBe(pose.posture);
			seen.add(pose.words);
			vi.restoreAllMocks();
		}
		expect(seen.size).toBe(own.length);
		// Plain poses only: nothing lifted toward the lens, and no leg crossed over a knee.
		expect(FOOT_POSES.some(p => /crossed at the ankles/.test(p.words)) && FOOT_POSES.some(p => p.sole)).toBe(true);
		expect(FOOT_POSES.some(p => /over the other knee|raised toward|lifted toward|kicked/.test(p.words))).toBe(false);
		for (let i = 0; i < THIGH_POSES.length; i++) {
			vi.spyOn(Math, "random").mockReturnValue(i / THIGH_POSES.length);
			const v = promptValues(me(), false, "thighs");
			expect(v.frame).toContain(`Pose the legs: ${THIGH_POSES[i].words}`);
			expect(v.pose).toBe(THIGH_POSES[i].posture);
			if (THIGH_POSES[i].posture !== "standing") expect(v.tags.split(", ")).not.toContain("standing");
			vi.restoreAllMocks();
		}
		// Every neck pose, for someone with hair long enough to sweep aside; without it, no pose sweeps it.
		const longHaired = () => put(me() as unknown as FixtureCharacter, "HairBack", "HairBack10") as unknown as Character;
		for (let i = 0; i < NECK_POSES.length; i++) {
			vi.spyOn(Math, "random").mockReturnValue(i / NECK_POSES.length);
			const v = promptValues(longHaired(), false, "neck");
			expect(v.frame).toContain(`Pose the head and neck: ${NECK_POSES[i].words}`);
			NECK_POSES[i].tags.split(", ").forEach(tag => expect(v.tags.split(", ")).toContain(tag));
			vi.restoreAllMocks();
		}
		expect(partPoolFor("neck", false, false, true, false, false).some(pose => /hair/.test(pose.words))).toBe(false);
		// The mouth's too.
		for (let i = 0; i < MOUTH_POSES.length; i++) {
			vi.spyOn(Math, "random").mockReturnValue(i / MOUTH_POSES.length);
			const v = promptValues(longHaired(), false, "mouth");
			expect(v.frame).toContain(`Pose the mouth: ${MOUTH_POSES[i].words}`);
			vi.restoreAllMocks();
		}
		for (let i = 0; i < HAND_POSES.length; i++) {
			vi.spyOn(Math, "random").mockReturnValue(i / HAND_POSES.length);
			const v = promptValues(me(), false, "hands");
			expect(v.frame).toContain(`Pose the hand: ${HAND_POSES[i].words}`);
			expect(v.pose).toBe("standing");
			vi.restoreAllMocks();
		}
		// A whole-body photo gets no part pose.
		expect(promptValues(me()).frame).not.toContain("Pose the");
		// In a close shot the game's pose is ignored, but for being down low: kneeling or on all fours, which players use for
		// sitting, means a pose that sits, lounges or lies, never one that stands.
		const posed = (...DrawPose: string[]) => Object.assign(makeCharacter(), { IsPlayer: () => true, DrawPose, ActivePose: [] }) as unknown as Character;
		for (const pose of ["Kneel", "KneelingSpread", "AllFours"]) {
			for (let i = 0; i < FOOT_POSES.length; i++) {
				vi.spyOn(Math, "random").mockReturnValue(i / FOOT_POSES.length);
				const v = promptValues(posed(pose), false, "feet");
				expect(v.frame).toContain("Pose the feet and legs");
				expect(v.pose).not.toBe("standing");
				expect(v.tags.split(", ")).not.toContain("standing");
				vi.restoreAllMocks();
			}
		}
		// Arms bound behind the back, or any other pose, aren't carried into it; not being down low means anything goes, standing too.
		const bound = promptValues(posed("BackBoxTie", "LegsClosed"), false, "feet");
		expect(bound.frame).toContain("Pose the feet and legs");
		expect(bound.pose).not.toContain("arms behind back");
		expect(bound.tags).not.toContain("arms behind back");
		const standing = new Set<string>();
		for (let i = 0; i < FOOT_POSES.length; i++) {
			vi.spyOn(Math, "random").mockReturnValue(i / FOOT_POSES.length);
			standing.add(promptValues(posed("BackBoxTie"), false, "feet").pose);
			vi.restoreAllMocks();
		}
		expect(standing.has("standing")).toBe(true);
		// With no pose of its own the shot takes only the switch: down low or not.
		expect(promptValues(posed("Kneel", "BackBoxTie"), false, "face").pose).toBe("kneeling");
		expect(promptValues(posed("BackBoxTie"), false, "face").pose).toBe("standing");
	});

	it("leaves 'crotchless' out of every prompt, and tells a tag model to keep the skirt over it", () => {
		const C = put(dressed(makeCharacter()), "SuitLower", "CrotchlessPantyhose", { Asset: undefined });
		const item = (C as unknown as Character).Appearance.at(-1)!;
		item.Asset.Description = "Crotchless Pantyhose";
		const job = photos.createJob(C as unknown as Character, PNG, PNG);
		const promptFor = (backend: string) => composedPrompt(job, backend);
		for (const backend of ["openai", "gemini", "openrouter", "manual", "custom", "novelai", "pixai", "comfyui"]) {
			expect(promptFor(backend)).toMatch(/pantyhose/i);
			expect(promptFor(backend)).not.toMatch(/crotchless/i);
		}
		// A tag model is also told what to keep out; a service that moderates isn't sent the word at all.
		const avoidFor = (backend: string) => composePrompt(job, backend as PhotoBackend, { settings: photos.settings, config: backendConfig(backend as PhotoBackend) }).avoid;
		expect(avoidFor("novelai")).toContain("cut-away skirt");
		expect(avoidFor("openai")).not.toMatch(/crotchless|upskirt/);
		// Wearing nothing open, nothing extra is kept out.
		expect(promptValues(dressed(makeCharacter()) as unknown as Character).covers).toBe("");
	});

	it("puts the framing in every prompt, and no full-length shot in a tag prompt for a selfie", () => {
		const me = Object.assign(makeCharacter(), { IsPlayer: () => true }) as unknown as Character;
		const job = photos.createJob(me, PNG, PNG, "feet");
		expect(job.values.frame).toContain("own feet");
		for (const backend of ["manual", "openai", "gemini"] as const) {
			const prompt = composedPrompt(job, backend);
			expect(prompt).toContain("Framing: a picture of the character's own feet");
		}
		expect(handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, job.values)).toContain("Framing: a picture of the character's own feet");
		const tagged = composedPrompt(job, "novelai");
		expect(tagged).not.toContain("full body");
		expect(tagged).toContain("foot focus");
		// A photo of someone else, whole, keeps it.
		const whole = photos.createJob(makeCharacter() as unknown as Character, PNG, PNG);
		expect(composedPrompt(whole, "novelai")).toContain("full body");
	});

	it("offers a portrait, chest, tummy, thigh, foot pic and hand pic photo, each on its own part, besides Take Photo on the arms", () => {
		const byZone = Object.fromEntries(ZONE_ACTIVITIES.map(z => [z.zone, z]));
		expect(Object.keys(byZone).sort()).toEqual(["butt", "eyes", "face", "feet", "hands", "mouth", "neck", "thighs", "toes", "torso", "tummy"]);
		expect(byZone.mouth.groups).toEqual(["ItemMouth"]);
		expect(byZone.mouth.label).toBe("Take Mouth Photo");
		expect(byZone.hands.groups).toContain("ItemHands");
		expect(byZone.hands.label).toBe("Take Hand Pic");
		expect(byZone.face.groups).toEqual(["ItemNose", "ItemHood"]);
		expect(byZone.eyes.groups).toEqual(["ItemHead"]);
		expect(byZone.neck.groups).toEqual(["ItemNeck"]);
		expect(byZone.neck.label).toBe("Take Neck Photo");
		expect(byZone.torso.groups).toEqual(["ItemBreast", "ItemTorso", "ItemTorso2", "ItemNipples", "ItemNipplesPiercings"]);
		expect(byZone.butt.groups).toEqual(["ItemButt"]);
		expect(byZone.butt.label).toBe("Take Booty Pic");
		expect(byZone.torso.label).toBe("Take Chest Photo");
		expect(byZone.torso.selfLabel).toBe("Take Chest Selfie");
		expect(byZone.tummy.groups).toEqual(["ItemPelvis"]);
		expect(byZone.tummy.label).toBe("Take Tummy Pic");
		expect(byZone.thighs.groups).toContain("ItemLegs");
		expect(byZone.thighs.label).toBe("Take Thigh Photo");
		expect(byZone.feet.groups).toEqual(expect.arrayContaining(["ItemFeet", "ItemBoots"]));
		expect(byZone.feet.label).toBe("Take Foot Pic");
		// Every emote is said one way, only the part differs.
		expect(byZone.tummy.action).toBe("SourceCharacter snaps a photo of TargetCharacter's tummy.");
		expect(byZone.tummy.selfAction).toBe("SourceCharacter snaps a photo of PronounPossessive own tummy.");
		for (const z of ZONE_ACTIVITIES) {
			expect(z.action).toMatch(/^SourceCharacter snaps a photo of TargetCharacter's \w+\.$/);
			expect(z.selfAction).toMatch(/^SourceCharacter snaps a photo of PronounPossessive own \w+\.$/);
		}
		expect(byZone.toes.groups).toEqual(["ItemBoots"]);
		expect(byZone.toes.label).toBe("Take Toe Pic");
		// No two share a place to click (but for the toes, which are on the feet), nor take Take Photo's (the arms), nor a name.
		const groups = ZONE_ACTIVITIES.filter(z => z.zone !== "toes").flatMap(z => z.groups);
		expect(new Set(groups).size).toBe(groups.length);
		expect(groups).not.toContain("ItemArms");
		expect(new Set(ZONE_ACTIVITIES.map(z => z.name)).size).toBe(ZONE_ACTIVITIES.length);
	});

	it("frames an eye photo on the eyes alone, wide, naming only what is on or around them", () => {
		const C = put(put(put(makeCharacter(), "Glasses", "Glasses1"), "HairAccessory2", "Ears1"), "ClothLower", "Skirt") as unknown as Character;
		const v = promptValues(C, false, "eyes");
		expect(v.description).toContain("Glasses1");
		expect(v.description).not.toMatch(/Ears1|Skirt/);
		put(put(C as unknown as FixtureCharacter, "EyeShadow", "Eyeshadow1"), "FaceMarkings", "Whiskers");
		for (const item of C.Appearance) if (/EyeShadow|FaceMarkings/.test(item.Asset.Group.Name)) item.Color = "#800080";
		const made = promptValues(C, false, "eyes");
		expect(made.frame).toMatch(/On and around the eyes the reference shows:[^.]*Eyeshadow \([^)]*#800080/);
		expect(made.frame).toMatch(/On and around the eyes the reference shows:.*Whiskers \([^)]*#800080/);
		expect(made.frame).toContain("Eyeshadow, eyeliner and any face paint");

		const crying = promptValues(put(makeCharacter(), "EyeShadow", "Running") as unknown as Character, false, "eyes");
		expect(crying.description).toContain("Running mascara");
		expect(crying.description).not.toMatch(/eyeshadow/i);
		expect(crying.tags).toContain("running mascara");
		expect(v.frame).toContain("Pose the eyes:");
		expect(v.attitude).not.toMatch(/smile/);
		expect(v.view).toBe("");
		expect(shapeFor("1024x1536", "eyes")).toBe("1536x1024");
		expect(shapeFor("9:16", "eyes")).toBe("16:9");
		expect(shapeFor("auto", "eyes")).toBe("auto");
		expect(shapeFor("1024x1536", "face")).toBe("1024x1536");

		const blind = promptValues(put(makeCharacter(), "ItemHead", "LeatherBlindfold") as unknown as Character, false, "eyes");
		expect(blind.frame).toContain("The eyes are covered");
		expect(blind.frame).not.toContain("Pose the eyes:");
		expect(blind.guards).not.toContain("two eyes");
	});

	it("frames a toe pic on the toes alone, wide, as bare as the feet are", () => {
		const bare = promptValues(put(makeCharacter(), "ItemFeet", "LeatherDeluxeAnkleCuffs") as unknown as Character, false, "toes");
		expect(bare.frame).toContain("Pose the toes:");
		expect(bare.frame).toContain("each with five toes");
		expect(bare.description).not.toContain("AnkleCuffs");
		expect(bare.tags.split(", ")).toContain("toe focus");
		expect(bare.view).toBe("");
		expect(shapeFor("1024x1536", "toes")).toBe("1536x1024");

		for (const [slot, name] of [["Socks", "Socks1"], ["Shoes", "Heels1"]]) {
			const covered = promptValues(put(makeCharacter(), slot, name) as unknown as Character, false, "toes");
			expect(covered.description).toContain(name);
			expect(covered.frame).not.toContain("five toes");
			expect(covered.tags.split(", ")).not.toContain("toe focus");
			expect(covered.avoid).toContain("toes through shoes");
			// A shoe may be open, which its name doesn't always say: only socks rule out bare toes.
			expect(covered.avoid.includes("bare toes")).toBe(slot === "Socks");
			expect(covered.part?.tags).not.toMatch(/curled|spread|wiggling/);
		}
	});

	it("takes the toes as bare in sandals and in toe restraints", () => {
		const wearing = (slot: string, name: string) => put(makeCharacter(), slot, name) as unknown as Character;
		for (const [slot, name] of [["Shoes", "Sandals"], ["Shoes", "PeeptoeHeels"], ["ItemBoots", "ToeTie"], ["ItemBoots", "Zipties"]]) {
			const v = promptValues(wearing(slot, name), false, "toes");
			expect(v.frame).toContain("five toes");
			expect(v.tags.split(", ")).toContain("toe focus");
			expect(v.avoid).not.toContain("bare toes");
		}
	});

	it("draws bare toes where what's in a sock slot is no sock, or leaves the toes out", () => {
		for (const [slot, name] of [["Socks", "ToeRing"], ["SocksLeft", "脚趾环"], ["SocksRight", "ToenailPolish"], ["Socks", "KneePads"], ["Socks", "FootstepSocks"], ["Socks", "StirrupThighHighSocks"]]) {
			const C = put(makeCharacter(), slot, name);
			// Open-toe socks go by the name players see.
			if (name === "FootstepSocks") C.Appearance.at(-1)!.Asset.Description = "Open Toe Socks";
			const v = promptValues(C as unknown as Character, false, "toes");
			expect(v.frame, name).toContain("The subject is the pedicure");
			expect(v.frame, name).not.toContain("inside their socks");
			expect(v.avoid, name).not.toContain("bare toes");
		}
		const socked = promptValues(put(makeCharacter(), "SocksLeft", "Stockings1") as unknown as Character, false, "toes");
		expect(socked.frame).toContain("inside their socks");
	});

	it("sends a tag model nothing of the rest of them for a toe pic", () => {
		const me = player() as unknown as Character;
		const sent = photos.PreviewPrompt("toes", "novelai").split("=== Avoid")[0];
		expect(me.IsPlayer()).toBe(true);
		expect(sent).toContain("1.3::toes, toe focus, foot focus, extreme close-up ::");
		expect(sent).not.toMatch(/outstretched arm|standing|setting is|detailed background/);
		expect(sent).toContain("mature female"); // and "adult" goes in front of it as it's sent
		expect(photos.PreviewPrompt("eyes", "novelai").split("=== Avoid")[0]).not.toContain("outstretched arm");
	});

	it("says how the nose looks in an eye or mouth photo, covered features or not", () => {
		const blind = put(makeCharacter(), "ItemHead", "LeatherBlindfold") as unknown as Character;
		for (const C of [makeCharacter() as unknown as Character, blind]) {
			for (const zone of ["eyes", "mouth"] as const) {
				const v = promptValues(C, false, zone);
				expect(v.frame).toContain("Where nothing covers it");
				expect(v.frame).toContain("never fades, blurs or melts away");
				expect(v.tags.split(", ")).toContain("nose");
				expect(v.avoid).toContain("faded nose");
			}
		}
	});

	it("says the expression they're wearing, as far as the shot shows it", () => {
		const pulling = (faces: Record<string, string>, C = makeCharacter()) => {
			for (const [slot, expression] of Object.entries(faces)) {
				put(C, slot, `${slot}1`);
				C.Appearance.find(item => item.Asset.Group.Name === slot)!.Property = { Expression: expression } as ItemProperties;
			}
			return C as unknown as Character;
		};
		const all = { Eyes: "Surprised", Eyes2: "Surprised", Eyebrows: "Raised", Mouth: "Grin", Blush: "High" };
		const body = promptValues(pulling(all));
		expect(body.attitude).toContain("facial expression: eyes wide in surprise; raised eyebrows; a wide grin; a deep blush");
		expect(body.mood).toContain("surprised, wide-eyed, raised eyebrows, grin, blush");

		const eyes = promptValues(pulling(all), false, "eyes");
		expect(eyes.frame).toContain("which the picture keeps: eyes wide in surprise; raised eyebrows; a deep blush.");
		expect(eyes.frame).toContain("Angle the shot:");
		expect(eyes.frame).not.toContain("Pose the eyes:");

		const mouth = promptValues(pulling(all), false, "mouth");
		expect(mouth.frame).toContain("which the picture keeps: a wide grin; a deep blush.");
		expect(mouth.frame).toContain("Angle the shot:");
		expect(promptValues(pulling(all), false, "feet").frame).not.toContain("grin");

		const shut = promptValues(pulling({ Eyes: "Closed", Eyes2: "Closed" }), false, "eyes");
		expect(shut.frame).toContain("The eyes are closed");
		expect(shut.fidelity).not.toContain("eye colour");
		expect(shut.guards).not.toContain("two eyes");
		expect(promptValues(pulling({ Eyes: "Closed", Eyes2: "Sad" }), false, "face").frame).toContain("winking, one eye closed, sad eyes");

		// A gag over the mouth leaves no expression there to say.
		const gagged = pulling({ Mouth: "Grin" }, put(makeCharacter(), "ItemMouth", "TapeGag"));
		gagged.Appearance.find(item => item.Asset.Name === "TapeGag")!.Asset.Hide = ["Mouth"];
		expect(promptValues(gagged, false, "face").frame).not.toContain("grin");

		// The sexual ones aren't put into words: the shot is posed as though none were set.
		const left = promptValues(pulling({ Eyes: "Horny", Eyes2: "Horny" }), false, "eyes");
		expect(left.frame).not.toMatch(/which the picture keeps|horny/i);
		expect(left.frame).toContain("Pose the eyes:");
	});

	it("has the expression they're wearing decide the face, and their reputation only the body", () => {
		const reputed = (Value: number, faces: Record<string, string>) => {
			const C = makeCharacter({ Reputation: [{ Type: "Dominant", Value }] } as never);
			for (const [slot, expression] of Object.entries(faces)) {
				put(C, slot, `${slot}1`);
				C.Appearance.find(item => item.Asset.Group.Name === slot)!.Property = { Expression: expression } as ItemProperties;
			}
			return C as unknown as Character;
		};
		const random = vi.spyOn(Math, "random").mockReturnValue(0);
		onTestFinished(() => random.mockRestore());
		expect(promptValues(reputed(80, {})).attitude).toContain("direct gaze, knowing smile");

		for (const rank of [-80, -30, 0, 30, 80]) {
			const v = promptValues(reputed(rank, { Eyes: "Sad", Eyes2: "Sad", Mouth: "Frown" }));
			const [manner] = v.attitude.split("; facial expression:");
			expect(manner, String(rank)).not.toMatch(/gaze|look|glanc|eyes|smil|smirk|natural expression/i);
			expect(v.mood, String(rank)).toContain("sad, frown");
			expect(v.mood, String(rank)).not.toMatch(/looking|smil|smirk/);
			expect(v.posing).not.toContain("face and gaze");
		}
		// The body still says which they are.
		expect(promptValues(reputed(80, { Mouth: "Frown" })).attitude).toContain("commanding, poised, direct gaze; pose: weight on one hip");

		// Beside someone taking the selfie, their own face stays too.
		const theirs = promptValues(reputed(80, { Mouth: "Frown" }));
		expect(awarenessOf("near", theirs)).toContain("Their face keeps the expression they are wearing: a frown.");
		const [, other] = duoCaptions(promptValues(reputed(0, {})), { values: theirs, distance: "near" });
		expect(other.prompt).toContain("frown");
		expect(other.prompt).not.toContain("smirk");
	});

	it("a corset covers the chest", () => {
		const C = put(put(makeCharacter(), "Corset", "Corset1"), "ClothLower", "Skirt");
		expect(contentCheck(C as unknown as Character).why ?? "").not.toContain("nothing is worn over the chest");
		expect(level(C)).toBe(ContentLevel.Clothed);
	});

	it("a restraint is restrained", () => {
		expect(level(put(dressed(makeCharacter()), "ItemArms", "HempRope"))).toBe(ContentLevel.Restrained);
	});

	it("an uncovered slot or an intimate item is exposed", () => {
		expect(level(makeCharacter())).toBe(ContentLevel.Exposed);
		expect(level(put(makeCharacter(), "Cloth", "Shirt"))).toBe(ContentLevel.Exposed);
		expect(level(put(dressed(makeCharacter()), "ItemVulva", "Egg"))).toBe(ContentLevel.Exposed);
	});

	it("says where a kiss mark is, from its layers: the right cheek's is inverted, and none showing is nothing", () => {
		const kiss = (record: Record<string, number>, group = "Mask") => promptValues(
			put(makeCharacter(), group, "Kissmark", { Property: { TypeRecord: record }, Color: ["#B42340"] }) as unknown as Character).description;
		expect(kiss({ c: 0, r: 1, f: 0, n: 0, l: 0 })).not.toMatch(/kiss/i); // what the lipstick starts from: nothing yet
		expect(kiss({ c: 1, r: 1, f: 0, n: 0, l: 0 })).toContain("lipstick kiss marks on the left cheek");
		expect(kiss({ c: 0, r: 0, f: 0, n: 0, l: 0 })).toContain("on the right cheek"); // r of 0 is the one that shows
		expect(kiss({ c: 1, r: 0, f: 1, n: 1, l: 1 })).toContain("on the forehead, the left cheek, the right cheek, the left side of the neck and the right side of the neck");
		expect(kiss({ c: 0, r: 1, f: 1, n: 1, l: 0 })).toContain("on the forehead and the right side of the neck");
		expect(kiss({}, "ItemMouth3")).toContain("printed over the mouth");
	});

	it("says where splatters are, from their spots rather than their slot, and nothing once they're cleaned off", () => {
		const splat = (TypeRecord: Record<string, number>, zone: PhotoZone = "body", group = "BodyMarkings") => promptValuesWithFeet(
			put(dressed(makeCharacter()), group, "Splatters", { Property: { TypeRecord } }) as unknown as Character, false, zone);
		expect(splat({ a: 0, g: 0 }).description).not.toMatch(/drips|splatter/i);
		const both = splat({ e: 1, h: 1 });
		expect(both.description).toContain("Drips (glossy drips on the face and the chest, white)");
		expect(both.tags).toContain("white drips");
		expect(both.description).not.toMatch(/splatter|markings/i);
		// A close shot says only the spots in it, whichever slot the item is in.
		expect(splat({ e: 1, h: 1 }, "face").description).toContain("glossy drips on the face, white");
		expect(splat({ e: 1, h: 1 }, "face").description).not.toContain("the chest");
		expect(splat({ h: 1 }, "face", "FaceMarkings").description).not.toMatch(/drips/i);
		expect(splat({ h: 1 }, "torso", "FaceMarkings").description).toContain("glossy drips on the chest");
		expect(splat({ e: 1 }, "feet").description).not.toMatch(/drips/i);
	});

	it("describes nails as a colour with an outline round each, not as two colours of nail", () => {
		vi.stubGlobal("TypedItemDataLookup", {});
		const nails = (Name: string, layers: string[], Color: string[], Property: Record<string, unknown> = {}) => {
			const C = dressed(makeCharacter());
			const layer = layers.map((layerName, i) => ({ Name: layerName, ColorIndex: i, Priority: 28, AllowTypes: layerName.startsWith("Fingernails") ? { f: 1 } : undefined }));
			wear(C, Object.assign(makeItem(makeAsset(makeGroup({ Name: "HandAccessoryLeft", Category: "Appearance", AllowNone: true, Description: "Hand Accessory (Left)" } as never), { Name, Description: Name, Layer: layer as never }), { Property }), { Color }));
			return promptValues(C as unknown as Character);
		};
		const red = nails("Fingernails", ["Color", "Outline"], ["#CC3333", "#222222"]);
		expect(red.description).toContain("red #cc3333 nails, each with only a thin black #222222 outline around its edge");
		expect(red.description).toContain("not black");
		expect(red.description).not.toMatch(/red and black/);
		expect(red.tags).toContain("red nails");
		expect(red.tags).not.toContain("black");
		expect(red.avoid).toContain("black nails");
		// Nails that are the outline's colour need no warning, and an outline that is the same colour says nothing.
		expect(nails("Fingernails", ["Color", "Outline"], ["#222222", "#222222"]).avoid).not.toContain("black nails");
		// On the rings, only the nails the item is set to show, and its other colours aren't theirs.
		const rings = ["ThumbSteel", "FingernailsColor", "FingernailsOutline"];
		const set = nails("Rings", rings, ["#A48537", "#CC3333", "#222222"], { TypeRecord: { f: 1, t: 0 } });
		expect(set.description).toContain("red #cc3333 nails");
		expect(set.tags).toContain("red nails");
		expect(nails("Rings", rings, ["#A48537", "#CC3333", "#222222"], { TypeRecord: { f: 0 } }).description).not.toMatch(/nails/);
	});

	it("lets a bib worn only for its lettering through, and bars one that is a bib or says something age-themed", () => {
		const LAYERS = ["Base", "Trim", "Pacis", "Strawberries", "PawPrints", "Cows", "Hearts"].map((Name, i) => ({ Name, AllowTypes: i > 1 ? { p: i - 1 } : undefined, HasImage: true, Priority: 34 }))
			.concat([{ Name: "Text", HasImage: false, AllowTypes: undefined, Priority: 34 }]);
		const bib = (Property: Record<string, unknown>) => {
			const C = dressed(makeCharacter());
			wear(C, makeItem(makeAsset(makeGroup({ Name: "ClothAccessory", Category: "Appearance", AllowNone: true } as never), { Name: "Bib", Description: "Bib", Layer: LAYERS as never }), { Property }));
			return C as unknown as Character;
		};
		vi.stubGlobal("TypedItemDataLookup", {}); // the bib is modular, which the game keeps elsewhere
		const hidden = [0, 0, 0, 0, 0, 0, 0, 1];
		// A plain bib, or one with its pattern showing, is the age-themed item.
		expect(contentCheck(bib({ TypeRecord: { p: 0, x: 1 }, Text: "Hello" })).barred).toBe("Bib");
		expect(contentCheck(bib({ TypeRecord: { p: 1, x: 1 }, Text: "Hello", Opacity: [0, 0, 1, 1, 1, 1, 1, 1] })).barred).toBe("Bib");
		// Everything but the lettering at no opacity: lettering on the chest.
		expect(contentCheck(bib({ TypeRecord: { p: 0, x: 1 }, Text: "Hello", Opacity: hidden })).barred).toBeUndefined();
		// A pattern that isn't chosen doesn't count, even if its layer's opacity was left up.
		expect(contentCheck(bib({ TypeRecord: { p: 0, x: 1 }, Text: "Hello", Opacity: [0, 0, 1, 1, 1, 1, 1, 1] })).barred).toBeUndefined();
		// But the words themselves can be the age-play.
		expect(contentCheck(bib({ TypeRecord: { p: 0, x: 1 }, Text: "good baby", Opacity: hidden })).barred).toBe("Bib");
		expect(contentCheck(bib({ TypeRecord: { p: 0, x: 1 }, Text2: "little girl", Opacity: hidden })).barred).toBe("Bib");
		// It's sent as lettering, never as "Bib" or with its words.
		const values = promptValues(bib({ TypeRecord: { p: 0, x: 1 }, Text: "Hello", Opacity: hidden }));
		expect(values.description).toContain("Printed logo on the chest");
		expect(values.description).not.toMatch(/bib|hello/i);
		expect(values.tags).not.toMatch(/bib/i);
		// With no lettering either, there is nothing to say.
		expect(promptValues(bib({ TypeRecord: { p: 0, x: 0 }, Opacity: hidden })).description).not.toMatch(/bib|printed/i);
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

	it("leaves out items moved, turned or resized far, or faded nearly away, where asked, but keeps small changes", () => {
		const layered = (group: string, Name: string, Property: Record<string, unknown>, layers: Record<string, unknown>[] = [{ Name: "Base" }]) => (C: FixtureCharacter) => {
			wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: true, Description: group } as never),
				{ Name, Description: Name, Layer: layers.map(layer => ({ Priority: 20, ...layer })) as never }), { Property }));
			return C;
		};
		const C = makeCharacter();
		layered("Hat", "Bandana", {})(C);
		layered("ClothAccessory", "Tiara", { TranslationY: 6, LayerScaleY: { Base: 0.7 } })(C); // fitted: still a tiara
		layered("HairAccessory3", "Flower", { TranslationX: 3, ScaleX: 1.06, Opacity: 0.69 })(C);
		layered("Glasses", "Glasses1", { TranslationY: -60 })(C); // moved off the face
		layered("Necklace", "Crown", { Rotation: 180 })(C); // turned upside down: something else now
		layered("Bracelet", "Bangle", { ScaleX: 1.5 })(C);
		layered("ItemEars", "EarMuffs", { LayerScaleX: { Base: 3 } })(C);
		layered("Cloth", "LongDress", { Opacity: [0.5] })(C);
		layered("Shoes", "BarefootSandals", { Opacity: 0.3 })(C);
		// Faded to its shine: what shows isn't the leotard.
		layered("Suit", "Leotard", { Opacity: [0.08, 0.75] }, [{ Name: "Latex" }, { Name: "Shine" }])(C);
		const all = promptValues(C as unknown as Character).description;
		expect(all).toMatch(/Glasses1/);
		const kept = promptValues(C as unknown as Character, { skipAdjusted: true });
		expect(kept.description).toMatch(/Bandana/);
		expect(kept.description).toMatch(/Tiara/);
		expect(kept.description).toMatch(/Flower/);
		expect(kept.description).toMatch(/LongDress \(see-through\)/);
		expect(`${kept.description} ${kept.tags}`).not.toMatch(/Glasses1|Crown|Bangle|EarMuffs|BarefootSandals|Leotard|sandals/i);
		// What's left out isn't worn as far as the prompt goes: with the sandals faded away, the feet are bare.
		expect(promptValuesWithFeet(C as unknown as Character, { skipAdjusted: true }).tags).toContain("barefoot");
	});

	it("reads which layers are drawn from the options as BC loads them, not only as an asset defines them", () => {
		// BC turns { e: [0, 3] } into ids per option: "e0" and "e3" each name combination 0, which needs only the "e" option.
		const loaded = (values: number[]) => ({ TypeToID: Object.fromEntries(values.map(v => [`e${v}`, new Set([0])])), IDToTypeKey: { 0: ["e"] }, AllTypes: { e: new Set(values) } });
		const C = makeCharacter();
		wear(C, makeItem(makeAsset(makeGroup({ Name: "Jewelry", Category: "Appearance", AllowNone: true, Description: "Jewelry" } as never), {
			Name: "PiercingSet", Description: "Piercing Set",
			Layer: [{ Name: "EarHoop", Priority: 33, ColorIndex: 0, AllowTypes: loaded([3]) }, { Name: "Stud", Priority: 33, ColorIndex: 1, AllowTypes: loaded([1]) }] as never,
		}), { Property: { TypeRecord: { e: 3 } } }));
		(C.Appearance.at(-1) as { Color?: string[] }).Color = ["#FFD700", "#FF0000"];
		const v = promptValues(C as unknown as Character);
		expect(v.description).toMatch(/Piercing Set \(yellow|Piercing Set \(gold/);
		expect(v.description).not.toMatch(/red/);
	});

	it("doesn't count a garment as covering where only its decoration is solid", () => {
		const C = makeCharacter();
		wear(C, makeItem(makeAsset(makeGroup({ Name: "Necklace", Category: "Appearance", AllowNone: true, Description: "Necklace" } as never),
			{ Name: "RosePendant", Description: "Rose Pendant", Layer: [{ Name: "Metal", Priority: 10 }] as never })));
		wear(C, makeItem(makeAsset(makeGroup({ Name: "ClothOuter", Category: "Appearance", AllowNone: true, Description: "Outerwear" } as never),
			{ Name: "WhiteDress", Description: "White Dress", Layer: [{ Name: "Main", Priority: 26 }, { Name: "Pattern", Priority: 26 }] as never }), { Property: { Opacity: [0, 1] } }));
		expect(promptValues(C as unknown as Character).description).not.toMatch(/Rose Pendant \(under/);
		// With the dress itself solid, it is over the pendant.
		(C.Appearance.at(-1)!.Property as Record<string, unknown>).Opacity = [1, 1];
		expect(promptValues(C as unknown as Character).description).toMatch(/Rose Pendant \(under the White Dress/);
		// A tiara is on the head, which the dress doesn't reach.
		put(C, "ClothAccessory", "Gemmed Tiara");
		expect(promptValues(C as unknown as Character).description).not.toMatch(/Gemmed Tiara \(under/);
	});

	it("notes what's under a garment as only as much as the reference shows, and doesn't tag or insist on what it hides", () => {
		const layered = (C: FixtureCharacter, group: string, Name: string, Priority: number) => {
			wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: true, Description: group } as never),
				{ Name, Description: Name, Layer: [{ Name: "Base", Priority }] as never }), {}));
			return C;
		};
		const C = layered(layered(layered(makeCharacter(), "ClothLower", "Skirt", 30), "Garters", "Garter", 20), "Cloth", "Shirt", 32);
		const body = promptValues(C as unknown as Character);
		expect(body.description).toMatch(/Garter \(under the Skirt: only as much as the reference shows/);
		expect(body.description).not.toMatch(/Shirt \(under/); // nothing is over it
		expect(body.tags).not.toMatch(/garter/i);
		expect(body.tags).toMatch(/skirt/i);
		// A close shot of the thighs names it, as covered, but doesn't ask for it kept.
		const thighs = promptValues(C as unknown as Character, false, "thighs");
		expect(thighs.frame).not.toMatch(/the reference shows: [^.]*Garter/);
		// Drawn over the skirt instead, it's in plain view.
		const over = layered(layered(makeCharacter(), "ClothLower", "Skirt", 20), "Garters", "Garter", 30);
		expect(promptValues(over as unknown as Character).description).not.toMatch(/Garter \(under/);
		expect(promptValues(over as unknown as Character).tags).toMatch(/garter/i);
	});

	it("counts what's painted on the face under a full mask as under it, unless the mask is faded", () => {
		const layered = (C: FixtureCharacter, group: string, Name: string, Priority: number, Property: Record<string, unknown> = {}, layer: Record<string, unknown> = {}) => {
			wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: true, Description: group } as never),
				{ Name, Description: Name, Layer: [{ Name: "Base", Priority, ...layer }] as never }), { Property }));
			return C;
		};
		const masked = (Property: Record<string, unknown> = {}) =>
			layered(layered(makeCharacter(), "FaceMarkings", "Face Paint", 10), "Mask", "Rubber Mask", 40, Property);
		const v = promptValues(masked() as unknown as Character);
		expect(v.description).toMatch(/Face Paint \(under the Rubber Mask: only as much as the reference shows/);
		expect(v.tags).not.toMatch(/face paint/i);
		// An eye mask or half mask leaves the rest of the face showing.
		const eyeMask = layered(layered(makeCharacter(), "FaceMarkings", "Face Paint", 10), "Mask", "Eye Mask", 40);
		expect(promptValues(eyeMask as unknown as Character).tags).toMatch(/face paint/i);
		// Faded, even below the asset's own minimum as LSCG allows, the mask is see-through: it hides nothing, and is left out itself.
		const faint = layered(layered(makeCharacter(), "FaceMarkings", "Face Paint", 10), "Mask", "Rubber Mask", 40, { Opacity: [0.2] }, { MinOpacity: 1 });
		const seen = promptValues(faint as unknown as Character, { skipAdjusted: true });
		expect(seen.description).not.toMatch(/Rubber Mask/);
		expect(seen.tags).toMatch(/face paint/i);
		expect(promptValues(faint as unknown as Character).description).not.toMatch(/Face Paint \(under/);
	});

	it("leaves out what's on the skin but put below it in the layer order, as the game draws it hidden, but not what's beside the body", () => {
		const wearing = (C: FixtureCharacter, group: string, Name: string, layers: { Name?: string; Priority: number }[], Property: Record<string, unknown> = {}) => {
			wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: group !== "BodyUpper", Description: group } as never),
				{ Name, Description: Name, Layer: layers as never }), { Property }));
			return C;
		};
		// As one player had them: the face paint put at 6 under skin drawn at 7, and a rubber mask's face put down at 0 to 3 with
		// only its wig above the skin.
		const C = wearing(makeCharacter(), "BodyUpper", "Normal", [{ Priority: 7 }]);
		wearing(C, "FaceMarkings", "Face Paint", [{ Priority: 7 }], { OverridePriority: 6 });
		wearing(C, "Mask", "Rubber Mask", [{ Name: "Main", Priority: 25 }, { Name: "Lips", Priority: 26 }, { Name: "Wig", Priority: 52 }],
			{ OverridePriority: { Main: 3, Lips: 0, Wig: 10 } });
		wearing(C, "EyeShadow", "Eyeshadow", [{ Priority: 9 }]);
		wearing(C, "Wings", "Bat Wings", [{ Priority: 2 }]); // behind the body on purpose: it shows around it
		const v = promptValues(C as unknown as Character);
		expect(`${v.description} ${v.tags}`).not.toMatch(/face paint|rubber mask/i);
		expect(v.description).toMatch(/Eyeshadow/);
		expect(v.description).toMatch(/Bat Wings/);
		// One layer of the mask's face left above the skin, and it shows.
		const shown = wearing(wearing(makeCharacter(), "BodyUpper", "Normal", [{ Priority: 7 }]), "Mask", "Rubber Mask",
			[{ Name: "Main", Priority: 25 }, { Name: "Cheeks", Priority: 25 }], { OverridePriority: { Main: 3 } });
		expect(promptValues(shown as unknown as Character).description).toMatch(/Rubber Mask/);
	});

	it("names a mask whose face is under the skin as the wig it shows, and doesn't count makeup as under it", () => {
		const wearing = (C: FixtureCharacter, group: string, Name: string, layers: { Name?: string; Priority: number }[], Property: Record<string, unknown> = {}) => {
			wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: group !== "BodyUpper", Description: group } as never),
				{ Name, Description: Name, Layer: layers.map((layer, i) => ({ ColorIndex: i, ...layer })) as never }), { Property }));
			return C;
		};
		// As one player has it: the mask's face put at 0, its painted cheeks left at 25 and its wig at 32, over skin at 6.
		const C = wearing(makeCharacter(), "BodyUpper", "Small", [{ Priority: 6 }]);
		wearing(C, "Mouth", "Full", [{ Name: "Lips", Priority: 10 }]);
		(C.Appearance.at(-1) as { Color?: string[] }).Color = ["#742d2d"];
		wearing(C, "Mask", "RubberMask", [{ Name: "Main", Priority: 25 }, { Name: "Cheeks", Priority: 25 }, { Name: "Wig", Priority: 52 }],
			{ OverridePriority: { Main: 0, Wig: 32 } });
		(C.Appearance.at(-1) as { Color?: string[] }).Color = ["#A49488", "#E9A7A7", "#F0E68C"];
		const v = promptValues(C as unknown as Character);
		expect(v.description).toMatch(/Wig \(blonde/);
		expect(`${v.description} ${v.tags}`).not.toMatch(/rubber ?mask|under the/i);
		// With its face over the skin, it is a mask, and the lips are under it.
		(C.Appearance.at(-1)!.Property as { OverridePriority: Record<string, number> }).OverridePriority.Main = 25;
		expect(promptValues(C as unknown as Character).description).toMatch(/Lips \(red #742d2d, under the RubberMask/);
	});

	it("settles which of two layers at the same priority is on top by the order BC drew them in", () => {
		const layer = (group: string, Name: string, Priority: number) => {
			const asset = makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: group !== "BodyUpper", Description: group } as never),
				{ Name, Description: Name, Layer: [{ Name: null, Priority }] as never });
			((asset as { Layer: { Asset?: unknown }[] }).Layer[0]).Asset = asset;
			return asset;
		};
		const body = layer("BodyUpper", "Small", 6);
		const paint = layer("FaceMarkings", "FacePaint", 6);
		const C = makeCharacter();
		wear(C, makeItem(body));
		wear(C, makeItem(paint));
		const drawn = (...assets: typeof body[]) => { (C as { AppearanceLayers?: unknown[] }).AppearanceLayers = assets.map(a => (a as { Layer: unknown[] }).Layer[0]); };
		drawn(paint, body); // the body drawn over the paint
		expect(promptValues(C as unknown as Character).description).not.toMatch(/FacePaint/);
		drawn(body, paint);
		expect(promptValues(C as unknown as Character).description).toMatch(/FacePaint/);
	});

	it("never lists parts of the body, even ones a mod lets be taken off, and keeps a bunny costume's name sensible", () => {
		const C = makeCharacter();
		put(C, "ArmsLeft", "Default");
		put(C, "HandsRight", "Default");
		put(C, "Bra", "Latex Bunny Girl Bodysuit");
		const v = promptValues(C as unknown as Character);
		expect(v.description).not.toMatch(/Default/);
		expect(v.description).toMatch(/Latex Bunny Bodysuit/);
		expect(v.description).not.toMatch(/woman/i);
	});

	it("says they're in the water when they stand on a map's water tile, how deep, and what of it each shot shows", () => {
		vi.stubGlobal("ChatRoomData", { Background: "CastleHall" });
		let active = true;
		const tiles: Record<string, { Type: string; Style: string }> = {
			"3,4": { Type: "Water", Style: "Pool" }, "5,5": { Type: "Floor", Style: "Stone" }, "6,6": { Type: "Water", Style: "Shallow" },
			"7,7": { Type: "Water", Style: "Lava" }, "8,8": { Type: "Water", Style: "Swamp" },
		};
		vi.stubGlobal("ChatRoomMapViewIsActive", () => active);
		vi.stubGlobal("ChatRoomMapViewGetTileAtPos", (x: number, y: number) => tiles[`${x},${y}`] ?? null);
		onTestFinished(() => { vi.stubGlobal("ChatRoomMapViewIsActive", undefined); vi.stubGlobal("ChatRoomMapViewGetTileAtPos", undefined); });
		const at = (X: number, Y: number, ActivePose: string[] = []) => Object.assign(makeCharacter(), { MapData: { Pos: { X, Y } }, ActivePose }) as unknown as Character;
		// The whole of them: how deep, standing or kneeling.
		const wet = promptValues(at(3, 4));
		expect(wet.background).toBe("castle hall, with the character waist-deep in the pool, its surface at the waist");
		expect(wet.scene).toContain("waist-deep in the pool");
		expect(wet.tags).toContain("partially submerged, waist-deep water");
		expect(promptValues(at(3, 4, ["Kneel"])).background).toContain("chest-deep in the pool, its surface at the chest");
		expect(promptValues(at(6, 6)).background).toContain("ankle-deep in the shallow water");
		// Close shots: the feet under it, the waist crossed by it, the face above it and wet.
		const feet = promptValues(at(3, 4), false, "feet");
		expect(feet.background).toContain("waist-deep in the pool");
		expect(feet.frame).toContain("All of this picture is under the pool's surface: drawn through the water");
		expect(feet.tags).toContain("underwater");
		const tummy = promptValues(at(3, 4), false, "tummy");
		expect(tummy.frame).toContain("The pool's surface crosses the picture at the waist");
		const face = promptValues(at(3, 4), false, "face");
		expect(face.frame).toContain("They are waist-deep in the pool, below the picture: skin, hair and clothes are wet");
		expect(face.tags).toContain("wet, water droplets");
		// Every close shot says of the water, even one wholly above the shallows.
		for (const zone of ["eyes", "mouth", "face", "neck", "torso", "tummy", "butt", "thighs", "feet", "hands"] as const) {
			for (const [x, y, name] of [[3, 4, "pool"], [6, 6, "shallow water"]] as const) {
				const close = promptValues(at(x, y), false, zone);
				expect(close.frame, `${zone} in the ${name}`).toContain(name);
				expect(close.tags, `${zone} in the ${name}`).toContain("water");
			}
		}
		expect(promptValues(at(6, 6), false, "face").frame).toContain("any ground or surroundings in view are water");
		// The feet are crossed by it. Murky water hides what's under it.
		expect(promptValues(at(6, 6), false, "feet").frame).toContain("surface crosses the picture at the ankles");
		expect(promptValues(at(8, 8), false, "feet").frame).toContain("the murky water hiding much of it");
		// Lava is a water tile nobody stands in; off the map or on the floor, there's no water.
		expect(promptValues(at(7, 7)).background).toBe("castle hall");
		expect(promptValues(at(5, 5)).background).toBe("castle hall");
		active = false;
		expect(promptValues(at(3, 4)).background).toBe("castle hall");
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
		expect(values("TheyThem", true).body).toContain("androgynous");
		expect(values("TheyThem", true).body).not.toMatch(/\b(man|male)\b/);
		expect(values("TheyThem", false).body).toBe("");
		expect(values("SheHer", true).body).not.toContain("man.");
		expect(values("SheHer", false).body).toBe("");
		const prompt = handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, values("HeHim", true));
		expect(prompt.indexOf("adult man")).toBeLessThan(prompt.indexOf("Keep the recognisable setting"));
	});

	describe("my character", () => {
		const as = (self: unknown, extra: Record<string, unknown> = {}) => {
			const C = Object.assign(makeCharacter(), { LSCG: { PhotoArtModule: { self } } }, extra);
			wear(C, makeItem(makeAsset(makeGroup({ Name: "BodyUpper", Category: "Appearance", AllowNone: false } as never), { Name: "Large" })));
			put(C, "Cloth", "Long Dress");
			put(C, "ItemArms", "Hemp Rope");
			return C as unknown as Character;
		};

		it("reads what they say of themselves, and nothing it doesn't know or that isn't text", () => {
			expect(selfOf(as(undefined)).bust).toBe("");
			const odd = selfOf(as({ hideItems: "yes", description: 7, bust: "Huge", look: 5, craft: "sometimes", avoid: ["x"] }));
			expect(odd).toEqual({ hideItems: false, description: "", demeanour: "", bust: "", look: "", avoid: [], craft: "" });
		});

		it("cleans their own words: one line, no template marks or names, and nothing at all where it's age-themed", () => {
			vi.stubGlobal("ChatRoomCharacter", [{ Name: "Poinsettia" }]);
			onTestFinished(() => vi.stubGlobal("ChatRoomCharacter", []));
			expect(cleanOwnText("fox ears,\n{{style}} owned by Poinsettia #123456\n=== Avoid ===", 500)).toBe("fox ears, style owned by # Avoid");
			expect(cleanOwnText("looks like a little girl", 500)).toBe("");
			expect(cleanOwnText("wears a pacifier", 500)).toBe("");
			expect(cleanOwnText("a".repeat(600), 500)).toHaveLength(500);
		});

		it("finds an age-themed word however it's spelled to hide it, and leaves other alphabets alone", () => {
			for (const hidden of ["a lo\u200Bli", "a l\u00F6li", "a \uFF4Co\uFF4Ci", "a l\u043Eli", "a ch\u0456ld", "a sh\u200D\u2060ota", "wears a pac\u200Bifier", "a b\u0430by"])
				expect(cleanOwnText(hidden, 500), JSON.stringify(hidden)).toBe("");
			expect(youthWord("lo\u200Bli")).toBe("loli");
			expect(cleanOwnText("fox ears, \u043F\u0440\u0438\u0432\u0435\u0442", 500)).toBe("fox ears, \u043F\u0440\u0438\u0432\u0435\u0442");
			expect(cleanOwnText("fox\u200B ears", 500)).toBe("fox ears");
		});

		it("keeps the items list out, restraints included, where they ask", () => {
			const v = promptValues(as({ hideItems: true, description: "fox ears and a bushy tail" }));
			expect(v.description).toBe("in their own words: fox ears and a bushy tail");
			expect(`${v.tags} ${v.scene}`).not.toMatch(/dress|rope|large breasts/i);
			expect(v.description).not.toMatch(/bust/);
			const shown = promptValues(as({}));
			expect(shown.description).toMatch(/Long Dress/);
		});

		it("takes their demeanour, bust size, look and what never to draw over the game's", () => {
			const v = promptValues(as({ demeanour: "bratty, smirking", bust: "Small", look: "male", avoid: "tattoos, high heels" }));
			expect(v.attitude).toBe("bratty, smirking"); // and no stance picked for another temperament
			expect(v.mood).toBe("bratty, smirking");
			expect(v.tags).toContain("small breasts");
			expect(v.tags).toContain("mature male");
			expect(promptValuesWithFeet(as({ avoid: "tattoos, high heels" })).avoid).toMatch(/tattoos, high heels/);
			expect(v.body).toContain("Never draw any of these on this character: tattoos, high heels.");
			expect(promptValues(as({ bust: "unsaid" })).tags).not.toMatch(/breasts/);
			expect(promptValues(as({ bust: "flat" })).body).toMatch(/flat chest with no breasts/);
			expect(promptValues(as({ look: "neutral" }, { GetPronouns: () => "SheHer" })).tags).not.toContain("mature female");
		});

		it("draws the look they pick, and only says man or woman where their pronouns do", () => {
			const drawn = (look: string, pronouns: string) => promptValues(as({ look }, { GetPronouns: () => pronouns }));
			expect(drawn("male", "HeHim").body).toContain("adult man");
			for (const p of ["SheHer", "TheyThem"]) {
				expect(drawn("male", p).body).toContain("masculine appearance");
				expect(`${drawn("male", p).body} ${drawn("male", p).scene}`).not.toMatch(/\b(man|woman)\b/);
				expect(drawn("male", p).tags).toContain("male focus");
			}
			expect(drawn("female", "SheHer").body).toContain("adult woman");
			expect(drawn("female", "HeHim").body).toContain("feminine appearance");
			expect(drawn("female", "HeHim").scene).not.toMatch(/\b(man|woman)\b/);
			expect(drawn("female", "HeHim").tags).toContain("mature female");
			expect(drawn("neutral", "HeHim").body).toContain("androgynous");
			expect(drawn("neutral", "HeHim").tags).toContain("androgynous");
		});

		it("lets them keep their crafted item text in or out, whatever the photographer chose", () => {
			const crafted = (self: unknown) => {
				const C = as(self);
				put(C as unknown as FixtureCharacter, "Hat", "Bandana", { Craft: { Name: "Lucky Bandana" } });
				return C;
			};
			expect(promptValues(crafted({}), true).description).toContain("Lucky Bandana");
			expect(promptValues(crafted({ craft: "never" }), true).description).not.toContain("Lucky Bandana");
			expect(promptValues(crafted({ craft: "always" }), false).description).toContain("Lucky Bandana");
		});
	});

	it("sends the bust size from the upper body, but not for a man or a flat chest", () => {
		const bust = (Name: string, extra: Record<string, unknown> = {}) => {
			const C = Object.assign(makeCharacter(), extra);
			wear(C, makeItem(makeAsset(makeGroup({ Name: "BodyUpper", Category: "Appearance", AllowNone: false } as never), { Name })));
			return promptValues(C as unknown as Character);
		};
		expect([bust("Small"), bust("Normal"), bust("Large"), bust("XLarge")].map(v => v.tags.split(", ").find(t => t.endsWith(" breasts"))))
			.toEqual(["small breasts", "medium breasts", "large breasts", "huge breasts"]);
		expect(bust("XLarge").description).toContain("very large bust");
		expect(bust("Large", { GetPronouns: () => "HeHim" }).tags).not.toContain("breasts");
		expect(bust("Large", { GetPronouns: () => "HeHim" }).description).not.toContain("bust");
		expect(bust("FlatSmall", { IsFlatChested: () => true }).description).not.toContain("bust");
		expect(bust("Unknown").description).not.toContain("bust");
	});

	it("holds a small or medium bust to its size, and keeps the larger sizes out of the negative prompt", () => {
		const bust = (Name: string) => {
			const C = makeCharacter();
			wear(C, makeItem(makeAsset(makeGroup({ Name: "BodyUpper", Category: "Appearance", AllowNone: false } as never), { Name })));
			return promptValues(C as unknown as Character);
		};
		expect(bust("Normal").body).toContain("Bust size: medium, about a B to C cup, modest and in proportion to the frame. This overrides the reference");
		expect(bust("Normal").avoid).toContain("large breasts, huge breasts, gigantic breasts");
		expect(bust("Normal").avoid).not.toContain("medium breasts");
		expect(bust("Small").body).toContain("Bust size: small, about an A to B cup");
		expect(bust("Small").avoid).toContain("medium breasts");
		// A large bust is asked for, not held back.
		expect(bust("Large").body).not.toContain("Bust size");
		expect(bust("Large").avoid).not.toContain("breasts");
		expect(bust("XLarge").avoid).not.toContain("breasts");
	});

	it("names the skin tone, which is on the body", () => {
		const skin = (Color: string) => {
			const C = makeCharacter();
			wear(C, Object.assign(makeItem(makeAsset(makeGroup({ Name: "BodyUpper", Category: "Appearance", AllowNone: false } as never), { Name: "Medium" })), { Color }));
			return promptValues(C as unknown as Character).tags;
		};
		expect(["White", "Asian", "Black", "#c68642", "#f1d3c2"].map(skin)).toEqual(["fair skin", "light tan skin", "dark skin", "tan skin", "fair skin"].map(tone => `mature female, standing, natural pose, ${tone}`));
	});

	it("names the lip colour from the mouth, and takes the skin from the other body parts if there's no upper body", () => {
		const body = (slot: string, Color: string | string[], name = "Medium") => Object.assign(
			makeItem(makeAsset(makeGroup({ Name: slot, Category: "Appearance", AllowNone: false } as never), { Name: name })), { Color });
		const C = makeCharacter();
		wear(C, body("Mouth", ["#c0392b", "#d4af37"], "Regular"));
		wear(C, body("BodyLower", "Black", "Medium"));
		const values = promptValues(C as unknown as Character);
		expect(values.description).toBe("dark skin; Lips (red #c0392b)");
		expect(values.tags).toContain("dark skin, red lips");
		// Lips left at the default colour have nothing to say.
		const plain = makeCharacter();
		wear(plain, body("Mouth", "Default", "Regular"));
		expect(promptValues(plain as unknown as Character).description).toBe("");
		expect(promptValues(plain as unknown as Character).tags).not.toContain("lips");
		// A fantasy skin colour is named; a natural one is a tone.
		const skin = (Color: string) => {
			const D = makeCharacter();
			wear(D, body("BodyUpper", Color));
			return promptValues(D as unknown as Character).tags;
		};
		expect(skin("#3cb371")).toContain("green skin");
		expect(skin("#c68642")).toContain("tan skin");
	});

	describe("eyes", () => {
		const layers = [
			{ Name: "1", ColorIndex: 0, AllowColorize: true, Color: ["Default"] },
			{ Name: "2", ColorIndex: 1, AllowColorize: true, Color: ["#6B82A2"] },
			{ Name: "2i", AllowColorize: false },
			{ Name: "3", ColorIndex: 2, AllowColorize: true, Color: ["Default"] },
			{ Name: "4", ColorIndex: 3, AllowColorize: true, Color: ["Default"] },
		];
		const eye = (slot: string, Color: string | string[], asset = "Eyes14", Layer: unknown[] = layers) => Object.assign(makeItem(makeAsset(
			makeGroup({ Name: slot, Category: "Appearance", AllowNone: false, Description: "Eyes" } as never), { Name: asset, Layer: Layer as never })), { Color });
		const values = (...items: ReturnType<typeof eye>[]) => {
			const C = makeCharacter();
			items.forEach(item => wear(C, item));
			return promptValues(C as unknown as Character);
		};

		it("reads the sclera, iris and pupil from their own layers, and the code of each", () => {
			const v = values(eye("Eyes", ["#ff0000", "#00aa00", "#0000ff", "Default"]), eye("Eyes2", ["#ff0000", "#00aa00", "#0000ff", "Default"]));
			expect(v.description).toBe("Eyes (green iris #00aa00, blue pupil #0000ff, red sclera #ff0000)");
			expect(v.tags).toBe("mature female, standing, natural pose, green eyes, blue pupils, red sclera");
		});

		it("says nothing of what is natural, and takes a layer's own colour when it's left at default", () => {
			expect(values(eye("Eyes", ["Default", "Default", "Default", "Default"])).description).toBe("Eyes (blue iris #6b82a2)");
			expect(values(eye("Eyes", ["#ffffff", "#00aa00", "#000000", "Default"])).description).toBe("Eyes (green iris #00aa00)");
			// One colour for the whole item is the iris's.
			expect(values(eye("Eyes", "#00aa00")).description).toBe("Eyes (green iris #00aa00)");
		});

		it("an older eye has the one colour, for the iris", () => {
			const v = values(eye("Eyes", ["#2a5bd7"], "Eyes3", [{ AllowColorize: true }]));
			expect(v.description).toBe("Eyes (blue iris #2a5bd7)");
			expect(v.tags).toContain("blue eyes");
		});

		it("finds the sclera by its layer's name, as Echo's eyes name them", () => {
			const named = [{ Name: "Eyeball", ColorIndex: 0, AllowColorize: true }, { Name: "Iris", ColorIndex: 1, AllowColorize: true }, { Name: "Pupil", ColorIndex: 2, AllowColorize: true }];
			const v = values(eye("Eyes", ["#222222", "#8800cc", "#ffd700"], "ContactLens", named));
			expect(v.description).toBe("Eyes (purple iris #8800cc, yellow pupil #ffd700, black sclera #222222)");
		});

		it("an '(over)' group replaces the base eye it stands for", () => {
			const over = (slot: string, description: string, Color: string[], Layer: unknown[]) => Object.assign(makeItem(makeAsset(
				makeGroup({ Name: slot, Category: "Appearance", AllowNone: true, Description: description } as never), { Name: "Over1", Layer: Layer as never })), { Color });
			const eyeball = [{ Name: "Eyeball", ColorIndex: 0, AllowColorize: true }, { Name: "Iris", ColorIndex: 1, AllowColorize: true }];
			const base = eye("Eyes", ["Default", "#00aa00", "Default", "Default"]);
			base.Asset.Group.Description = "Left eye";
			const right = eye("Eyes2", ["Default", "#00aa00", "Default", "Default"]);
			right.Asset.Group.Description = "Right eye";
			// Alike on both sides, then the left one has a lens drawn over it.
			expect(values(base, right).description).toBe("Eyes (green iris #00aa00)");
			const v = values(base, right, over("Echo_EyesOver", "Left Eye (over)", ["#111111", "#ff0000"], eyeball));
			expect(v.description).toBe("Left eye (red iris #ff0000, black sclera #111111); Right eye (green iris #00aa00)");
			expect(v.tags).toContain("heterochromia, red left eye, green right eye");
			expect(v.description).not.toMatch(/over\)/i);
		});

		it("describes two different eyes one at a time", () => {
			const v = values(eye("Eyes", ["Default", "#00aa00", "Default", "Default"]), eye("Eyes2", ["Default", "#ff0000", "Default", "Default"]));
			expect(v.description).toBe("Left eye (green iris #00aa00); Right eye (red iris #ff0000)");
			expect(v.tags).toContain("heterochromia, green left eye, red right eye");
		});
	});

	describe("feet", () => {
		const group = (Name: string, Description: string) => makeGroup({ Name, Category: "Appearance", AllowNone: true, Description } as never);
		const feet = (...items: [string, string, string, string?][]) => {
			const C = makeCharacter();
			for (const [slot, desc, asset, name] of items)
				wear(C, makeItem(makeAsset(group(slot, desc), { Name: asset, Description: name ?? asset })));
			return promptValuesWithFeet(C as unknown as Character);
		};

		it("calls what is worn in the shoe slot that isn't a shoe 'Feet', and says there are no shoes", () => {
			const v = feet(["Shoes", "Shoes", "ToeRing", "Toe Rings"], ["Shoes_Luzi", "\u{1F354}Shoes 2", "ToeNails", "Toe Nails"]);
			expect(v.description).toContain("Feet: Toe Rings");
			expect(v.description).toContain("Feet: Toe Nails");
			expect(v.description).not.toMatch(/Shoes:/);
			expect(v.description).toContain("no footwear: no shoes, boots or heels");
			expect(v.tags).toContain("barefoot");
			expect(v.avoid).toContain("high heels");
		});

		it("leaves real shoes as shoes, with nothing said against them", () => {
			const v = feet(["Shoes", "Shoes", "Heels1", "High Heels"]);
			expect(v.description).toContain("Shoes: High Heels");
			expect(v.description).not.toContain("no footwear");
			expect(v.tags).not.toContain("barefoot");
			expect(v.avoid).not.toContain("heels");
		});

		it("a foot pic frames the feet without drawing them bare through their shoes", () => {
			const shoes = makeCharacter();
			wear(shoes, makeItem(makeAsset(group("Shoes", "Shoes"), { Name: "Heels1", Description: "High Heels" })));
			const bare = makeCharacter();
			for (let i = 0; i < FOOT_POSES.length; i++) {
				vi.spyOn(Math, "random").mockReturnValue(i / FOOT_POSES.length);
				const shod = promptValuesWithFeet(shoes as unknown as Character, false, "feet");
				expect(shod.frame).toContain("never draw bare feet through footwear");
				expect(shod.avoid).toContain("bare feet");
				// A shoe has no toes to point: the pose is about the shoe, and no toe tags are sent.
				expect(shod.frame.split("Pose the feet and legs:")[1].split("This pose replaces")[0]).not.toMatch(/\btoes\b/);
				expect(shod.tags.split(", ").join(" ")).not.toMatch(/\btoes\b/);
				const unshod = promptValuesWithFeet(bare as unknown as Character, false, "feet");
				expect(unshod.avoid).not.toContain("bare feet");
				vi.restoreAllMocks();
			}
		});

		it("a foot pic and a hand pic say what their anatomy must be, with no phone arm in either", () => {
			const me = Object.assign(makeCharacter(), { IsPlayer: () => true }) as unknown as Character;
			frameSelfie("feet");
			const feet = promptValuesWithFeet(me, false, "feet");
			expect(feet.frame).toContain("exactly two legs, left and right the right way round, each running unbroken up and out of the frame");
			expect(feet.frame).toContain("natural, slim proportion");
			expect(feet.avoid).toContain("extra toes");
			expect(feet.avoid).toContain("malformed legs");
			const hands = promptValuesWithFeet(me, false, "hands");
			// Only the hand: nobody behind it, and no camera angle that would bring them in.
			expect(hands.frame).toContain("no face, hair, shoulders or body appears anywhere in the frame");
			expect(hands.frame).not.toContain("soft and far behind");
			expect(hands.frame).toContain("showing off their nails");
			expect(hands.avoid).toContain("person in background");
			expect(hands.avoid).toContain("shoulders");
			expect(hands.view).toContain("Camera angle:");
			expect(HAND_VIEWS.some(view => hands.view.includes(view))).toBe(true);
			expect(hands.frame).toContain("exactly five fingers");
			expect(hands.avoid).toContain("extra fingers");
			// Looking down at their own feet, the arm is behind the phone; a hand is taken with the other one.
			expect(feet.frame).toContain("The arm holding the phone is behind it, out of frame.");
			expect(hands.frame).toContain("The other hand holds the phone, out of frame");
			expect(feet.frame + hands.frame).not.toContain("reaches into the edge of the frame");
			// A photo of the body or the face has neither.
			expect(promptValuesWithFeet(me, false, "face").frame).not.toContain("Anatomy for this shot");
		});

		it("asks for pleasing feet for she/her, toes bare and ankles in shoes, and for nobody else", () => {
			const she = { GetPronouns: () => "SheHer" };
			const shoes = Object.assign(makeCharacter(), she);
			wear(shoes, makeItem(makeAsset(group("Shoes", "Shoes"), { Name: "Heels1", Description: "High Heels" })));
			const bare = promptValuesWithFeet(Object.assign(makeCharacter(), she) as unknown as Character, false, "feet");
			// Petite and dainty is for a woman's feet: a man's are strong and neat, and anyone else's balanced.
			for (const [pronouns, word] of [["HeHim", "well formed and strong"], ["TheyThem", "well formed and graceful"]]) {
				const other = promptValuesWithFeet(Object.assign(makeCharacter(), { GetPronouns: () => pronouns }) as unknown as Character, false, "feet");
				expect(other.frame).toContain("aesthetically pleasing");
				expect(other.frame).toContain(word);
				expect(other.frame).not.toContain("petite");
				expect(other.tags).not.toContain("petite feet");
				expect(other.tags).not.toContain("beautiful feet");
				expect(other.avoid).not.toContain("large feet");
				expect(other.avoid).toContain("extra toes"); // the anatomy stays for everyone
			}
			expect(bare.frame).toContain("aesthetically pleasing: petite and dainty");
			expect(bare.frame).toContain("graceful and well proportioned");
			expect(bare.tags).toContain("petite feet");
			expect(bare.avoid).toContain("large feet");
			expect(bare.frame).toContain("smooth, tapering toes of natural, even length");
			expect(bare.tags).toContain("beautiful feet");
			expect(bare.tags).toContain("detailed toes");
			expect(bare.avoid).toContain("stubby toes");
			const shod = promptValuesWithFeet(shoes as unknown as Character, false, "feet");
			expect(shod.frame).toContain("aesthetically pleasing in their footwear");
			// Shoes cover the toes: they're not drawn through or above them.
			expect(shod.frame).toContain("The feet are inside their shoes");
			expect(shod.frame).toContain("no toes, toenails or bare skin of the foot show");
			expect(shod.frame).not.toContain("five toes where bare");
			expect(shod.avoid).toContain("toes through shoes");
			expect(bare.frame).toContain("five toes where bare");
			expect(bare.frame).not.toContain("inside their shoes");
			expect(shod.frame).not.toContain("tapering toes");
			expect(shod.tags).toContain("beautiful feet");
			expect(shod.tags).not.toMatch(/\btoes\b/);
		});

		it("calls BC's Mistress Gloves the finger-loop sleeves they are", () => {
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			wear(C, makeItem(makeAsset(makeGroup({ Name: "Gloves", Category: "Appearance", AllowNone: true, Description: "Gloves" } as never), { Name: "MistressGloves", Description: "Mistress Gloves" })));
			const values = promptValues(C as unknown as Character);
			expect(values.description).toContain("Finger-loop gauntlet sleeves");
			expect(values.tags).toContain("finger-loop gauntlet sleeves");
			expect(values.description).not.toMatch(/mistress|gloves/i);
			expect(values.tags).not.toMatch(/mistress|gloves/i);
		});

		it("leaves the foot bare under warmers, which cover no foot, but not under socks", () => {
			const wearing = (name: string, description: string) => {
				const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
				wear(C, makeItem(makeAsset(makeGroup({ Name: "Socks", Category: "Appearance", AllowNone: true, Description: "Socks" } as never), { Name: name, Description: description })));
				return promptValuesWithFeet(C as unknown as Character, false, "feet");
			};
			const warmers = wearing("LegWarmers1", "Leg Warmers");
			expect(warmers.frame).toContain("plain loose knit tubes");
			expect(warmers.frame).toContain("no stirrup, strap, band, toe loop");
			expect(warmers.avoid).toContain("stirrup leggings");
			expect(warmers.frame).not.toContain("footless");
			expect(warmers.frame).toContain("hanging down over the heel");
			expect(warmers.frame).toContain("Only the toes and a little of the front of the foot peek out below the hem");
			expect(warmers.frame).not.toContain("in their socks or stockings");
			expect(warmers.frame).toContain("five toes where bare");
			expect(warmers.description).toContain("loose and slouchy, covering the heel, ending above the toes, with nothing worn under or below it");
			expect(warmers.avoid).toContain("disembodied legs");
			expect(warmers.frame).toContain("never floating, detached or missing");
			expect(warmers.frame).not.toContain("no torso and no full figure");
			expect(warmers.description).not.toContain("over the socks");
			expect(warmers.tags).toContain("barefoot");
			expect(warmers.avoid).not.toContain("bare feet");
			const socks = wearing("Socks3", "Ankle Socks");
			expect(socks.frame).toContain("The feet are in their socks or stockings");
			expect(socks.frame).not.toContain("footless");
			expect(socks.tags).not.toContain("barefoot");
			// Stockings under warmers don't turn the toes into covered ones: the warmers' wording rules.
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			wear(C, makeItem(makeAsset(makeGroup({ Name: "Socks", Category: "Appearance", AllowNone: true, Description: "Socks" } as never), { Name: "Stockings1", Description: "Stockings" })));
			wear(C, makeItem(makeAsset(makeGroup({ Name: "SocksLeft", Category: "Appearance", AllowNone: true, Description: "Socks Left" } as never), { Name: "LegWarmers1", Description: "Leg Warmers" })));
			const both = promptValuesWithFeet(C as unknown as Character, false, "feet");
			expect(both.frame).toContain("plain loose knit tubes");
			expect(both.frame).not.toContain("in their socks or stockings");
			expect(both.avoid).not.toContain("bare toes");
			expect(both.avoid).toContain("stirrup leggings");
		});

		it("calls BC's Harem Stockings the sheer chiffon leg sleeves they are, thigh to ankle with the foot bare", () => {
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			wear(C, makeItem(makeAsset(makeGroup({ Name: "Socks", Category: "Appearance", AllowNone: true, Description: "Socks" } as never), { Name: "HaremStockings", Description: "Harem Stockings" })));
			const feet = promptValuesWithFeet(C as unknown as Character, false, "feet");
			expect(feet.description).toContain("Sheer chiffon leg sleeve");
			expect(feet.description).toContain("worn from the thigh down to the ankle");
			expect(feet.description).toContain("the whole foot bare");
			expect(feet.description).toContain("sheer, featherlight chiffon, nearly see-through, with the skin or any clothing underneath clearly visible through it");
			expect(feet.frame).toContain("the skin or any clothing under them visible through the fabric");
			expect(feet.description).toContain("not leggings");
			expect(feet.avoid).toContain("opaque tights");
			expect(feet.description).not.toMatch(/harem|stocking|Feet:/i);
			expect(feet.frame).toContain("below them the foot is entirely bare");
			expect(feet.frame).not.toContain("in their socks or stockings");
			expect(feet.frame).toContain("five toes where bare");
			expect(feet.avoid).toContain("stockings over the feet");
			expect(feet.avoid).not.toContain("bare feet");
			expect(feet.tags).toContain("barefoot");
		});

		it("says only what a shot needs: no hair, demeanour or bust in a hand, and a short perspective for a close shot", () => {
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			wear(C, makeItem(makeAsset(makeGroup({ Name: "HairFront", Category: "Appearance", AllowNone: false, Description: "Front hair" } as never), { Name: "Style1" })));
			put(put(put(C, "Gloves", "Gloves1"), "Shoes", "Heels1"), "Cloth", "Shirt");
			const at = (zone: PhotoZone) => promptValuesWithFeet(C as unknown as Character, false, zone);
			const body = at("body");
			expect(body.description).toContain("Front hair");
			expect(body.attitude).not.toBe("");
			expect(body.posing).toContain("placeholder, not the pose to draw");
			expect(body.posing).toContain("natural and candid");
			expect(body.posing).toContain("weight");
			expect(body.guards).toContain("Perspective: the reference's character and background");
			expect(body.guards).toContain("one head, two arms and two legs");
			const hands = at("hands");
			expect(hands.description).not.toContain("Front hair");
			expect(hands.description).not.toMatch(/shirt|heels/i);
			expect(hands.description).toMatch(/gloves/i);
			expect(hands.attitude).toBe("");
			expect(hands.body).toBe("");
			expect(hands.tags).not.toContain("hair");
			// Close shots are still asked to be candid, without the whole-body pose advice.
			expect(hands.posing).toContain("natural and candid");
			expect(hands.posing).not.toContain("placeholder");
			expect(hands.guards).toContain("one natural camera viewpoint");
			expect(hands.guards).not.toContain("one head, two arms");
			expect(at("face").guards).toContain("one face with two eyes");
			expect(at("face").attitude).not.toBe("");
			expect(at("face").description).not.toMatch(/heels/i);
			expect(at("torso").description).not.toContain("Front hair");
			expect(at("feet").description).toMatch(/heels/i);
			expect(at("feet").description).not.toMatch(/shirt|gloves/i);
		});

		it("keeps a beard and add-on layers of hair out of a picture of a hand, so none grows on the wrist", () => {
			const C = makeCharacter();
			const hair = (group: string, description: string, name: string, extra: Record<string, unknown> = {}) => wear(C, makeItem(makeAsset(
				makeGroup({ Name: group, Category: "Appearance", AllowNone: true, Description: description, ...extra } as never), { Name: name, Description: name })));
			hair("FacialHair", "Facial Hair", "Large Beard");
			hair("前发2_Luzi", "Front Hair (Stack)", "Style1", { Hide: [] });
			vi.stubGlobal("AssetGroup", [{ Name: "HairFront", Description: "Front Hair" }]);
			const at = (zone: PhotoZone) => promptValuesWithFeet(C as unknown as Character, false, zone);
			expect(at("body").description).toMatch(/Large Beard/);
			expect(at("body").description).toMatch(/Front Hair/);
			expect(at("face").description).toMatch(/Large Beard/);
			const hands = at("hands");
			expect(`${hands.description} ${hands.frame} ${hands.tags}`).not.toMatch(/beard|front hair/i);
		});

		it("says in each close shot only what is worn where that shot shows, and keeps only that", () => {
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			for (const [group, name] of [["EyeShadow", "Smoky"], ["Jewelry", "EarHoopLeft"], ["TailStraps", "KittenTailStrap1"], ["Wings", "AngelWings"],
				["Corset", "Corset1"], ["Necklace", "Pendant"], ["ItemNeck", "SlaveCollar"], ["Cloth", "Blouse"], ["ClothLower", "Skirt9"],
				["Gloves", "LaceGloves"], ["HandAccessoryLeft", "Claws"], ["Socks", "Stockings3"], ["Garters", "GarterBelt"], ["Shoes", "Heels1"],
				["BodyMarkings", "WombTattoos"], ["ItemVulva", "Egg"]]) put(C, group, name);
			// A slot BC doesn't have is placed by its name.
			wear(C, makeItem(makeAsset(makeGroup({ Name: "AnkletMod", Category: "Appearance", AllowNone: true, Description: "Anklet" } as never), { Name: "ChainAnklet" })));
			const at = (zone: PhotoZone) => promptValuesWithFeet(C as unknown as Character, false, zone);
			const kept = (zone: PhotoZone) => /the reference shows: ([^.]*)\./.exec(at(zone).frame)?.[1] ?? "";

			const hands = at("hands");
			expect(hands.description).toMatch(/LaceGloves/);
			expect(hands.description).toMatch(/Claws/);
			expect(hands.description).not.toMatch(/Eyeshadow|Tail|Wings|Corset|Pendant|Womb|Blouse|Anklet/);
			expect(hands.frame).toContain("The hand in the picture is the character's left hand.");
			expect(kept("hands")).not.toMatch(/Tail|Wings|Corset|Eyeshadow/);

			expect(kept("feet")).toMatch(/Heels1/);
			expect(kept("feet")).toMatch(/Stockings3/);
			expect(kept("feet")).toMatch(/Anklet/);
			expect(kept("feet")).not.toMatch(/Garter|Corset|Tail|Wings|Eyeshadow|Womb/);

			expect(kept("thighs")).toMatch(/GarterBelt/);
			expect(kept("thighs")).toMatch(/Stockings3/);
			expect(kept("thighs")).toMatch(/Skirt9/);
			expect(at("thighs").description).not.toMatch(/Pendant|SlaveCollar|Blouse|Wings|Eyeshadow/);

			// From behind, the front is out of sight: listing a necklace there contradicts that.
			expect(kept("butt")).toMatch(/Corset1/);
			expect(kept("butt")).toMatch(/Tail/);
			expect(kept("butt")).not.toMatch(/Pendant|SlaveCollar|Eyeshadow/);

			expect(kept("tummy")).toMatch(/Corset1/);
			expect(kept("tummy")).toMatch(/Blouse/);
			expect(kept("tummy")).not.toMatch(/Womb/); // skin, not something worn: kept, it would bare the waist

			expect(kept("neck")).toMatch(/Pendant/);
			expect(kept("neck")).toMatch(/SlaveCollar/);
			expect(at("neck").description).not.toMatch(/Eyeshadow/); // above the crop

			const face = at("face");
			expect(face.description).toMatch(/Eyeshadow/);
			expect(face.description).toMatch(/EarHoop/);
			expect(face.description).not.toMatch(/Egg|Corset|Tail|Skirt9|Heels/);

			// The tags and the sentence of who is where say only what's in the picture.
			expect(at("feet").tags).not.toMatch(/collar/);
			expect(at("feet").scene).not.toMatch(/collar/);
			expect(at("neck").tags).toMatch(/collar/);
			// A shot without the face doesn't ask for the face kept.
			expect(hands.fidelity).not.toMatch(/face|hair|eye colour/);
			expect(face.fidelity).toMatch(/keep the same face/);
		});

		it("says what covers the eyes or the mouth instead of asking for them, so none are drawn over a blindfold or a mask", () => {
			// What BC gives each of these: the sight they take, or what they hide.
			const BC: Record<string, Record<string, unknown>> = {
				LeatherBlindfold: { Effect: ["BlindNormal"] }, WebBlindfold: { Effect: [] }, BlackoutLenses: { Effect: ["BlindHeavy"], Hide: ["Eyes"] },
				BallGag: { Hide: ["Mouth"] }, DuctTape: { Hide: ["Mouth"] }, MedicalMask: { Hide: ["Mouth"] },
			};
			const dressed = (...worn: [string, string][]) => {
				const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
				for (const [group, name] of worn) wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: group.startsWith("Item") ? "Item" : "Appearance" }),
					{ Name: name, ...BC[name] })));
				return (zone: PhotoZone) => promptValuesWithFeet(C as unknown as Character, false, zone);
			};
			const everything = (v: ReturnType<ReturnType<typeof dressed>>) =>
				[v.description, v.frame, v.fidelity, v.guards, v.mood, v.attitude, v.posing, v.aesthetic, v.selfie].join(" ");

			const blindfolded = dressed(["ItemHead", "LeatherBlindfold"]);
			for (const zone of ["face", "body"] as PhotoZone[]) {
				const v = blindfolded(zone);
				expect(v.description).toMatch(/eyes covered by the .*Blindfold/i);
				expect(everything(v)).not.toMatch(/eye colou?r|two eyes|\bgaze\b|expressive eyes|detailed eyes/i);
				expect(v.tags).toMatch(/covered eyes/);
				expect(v.avoid).toMatch(/looking at viewer/);
			}
			// Out of the picture, a blindfold isn't spoken of.
			expect(blindfolded("feet").description).not.toMatch(/covered/);

			// A blindfold BC gives no sight effect is still known by its name.
			expect(dressed(["ItemHead", "WebBlindfold"])("face").description).toMatch(/eyes covered/);
			// Lenses draw eyes of their own: they cover nothing.
			const lensed = dressed(["ItemHead", "BlackoutLenses"])("face");
			expect(lensed.description).not.toMatch(/eyes covered/);
			expect(lensed.fidelity).toMatch(/eye colou?r/);

			// A ball gag holds the mouth open, lips and all; tape and a mask cover it.
			const ballGagged = dressed(["ItemMouth", "BallGag"])("face");
			expect(ballGagged.description).not.toMatch(/mouth covered/);
			expect(ballGagged.guards).toMatch(/a mouth/);
			for (const worn of [["ItemMouth", "DuctTape"], ["Mask", "MedicalMask"]] as [string, string][]) {
				const v = dressed(worn)("face");
				expect(v.description).toMatch(/mouth covered by/);
				expect(v.guards).not.toMatch(/a mouth/);
				expect(`${v.mood} ${v.attitude}`).not.toMatch(/smil|smirk|grin|lips/i);
			}
		});

		it("points at a room's custom picture instead of naming the background it covers, where it's showing", () => {
			const url = "https://example.com/beach.jpg";
			let showing = true, loaded = true;
			vi.stubGlobal("ChatRoomData", { Background: "Bathroom", Custom: { ImageURL: url } });
			vi.stubGlobal("ChatRoomIsCustomized", () => showing);
			vi.stubGlobal("DrawGetCustomBackground", () => undefined);
			vi.stubGlobal("DrawGetImage", (asked: string) => asked === url && loaded ? {} : undefined);
			const values = () => promptValuesWithFeet(makeCharacter() as unknown as Character);
			expect(customRoomURL()).toBe(url);
			expect(values().background).toBe("place shown behind the character in the reference image");
			expect(values().scene).not.toMatch(/bathroom/i);
			// Tags can't point at a picture, so they say nothing of the room.
			const sent = photos.PreviewPrompt("body", "novelai").split("=== Avoid")[0];
			expect(sent).not.toMatch(/bathroom|reference image|the setting is/i);
			// Customization turned off, or a picture that never loaded: the room's own background is what's drawn.
			showing = false;
			expect(customRoomURL()).toBeUndefined();
			expect(values().background).toBe("bathroom");
			showing = true;
			loaded = false;
			expect(values().background).toBe("bathroom");
		});

		it("keeps what is worn on the legs and feet, socks and anklets included, and invents nothing", () => {
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			put(put(put(put(C, "SocksLeft", "Socks1"), "ItemFeet", "LeatherDeluxeAnkleCuffs"), "ClothLower", "Shorts"), "Cloth", "Shirt");
			wear(C, makeItem(makeAsset(makeGroup({ Name: "Anklet", Category: "Appearance", AllowNone: true, Description: "Anklet" } as never), { Name: "Chain1", Description: "Chain Anklet" })));
			const v = promptValuesWithFeet(C as unknown as Character, false, "feet");
			expect(v.description).toMatch(/socks/i);
			expect(v.description).toMatch(/anklet/i);
			expect(v.description).toMatch(/cuffs/i);
			expect(v.description).not.toMatch(/shirt/i);
			expect(v.frame).toMatch(/On the legs and feet the reference shows: .*Socks.*Anklet|On the legs and feet the reference shows: .*Anklet.*Socks/is);
			expect(v.frame).toContain("draw every one as it looks there, on the correct side, and leave none out");
			expect(v.frame).toContain("Add no decoration of your own: no faces, charms");
			expect(v.frame).not.toMatch(/exactly: [^.]*Shorts/);
			// The socks are the footwear: nothing is said of bare toes or shoes to draw over them.
			expect(v.description).toContain("no shoes, boots or heels over the socks");
			expect(v.avoid).toContain("barefoot");
			// An anklet is on the feet: a picture of a hand has nothing listed on it.
			expect(promptValuesWithFeet(C as unknown as Character, false, "hands").frame).toContain("Nothing is listed as worn on the hand and wrist");
			expect(promptValuesWithFeet(C as unknown as Character, false, "face").frame).not.toContain("the reference shows:");
		});

		it("doesn't give a hand the same pose twice running", () => {
			const C = makeCharacter() as unknown as Character;
			vi.spyOn(Math, "random").mockReturnValue(0.3);
			const a = promptValuesWithFeet(C, false, "hands").frame;
			const b = promptValuesWithFeet(C, false, "hands").frame;
			const pose = (frame: string) => /Pose the hand: ([^.]*)\./.exec(frame)?.[1];
			expect(pose(a)).toBeTruthy();
			expect(pose(b)).toBeTruthy();
			expect(pose(b)).not.toBe(pose(a));
			// A hand is held clear of the clothes, whatever the reference's arm does.
			expect(a).toContain("clear of the body");
		});

		it("lets a tummy pic have hands in it, in the reference or the pose, and says what's beneath one is still drawn", () => {
			// The reference is the player's own pose, so a hand may well be over the waist in it: that's allowed, not forbidden.
			for (const waist of ["covered", "reference", "bare"] as const) {
				for (const pose of [undefined, TUMMY_POSES[0], TUMMY_POSES.find(p => p.raises)]) {
					const words = framingFor("tummy", false, pose, { waist }).words;
					expect(words).toContain("Hands and arms may be in view");
					expect(words).toContain("only hides it there");
					expect(words).not.toMatch(/no hand or arm crosses/i);
				}
			}
			expect(TUMMY_POSES.filter(pose => /hands? (resting|on)|hands? resting/.test(pose.words)).length).toBeGreaterThan(2);
		});

				it("includes a long dress or gown in a foot or thigh photo, as it hangs over them, and keeps the feet a matched pair", () => {
			const as = (group: string, name: string, description: string, zone: PhotoZone) => {
				const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
				wear(C, makeItem(makeAsset(makeGroup({ Name: group, Category: "Appearance", AllowNone: true, Description: group } as never), { Name: name, Description: description })));
				return promptValuesWithFeet(C as unknown as Character, false, zone);
			};
			const gown = as("Cloth", "Gown1", "Evening Gown", "feet");
			expect(gown.description).toContain("Evening Gown");
			expect(gown.frame).toMatch(/the reference shows: .*Evening Gown/);
			expect(as("Cloth", "Gown1", "Evening Gown", "thighs").description).toContain("Evening Gown");
			expect(as("ClothLower", "Skirt9", "Long Skirt", "feet").frame).toMatch(/the reference shows: .*Long Skirt/);
			// A short top still isn't part of a picture of the feet, nor is a gown part of a hand.
			expect(as("Cloth", "Shirt1", "Shirt", "feet").description).not.toMatch(/shirt/i);
			expect(as("Cloth", "Gown1", "Evening Gown", "hands").description).not.toContain("Gown");
			expect(gown.frame).toContain("Both feet are a matched pair, the same size and shape");
			expect(gown.avoid).toContain("one big foot");
		});

		it("takes a tummy pic, framed on the waist and tuned to who is in it", () => {
			forgetPoses();
			vi.spyOn(Math, "random").mockReturnValue(0); // the first pose, arms down
			onTestFinished(() => vi.restoreAllMocks());
			const as = (pronouns: string) => { forgetPoses(); return promptValuesWithFeet(Object.assign(dressed(makeCharacter()), { GetPronouns: () => pronouns }) as unknown as Character, false, "tummy"); };
			const she = as("SheHer"), he = as("HeHim"), they = as("TheyThem");
			expect(she.frame).toContain("a close photo of the middle of the torso");
			expect(she.frame).toContain("one torso in natural, symmetrical proportion");
			expect(she.frame).toContain("Hands and arms may be in view");
			expect(she.frame).toContain("the clothing draping cleanly over a gentle waist curve");
			expect(he.frame).toContain("firm, flat waist");
			expect(they.frame).toContain("over a natural waist");
			expect(she.avoid).toContain("face");
			expect(she.posing).toContain("natural and candid");
			expect(she.guards).not.toContain("one head, two arms");
			// Nothing worn over the torso: the prompt doesn't ask for skin, a navel or a midriff; the reference says what is there.
			const bare = promptValuesWithFeet(Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" }) as unknown as Character, false, "tummy");
			expect(bare.frame).toContain("exactly as the reference has it");
			expect(bare.frame).toContain("whatever it shows there, covered or bare, stays as shown");
			expect(bare.frame).not.toMatch(/midriff|navel|bare skin/i);
			expect(bare.tags).not.toMatch(/midriff|navel|stomach/);
			expect(bare.avoid).not.toContain("bare midriff");
			// Nor do thighs: skin is the reference's to show.
			const thighs = promptValuesWithFeet(Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" }) as unknown as Character, false, "thighs");
			expect(thighs.frame).not.toMatch(/bare skin|smooth skin|along the skin/i);
			expect(thighs.tags).not.toContain("smooth skin");
		});

		it("judges the waist from a name only where it says so outright, and otherwise leaves it to the reference", () => {
			forgetPoses();
			vi.spyOn(Math, "random").mockReturnValue(0); // the first pose, arms down
			onTestFinished(() => vi.restoreAllMocks());
			const tummy = (C: unknown) => { forgetPoses(); return promptValuesWithFeet(Object.assign(C as object, { GetPronouns: () => "SheHer" }) as unknown as Character, false, "tummy"); };
			const wearing = (slot: string, name: string) => Object.assign(put(put(makeCharacter(), slot, name), "ClothLower", "Skirt"));
			// An ordinary top says nothing about the waist: no claim either way, no words about skin, nothing kept off it.
			const shirt = wearing("Cloth", "Shirt");
			expect(waistOf(shirt.Appearance)).toBe("reference");
			const plain = tummy(shirt);
			expect(plain.frame).toContain("Show the waist exactly as the reference does");
			expect(plain.frame).not.toMatch(/midriff|navel|bare skin|bare stomach/i);
			expect(plain.tags).not.toMatch(/midriff|navel|stomach/);
			expect(plain.avoid).not.toMatch(/midriff|bare stomach|exposed stomach|crop top|cropped|navel/);
			// A corset or a dress covers it, and says so.
			for (const [slot, name] of [["Corset", "Corset1"], ["Cloth", "SummerDress"]] as const) {
				const C = wearing(slot, name);
				expect(waistOf(C.Appearance)).toBe("covered");
				const v = tummy(C);
				expect(v.frame).toContain("The reference has the waist covered");
				expect(v.frame).not.toMatch(/midriff|navel|bare skin|bare stomach/i);
				expect(v.tags).not.toMatch(/midriff|navel|stomach/);
				expect(v.avoid).toMatch(/bare midriff/);
			}
			// A name that says it's cropped, or nothing on the torso, shows it.
			const cropped = wearing("Cloth", "CropTop");
			expect(waistOf(cropped.Appearance)).toBe("bare");
			expect(tummy(cropped).frame).toContain("whatever it shows there, covered or bare, stays as shown");
			expect(tummy(cropped).avoid).not.toMatch(/bare midriff/);
		});

		it("lets a raised arm lift the top, and frames the underarms and the base of the arm", () => {
			const raising = TUMMY_POSES.filter(pose => pose.raises);
			expect(raising.length).toBeGreaterThan(1);
			const up = raising[0];
			for (const waist of ["covered", "reference", "bare"] as const) {
				const raised = framingFor("tummy", false, up, { waist });
				expect(raised.words).toContain("underarms and the base of each raised arm");
				expect(raised.words).toContain("its hem may ride up and show a little of the waist");
				expect(raised.words).not.toMatch(/no skin shows|Never lift|no more and no less covered/);
				expect(raised.tags).toContain("armpits");
				expect(raised.avoid).not.toMatch(/bare midriff|exposed stomach|lifted shirt|crop top/);
			}
			// Arms down, a covered waist is kept covered.
			const down = framingFor("tummy", false, TUMMY_POSES.find(pose => !pose.raises), { waist: "covered" });
			expect(down.words).toContain("no skin shows between top and bottom");
			expect(down.words).not.toContain("underarms");
			expect(down.avoid).toContain("bare midriff");
		});

		it("takes a butt pic from behind, asking for the camera to be turned and the front's details left out", () => {
			const C = Object.assign(dressed(makeCharacter()), { GetPronouns: () => "SheHer" }) as unknown as Character;
			const v = promptValuesWithFeet(C, false, "butt");
			expect(v.frame).toContain("move the camera 180 degrees around them");
			expect(v.frame).toContain("no neckline, collar, chest");
			expect(v.frame).toContain("one back in natural, symmetrical proportion");
			expect(v.tags).toContain("from behind");
			expect(v.avoid).toContain("front view");
			expect(v.avoid).toContain("neckline");
			expect(`${v.frame} ${v.avoid}`).not.toMatch(/(rear|panties|breasts?|cleavage|bust)/i);
			// The framing fixes the view, so no random angle (possibly a front one) is added.
			expect(v.view).toBe("");
		});

		it("includes the hands, and what's on them, in a booty pic only when the reference has them behind the back", () => {
			const tied = (...DrawPose: string[]) => Object.assign(put(put(dressed(makeCharacter()), "Gloves", "Mittens"), "ItemArms", "Cuffs"), { GetPronouns: () => "SheHer", DrawPose, ActivePose: [] }) as unknown as Character;
			const behind = promptValues(tied("BackCuffs"), false, "butt");
			expect(behind.frame).toContain("hands are held behind their back");
			expect(behind.tags).toContain("hands behind back");
			expect(behind.avoid).toContain("hidden hands");
			// No random pose that moves the arms is asked for as well, and gloves aren't named, which invites drawing them.
			expect(behind.frame).not.toContain("Pose the body");
			expect(behind.frame).toContain("draw on them only what is listed as worn");
			// With nothing worn on the hands, they're drawn bare: the reference doesn't show them, so a model makes something up.
			expect(promptValues(Object.assign(dressed(makeCharacter()), { DrawPose: ["BackCuffs"], ActivePose: [] }) as unknown as Character, false, "butt").frame).toContain("plain bare hands");
			expect(behind.description).toMatch(/Mittens/);
			// Free hands stay out of it, as does any other shot of someone tied that way.
			const free = promptValues(tied(), false, "butt");
			expect(free.frame).not.toContain("hands are held behind their back");
			expect(free.description).not.toMatch(/Mittens/);
			expect(promptValues(tied("BackCuffs"), false, "thighs").frame).not.toContain("hands are held behind their back");
		});

		it("holds the hands behind the back the way the pose does: bent with a hand on the forearm, clasped, or pulled back straight", () => {
			const tied = (pose: string) => promptValues(Object.assign(dressed(makeCharacter()), { GetPronouns: () => "SheHer", DrawPose: [pose], ActivePose: [] }) as unknown as Character, false, "butt");
			const box = tied("BackBoxTie");
			expect(box.frame).toContain("elbows are bent at about 90 degrees");
			expect(box.frame).toContain("exactly two arms");
			expect(box.avoid).toContain("fused arms");
			expect(box.frame).toContain("the hand of one holding the other forearm");
			expect(box.tags).toContain("holding own arm");
			const cuffs = tied("BackCuffs");
			expect(cuffs.frame).toContain("hang down and back with the elbows a little apart");
			expect(cuffs.frame).toContain("hands are clasped together");
			expect(cuffs.frame).not.toContain("90 degrees");
			expect(cuffs.tags).toContain("clasped hands");
			const touch = tied("BackElbowTouch");
			expect(touch.frame).toContain("pulled back and straight, the elbows together or nearly touching");
			expect(touch.frame).not.toContain("90 degrees");
			expect(touch.tags).toContain("elbows together");
			// Any other pose that puts them behind keeps them together as the reference has them.
			expect(framingFor("butt", false, undefined, { handsBehind: true, armsPose: "Other" }).words).toContain("hands and wrists together at the small of the back");
		});

		it("takes a selfie of their own back from a natural phone angle, with the front's details kept off it and the arm kept in scale", () => {
			const selfie = framingFor("butt", true, undefined, {});
			expect(selfie.words).toContain("the camera is the phone in their own outstretched hand");
			expect(selfie.words).toContain("at the angle given below");
			expect(selfie.words).not.toContain("stand directly behind");
			expect(selfie.words).toContain("never enlarged by being near the lens");
			expect(selfie.words).not.toContain("reaches into the edge of the frame");
			expect(selfie.words).toMatch(/choker charm, pendant, front lacing/);
			expect(selfie.words).toContain("is never moved round to the back");
			// Three-quarter from the side, or over the shoulder looking down; in a mirror the mirror decides.
			expect(viewFor("butt", true, false, () => 0)).toContain("three-quarter rear view");
			expect(viewFor("butt", true, false, () => 0.99)).toContain("over-the-shoulder");
			expect(viewFor("butt", true, true)).toBe("");
			expect(viewFor("butt", false, false)).toBe("");
		});

		it("takes a booty selfie in a mirror: turned away or bent over, the phone in view, and all of them in the reflection", () => {
			vi.stubGlobal("ChatRoomData", { Background: "DressingRoom1" });
			const random = vi.spyOn(Math, "random").mockReturnValue(0.1);
			onTestFinished(() => { random.mockRestore(); vi.stubGlobal("ChatRoomData", { Background: "MainHall" }); frameSelfie(); forgetPoses(); });
			frameSelfie("butt");
			forgetPoses();
			const me = Object.assign(put(dressed(makeCharacter()), "Hair", "HairBack1"), { IsPlayer: () => true, GetPronouns: () => "SheHer" }) as unknown as Character;
			const v = promptValues(me, false, "butt");
			expect(v.mirror).toBe(true);
			expect(v.selfie).toContain("mirror selfie");
			expect(v.frame).toContain("a mirror selfie of the character's own back view");
			expect(v.frame).toContain("The phone is clearly visible in their hand in the reflection");
			expect(v.frame).toContain("the face itself is not shown");
			// Full length is allowed: nothing crops the head or legs, and what they wear is all in it.
			expect(v.frame).not.toContain("The head is out of frame");
			expect(v.avoid).not.toMatch(/full body|feet/);
			expect(v.description).toMatch(/Hair/);
			// Turned away or bent over, with the phone up.
			expect(v.frame).toMatch(/back to the mirror|bent forward/);
			expect(v.frame).toContain("holding the phone");
			expect(v.tags).toContain("mirror selfie");
			// At arm's length, without a mirror, it's still the phone-angle shot.
			random.mockReturnValue(0.9);
			frameSelfie("butt");
			const flat = promptValues(me, false, "butt");
			expect(flat.mirror).toBeFalsy();
			expect(flat.frame).toContain("the camera is the phone in their own outstretched hand");
		});

		it("shoots a hogtied booty pic from above, not from behind, with the bound hands in it", () => {
			const C = Object.assign(put(dressed(makeCharacter()), "Gloves", "Mittens"), { GetPronouns: () => "SheHer", DrawPose: ["Hogtied", "Kneel"], ActivePose: [] }) as unknown as Character;
			const v = promptValues(C, false, "butt");
			expect(v.frame).toContain("from above");
			expect(v.frame).toContain("looking straight down at their back");
			expect(v.frame).not.toMatch(/hogtie|bound|bind|tied|restrain|rope|cuff/i);
			expect(`${v.tags} ${v.avoid}`).not.toMatch(/hogtie|bound|bondage|restrain/i);
			expect(v.frame).not.toContain("directly behind");
			expect(v.tags).toContain("from above");
			expect(v.tags).not.toMatch(/from behind(?!.*avoid)/);
			expect(v.avoid).toContain("from behind");
			expect(v.description).toMatch(/Mittens/);
			// Other shots of them are unchanged.
			expect(promptValues(C, false, "thighs").frame).not.toContain("looking straight down at their back");
		});

		it("keeps a smile and a look at the viewer out of the tags of a shot with no face in it", () => {
			const C = dressed(makeCharacter()) as unknown as Character;
			for (const zone of ["feet", "thighs", "butt", "hands"] as PhotoZone[]) expect(promptValues(C, false, zone).mood).not.toMatch(/smile|looking at viewer/);
			expect(promptValues(C, false, "face").mood).toMatch(/smile|looking at viewer/);
			const feet = promptValues(C, false, "feet");
			expect(feet.tags).toContain("head out of frame");
			expect(feet.avoid).toContain("upper body");
		});

		it("gives a reference only the part of the figure the shot is of", () => {
			expect(REFERENCE_BAND.body).toEqual([0, 1]);
			for (const zone of PHOTO_ZONES) {
				const [top, bottom] = REFERENCE_BAND[zone];
				expect(top).toBeGreaterThanOrEqual(0);
				expect(bottom).toBeLessThanOrEqual(1);
				expect(bottom - top).toBeGreaterThan(0.1);
			}
			// Head to feet, in order: the face is up top, the feet at the bottom, and no close shot is the whole figure.
			expect(REFERENCE_BAND.face[0]).toBe(0);
			expect(REFERENCE_BAND.feet[1]).toBe(1);
			expect(REFERENCE_BAND.feet[0]).toBeGreaterThan(REFERENCE_BAND.thighs[0]);
			for (const zone of PHOTO_ZONES.filter(z => z !== "body")) expect(REFERENCE_BAND[zone][1] - REFERENCE_BAND[zone][0]).toBeLessThan(0.5);
		});

		it("says bare feet are drawn on tiptoe only by the game, so a barefoot photo isn't, and leaves shod feet alone", () => {
			const barefoot = makeCharacter() as unknown as Character;
			for (const zone of ["body", "feet"] as PhotoZone[]) {
				const v = promptValues(barefoot, false, zone);
				expect(v.posing).toContain("drawn pointing down on tiptoe");
				// A body shot is told how bare feet stand; a foot shot has its pose named in the framing, so only the warning is here.
				expect(v.posing).toContain(zone === "body" ? "soles flat on the floor" : "The feet rest as the pose says");
				expect(v.avoid).toContain("tiptoes");
			}
			// A shot with no feet in it says nothing about them, and nor does a shod one.
			expect(promptValues(barefoot, false, "face").posing).not.toContain("tiptoe");
			const shod = promptValues(Object.assign(put(makeCharacter(), "Shoes", "Heels")) as unknown as Character, false, "feet");
			expect(shod.posing).not.toContain("tiptoe");
			expect(shod.avoid).not.toContain("tiptoes");
		});

		it("tunes every zone's look to she/her, he/him and anyone else", () => {
			const zones: PhotoZone[] = ["face", "neck", "torso", "tummy", "butt", "thighs", "feet", "hands"];
			for (const zone of zones) {
				const frames = ["SheHer", "HeHim", "TheyThem"].map(pronouns =>
					promptValuesWithFeet(Object.assign(dressed(makeCharacter()), { GetPronouns: () => pronouns }) as unknown as Character, false, zone).frame);
				for (const frame of frames) expect(frame).toContain("aesthetically pleasing");
				expect(new Set(frames).size).toBe(3);
			}
			// A man's chest is a chest.
			const he = promptValuesWithFeet(Object.assign(dressed(makeCharacter()), { GetPronouns: () => "HeHim" }) as unknown as Character, false, "torso");
			expect(he.frame).not.toMatch(/\bbust\b/);
			expect(he.tags).toContain("chest focus");
		});

		it("drops a template line that has only empty values to give", () => {
			const values = { ...job().values, attitude: "", frame: "" };
			expect(fillPrompt("A\nDemeanour: {{attitude}}\n{{frame}}\nPose: {{pose}} and {{attitude}}", values)).toBe("A\nPose: standing and ");
		});

		it("posing still varies for someone whose legs are set open or closed, which no item forces", () => {
			for (const lower of ["LegsOpen", "LegsClosed"]) {
				const C = Object.assign(makeCharacter(), { DrawPose: ["BaseUpper", lower], ActivePose: [] }) as unknown as Character;
				const seen = new Set<string>();
				for (let i = 0; i < FOOT_POSES.length; i++) {
					vi.spyOn(Math, "random").mockReturnValue(i / FOOT_POSES.length);
					const v = promptValuesWithFeet(C, false, "feet");
					expect(v.frame).toContain(`Pose the feet and legs: ${FOOT_POSES[i].words}`);
					expect(v.frame).toContain("such as a wide, straight stance");
					expect(v.tags.split(", ")).not.toContain("legs together");
					seen.add(v.frame);
					vi.restoreAllMocks();
				}
				expect(seen.size).toBe(FOOT_POSES.length);
			}
			// Down low, it's a sitting-type pose that's chosen.
			const kneeling = Object.assign(makeCharacter(), { DrawPose: ["Kneel", "LegsOpen"], ActivePose: [] }) as unknown as Character;
			expect(promptValuesWithFeet(kneeling, false, "feet").pose).not.toBe("standing");
		});

		it("a selfie of a part held out at arm's length has the arm that holds the phone partly in the frame", () => {
			const me = Object.assign(makeCharacter(), { IsPlayer: () => true }) as unknown as Character;
			frameSelfie("face");
			for (const zone of ["face", "neck", "torso", "tummy"] as const) {
				const v = promptValuesWithFeet(me, false, zone);
				expect(v.frame).toMatch(/arm, the one holding the phone, reaches into the edge of the frame|arm holding the phone is partly in the frame/);
				expect(v.frame).not.toMatch(/no arms/);
			}
			// Photos by someone else have no such arm.
			expect(promptValuesWithFeet(makeCharacter() as unknown as Character, false, "torso").frame).not.toContain("holding the phone");
		});

		it("boots on a restraint count as footwear", () => {
			const v = feet(["ItemBoots", "Boots", "BalletHeels", "Ballet Heels"]);
			expect(v.description).not.toContain("no footwear");
		});

		it("no shoes in socks isn't barefoot, but is still told not to wear shoes", () => {
			const v = feet(["Socks", "Socks", "Net", "Net Socks"]);
			expect(v.description).toContain("no shoes, boots or heels");
			expect(v.tags).not.toContain("barefoot");
			expect(v.avoid).toContain("shoes");
		});
	});

	describe("Echo's extra groups", () => {
		const MARK = "\u{1F354}";
		const group = (Name: string, Description: string, AllowNone = true) => makeGroup({ Name, Category: "Appearance", AllowNone, Description } as never);
		const wearing = (C: FixtureCharacter, g: ReturnType<typeof makeGroup>, asset: string, Color: unknown, Layer: unknown[] = [], Opacity?: unknown, description = asset) =>
			wear(C, Object.assign(makeItem(makeAsset(g, { Name: asset, Description: description, Layer: Layer as never }), { Property: Opacity ? { Opacity } : undefined }), { Color }));
		const layer = (Name: string | null, ColorIndex: number, Color = "Default") => ({ Name, ColorIndex, AllowColorize: true, Color: [Color] });

		/** The two base eyes, hidden as BC hides them under an "(Over)" pair, and that pair. */
		const eyesWithOver = (colors: string[], layerNames: string[], asset = "Jade") => {
			const C = makeCharacter();
			const plain = [layer("1", 0), layer("2", 1, "#6B82A2")];
			wearing(C, group("Eyes", "Left eye", false), "Eyes15", ["Default", "#6B82A2"], plain);
			wearing(C, group("Eyes2", "Right eye", false), "Eyes15", ["Default", "#6B82A2"], plain);
			vi.mocked(CharacterAppearanceVisible).mockImplementation((_, __, g) => !["Eyes", "Eyes2"].includes(g as string));
			const over = layerNames.map((name, i) => layer(name, i));
			wearing(C, group("LeftEye_Luzi", `${MARK}Left Eye (Over)`), asset, colors, over, undefined, "Jade (Eyeshadow)");
			wearing(C, group("RightEye_Luzi", `${MARK}Right Eye (Over)`), asset, colors, over, undefined, "Jade (Eyeshadow)");
			return promptValues(C as unknown as Character);
		};

		it("draws '(Over)' eyes, behind a mark in the group's name, in place of the base eyes, naming their layers from BC's text", () => {
			const names: Record<string, string> = {};
			for (const side of ["LeftEye_Luzi", "RightEye_Luzi"]) Object.assign(names, { [`${side}Jade1`]: "Eyeball", [`${side}Jade2`]: "Retina", [`${side}Jade3`]: "Eyepupil" });
			vi.stubGlobal("TextPrefetchFile", () => ({ getOptional: (key: string) => names[key] }));
			const v = eyesWithOver(["#222222", "#00aa00", "#ff0000"], ["1", "2", "3"]);
			expect(v.description).toBe("Eyes (green iris #00aa00, red pupil #ff0000, black sclera #222222)");
			expect(v.tags).toContain("green eyes, red pupils, black sclera");
		});

		it("knows the layers of Echo's own eyes, whose names only its colour picker has", () => {
			const v = eyesWithOver(["#A2928E", "#1C1C1C", "#FFFFFF", "#BEBEBE", "#111"], ["1", "2", "3", "4", "5"], "眼睛9");
			expect(v.description).toBe("Eyes (white iris #ffffff, black sclera #1c1c1c)");
			expect(v.tags).toContain("white eyes, black sclera");
		});

		it("finds the base slot an '(Over)' group stands in for by what it hides", () => {
			const C = makeCharacter();
			wearing(C, group("Eyes", "Left eye", false), "Eyes15", ["Default", "#00aa00"], [layer("1", 0), layer("2", 1)]);
			wearing(C, group("Eyes2", "Right eye", false), "Eyes15", ["Default", "#00aa00"], [layer("1", 0), layer("2", 1)]);
			vi.mocked(CharacterAppearanceVisible).mockImplementation((_, __, g) => g !== "Eyes2");
			// Echo's "Left Eye (Over)" hides "Eyes2", whatever the base is called
			wearing(C, Object.assign(group("LeftEye_Luzi", `${MARK}Left Eye (Over)`), { Hide: ["Eyes2"] }), "眼睛9", ["#A2928E", "#1C1C1C", "#FFFFFF"], [layer("1", 0), layer("2", 1), layer("3", 2)]);
			expect(promptValues(C as unknown as Character).description).toBe("Left eye (green iris #00aa00); Right eye (white iris #ffffff, black sclera #1c1c1c)");
		});

		it("doesn't guess which colour is which where the layers can't be told apart", () => {
			const v = eyesWithOver(["#222222", "#00aa00", "#ff0000"], ["1", "2", "3"]);
			expect(v.description).toBe("Eyes (colours black #222222, green #00aa00, red #ff0000)");
			expect(v.description).not.toMatch(/Jade|\u{1F354}/u);
			expect(v.tags).not.toMatch(/eyes|iris|pupil/);
		});

		it("takes only the colours of layers that are drawn", () => {
			const C = makeCharacter();
			wearing(C, group("Garters", "Garters"), "ComboBelt", ["#171717", "#A0A0A0", "#808080"], [layer("Belt", 0), layer("Detail", 1), layer("Chain", 2)], [1, 0, 0]);
			wearing(C, group("Socks", "Socks"), "Net", ["#351c1c", "#202020"], [layer("a", 0), layer("b", 1)], [0, 1], "Net Socks");
			const v = promptValues(C as unknown as Character);
			expect(v.description).toContain("Garters: ComboBelt (black)");
			expect(v.description).toContain("Net Socks (black)");
			expect(v.description).not.toMatch(/grey|red/);
		});

		it("keeps the side in a slot's name, without the mark or an extra layer's number", () => {
			const C = makeCharacter();
			wearing(C, group("HandAccessoryLeft", "Hand Accessory (Left)"), "Claws", ["#161616"]);
			wearing(C, group("Cloth_Luzi", `${MARK}Cloth 2`), "Qipao", ["#000000"], [], undefined, "Long Qipao");
			wearing(C, group("SuitLower", "Suit (Lower)"), "Stocking", ["#111111"]);
			const v = promptValues(C as unknown as Character);
			expect(v.description).toContain("Left Hand Accessory: Claws (black)");
			expect(v.description).toContain("Cloth: Long Qipao (black)");
			expect(v.description).toContain("Suit Lower: Stocking (black)");
			expect(v.description).not.toContain(MARK);
		});

		it("an '(Over)' hair replaces the base hair, and a '(Stack)' one is added to it, both as hair", () => {
			const C = makeCharacter();
			wearing(C, group("HairFront", "Front Hair", false), "HairFront2", ["#EDEDED"]);
			wearing(C, group("front_over", `${MARK}Front Hair (Over)`), "Front46", ["#343434"], [], undefined, "Front Hair 46");
			wearing(C, group("front_stack", `${MARK}Front Hair (Stack)`), "Front68", ["#C6C6C6"], [], undefined, "Front Hair 68");
			const v = promptValues(C as unknown as Character);
			expect(v.description).toBe("Front Hair (black #343434); Front Hair (silver #c6c6c6)");
			expect(v.tags).toContain("black hair, silver hair");
		});
	});

	it("gives the code of hair, lips and skin in the description, but not in tags", () => {
		const C = makeCharacter();
		wear(C, Object.assign(makeItem(makeAsset(makeGroup({ Name: "HairFront", Category: "Appearance", AllowNone: false, Description: "Front hair" } as never), { Name: "Style 3" })), { Color: ["#F2D16B"] }));
		wear(C, Object.assign(makeItem(makeAsset(makeGroup({ Name: "BodyUpper", Category: "Appearance", AllowNone: false } as never), { Name: "Medium" })), { Color: "#F1D3C2" }));
		const v = promptValues(C as unknown as Character);
		expect(v.description).toBe("fair skin (#f1d3c2); Front hair (blonde #f2d16b)");
		expect(v.tags).not.toContain("#");
	});

	it("says how an item is tied and where", () => {
		vi.stubGlobal("TypedItemDataLookup", { ItemArmsHempRope: { name: "typed", options: [{ Name: "WristTie" }, { Name: "BoxTie" }] } });
		const C = put(makeCharacter(), "ItemArms", "HempRope", { Property: { TypeRecord: { typed: 1 } } });
		const values = promptValues(C as unknown as Character);
		expect(values.description).toBe("HempRope (box tie, on arms)");
		expect(values.tags).toBe("mature female, bondage, restrained, standing, rope, bound arms, box tie");
	});

	it("calls the glitter item's freckle styles freckles, and its other styles glitter", () => {
		vi.stubGlobal("TypedItemDataLookup", { ClothAccessoryGlitter: { name: "typed", options: [{ Name: "Freckles" }, { Name: "MidFrecklesSmall" }, { Name: "SplitFreckles" }, { Name: "StarsBoth" }] } });
		const glitter = (type: number) => promptValues(put(makeCharacter(), "ClothAccessory", "Glitter", { Property: { TypeRecord: { typed: type } } }) as unknown as Character);
		expect(glitter(0).description).toBe("Freckles");
		expect(glitter(1).description).toBe("Freckles (across the nose, small)");
		expect(glitter(1).tags).toContain("freckles, across the nose, small");
		expect(glitter(2).description).toBe("Freckles (on the cheeks)");
		expect(glitter(0).tags).not.toMatch(/glitter/i);
		expect(glitter(3).description).toBe("Glitter (stars both)");
	});

	it("adds crafted text only when asked, without member numbers but with names, which descriptions use as words", () => {
		vi.stubGlobal("CraftingDescription", { Decode: (text: string) => text });
		addToRoom(makeCharacter({ MemberNumber: 4242, Name: "Alice", Nickname: "Alice" }));
		const C = put(makeCharacter(), "Cloth", "Dress", { Craft: { Name: "Alice's midnight gown", Description: "silver crosses, for 4242" } });
		expect(promptValues(C as unknown as Character).description).toBe("Dress");
		expect(promptValues(C as unknown as Character, true).description).toBe('Dress ("Alice\'s midnight gown: silver crosses, for")');
		// A nickname that is an ordinary word stays in the line it's part of.
		addToRoom(makeCharacter({ MemberNumber: 4343, Name: "Bob", Nickname: "poinsettia" }));
		const pendant = put(makeCharacter(), "Necklace", "Pendant", { Craft: { Name: "Pendant", Description: "garnet insets in a rose gold poinsettia" } });
		expect(promptValues(pendant as unknown as Character, true).description).toContain("garnet insets in a rose gold poinsettia");
	});

	it("says a collar's pendant hangs from the collar, so it isn't drawn as a necklace under it", () => {
		const worn = (name: string, description: string) => {
			const C = Object.assign(makeCharacter(), { GetPronouns: () => "SheHer" });
			wear(C, makeItem(makeAsset(makeGroup({ Name: "ItemNeckAccessories", Category: "Item", AllowNone: true, Description: "Collar" } as never), { Name: name, Description: description })));
			return promptValues(C as unknown as Character).description;
		};
		expect(worn("CollarRoseAmulet", "Rose Amulet")).toContain("Rose Amulet (on collar, hangs from a ring at the front of the collar, resting over the collar");
		expect(worn("CollarRoseAmulet", "Rose Amulet")).toContain("never a separate necklace or chain, never under the collar");
		expect(worn("CollarBow", "Bow")).toContain("fastened to the front of the collar, on top of it");
		expect(worn("CollarShockUnit", "Shock Unit")).toContain("fastened to the side of the collar, on top of it");
		expect(worn("CollarAutoShockUnit", "Automatic Shock Unit")).toContain("fastened to the side of the collar, on top of it");
		expect(worn("CollarShockUnit", "Shock Unit")).not.toContain("hangs");
		// Everything BC lists in the group is attached to the collar, whichever way it sits.
		const group = [["CollarAutoShockUnit", "Automatic Shock Unit"], ["CollarBell", "Bell"], ["CollarBow", "Bow"], ["CollarButterfly", "Butterfly Pendant"], ["CollarCowBell", "Cowbell"],
			["CollarFlower", "Flower"], ["CollarLapis", "Lapis Pendant"], ["CollarMoon", "Moon Pendant"], ["CollarNameTag", "Name Tag"], ["CollarNameTagLivestock", "Livestock Name Tag"],
			["CollarNameTagLover", "Lover Name Tag"], ["CollarNameTagOval", "Oval Name Tag"], ["CollarNameTagPet", "Pet Name Tag"], ["CollarPentagram", "Pentagram Pendant"],
			["CollarPupBone", "Pup Bone"], ["CollarRose", "Rose"], ["CollarRoseAmulet", "Rose Amulet"], ["CollarShockUnit", "Shock Unit"], ["CollarSun", "Sun Pendant"],
			["CustomCollarTag", "Custom Tag"], ["ElectronicTag", "Electronic Tag"], ["Key", "Key"]];
		for (const [name, description] of group) {
			expect(worn(name, description), name).toMatch(/of the collar.*never under the collar/);
			expect(worn(name, description), name).not.toMatch(/ necklace\)/);
		}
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

	it("suggests a stance for each dominance range, picked at random, where nothing holds the body", () => {
		const values = (Value: number, extra: Record<string, unknown> = {}) => promptValues(
			Object.assign(makeCharacter({ Reputation: [{ Type: "Dominant", Value }] } as never), extra) as unknown as Character);
		const bands: [number, "dominant" | "confident" | "neutral" | "yielding" | "submissive"][] = [[90, "dominant"], [40, "confident"], [0, "neutral"], [-40, "yielding"], [-90, "submissive"]];
		for (const [value, band] of bands) {
			// With nothing to put a hand in, the pocket ones don't come up.
			const open = STANCES[band].filter(s => !s.pockets);
			expect(open.length).toBeGreaterThanOrEqual(6);
			// Each of the range's stances comes up, and none of another range's.
			const seen = new Set<string>();
			for (let i = 0; i < open.length; i++) {
				vi.spyOn(Math, "random").mockReturnValue(i / open.length);
				const v = values(value);
				const stance = open[i];
				expect(v.attitude).toContain(`; pose: ${stance.words}`);
				expect(v.mood).toContain(stance.tags);
				seen.add(stance.words);
			}
			expect(seen.size).toBe(open.length);
			vi.restoreAllMocks();
		}
		// Trousers, jeans, shorts and jackets have pockets, so a hand in one is possible. A skirt, dress or leggings has none.
		const dressedIn = (slot: string, name: string, Value: number) => promptValues(
			put(makeCharacter({ Reputation: [{ Type: "Dominant", Value }] } as never), slot, name) as unknown as Character);
		for (const [value, band] of [[40, "confident"], [0, "neutral"]] as const) {
			const pocket = STANCES[band].findIndex(s => s.pockets);
			expect(pocket).toBeGreaterThan(-1);
			vi.spyOn(Math, "random").mockReturnValue(pocket / STANCES[band].length);
			expect(dressedIn("ClothLower", "Jeans1", value).mood).toContain("hand in pocket");
			expect(dressedIn("ClothOuter", "LeatherJacket", value).mood).toContain("hand in pocket");
			expect(dressedIn("ClothLower", "PencilSkirt", value).mood).not.toContain("pocket");
			expect(dressedIn("ClothLower", "YogaPants", value).mood).not.toContain("pocket");
			expect(dressedIn("Cloth", "SummerDress", value).mood).not.toContain("pocket");
			vi.restoreAllMocks();
		}
		// Held in place by a pose, a restraint or a pet's, there's nothing to suggest.
		const kneeling = values(90, { DrawPose: ["Kneel"], ActivePose: [] });
		expect(kneeling.attitude).not.toContain(";");
		expect(kneeling.mood).not.toContain("hand on hip");
		// Every stance is safe in a selfie, whose other hand has the phone, and none names anyone else or is explicit.
		for (const stance of Object.values(STANCES).flat())
			expect(stance.words).not.toMatch(/both hands|two hands|\bhands\b|phone|camera in/i);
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
	const alice = (allowance?: string, extra: Record<string, unknown> = {}, lists: Record<string, unknown> = {}) => addToRoom(makeCharacter({
		MemberNumber: 2, Nickname: "Alice", LSCG: { PhotoArtModule: allowance ? { enabled: false, allowance, ...lists } : undefined }, ...extra,
	} as never)) as unknown as Character;

	it("yourself, always", () => {
		expect(canSendPhotoOf(player() as unknown as Character)).toBe(true);
	});

	it("no one without LSCG, without the setting, or set to Nobody", () => {
		expect(canSendPhotoOf(addToRoom(makeCharacter({ MemberNumber: 3 })) as unknown as Character)).toBe(false);
		expect(canSendPhotoOf(alice())).toBe(false);
		expect(canSendPhotoOf(alice("Nobody"))).toBe(false);
	});

	it("anyone, without asking, from a local development build", () => {
		vi.stubGlobal("LSCG_DEV", true); // undone after each test
		const friendsOnly = alice("Whitelist", {}, { friends: true });
		for (const C of [addToRoom(makeCharacter({ MemberNumber: 3 })) as unknown as Character, alice(), alice("Nobody"), friendsOnly])
			expect(canSendPhotoOf(C)).toBe(true);
		expect(photoAccessPending(friendsOnly)).toBe(false);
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

	it("takes the other remote access levels", () => {
		expect(canSendPhotoOf(alice("Owner"))).toBe(false);
		expect(canSendPhotoOf(alice("Owner", { OwnerMemberNumber: 1 }))).toBe(true);
		expect(canSendPhotoOf(alice("PublicExceptBlacklist"))).toBe(true);
		expect(canSendPhotoOf(alice("PublicExceptBlacklist", { BlackList: [1] }))).toBe(false);
		// Unknown to this version: nobody. "Friends" is never stored as a level (see below), so sent that way it's unknown too.
		expect(canSendPhotoOf(alice("Friends"))).toBe(false);
		expect(canSendPhotoOf(alice("Everyone"))).toBe(false);
	});

	it("lets in their allowed members whatever the level, and never their blocked ones, their owner included", () => {
		expect(canSendPhotoOf(alice("Nobody", {}, { allowMembers: "5, 1" }))).toBe(true);
		vi.mocked(ServerChatRoomGetAllowItem).mockReturnValueOnce(false);
		expect(canSendPhotoOf(alice("Nobody", {}, { allowMembers: "1" }))).toBe(true);
		expect(canSendPhotoOf(alice("Public", {}, { blockMembers: "1" }))).toBe(false);
		expect(canSendPhotoOf(alice("Owner", { OwnerMemberNumber: 1 }, { blockMembers: "1" }))).toBe(false);
		expect(canSendPhotoOf(alice("Public", {}, { allowMembers: "1", blockMembers: "1" }))).toBe(false);
		// What came from their client is read as numbers only.
		expect(canSendPhotoOf(alice("Nobody", {}, { allowMembers: ["1"] }))).toBe(false);
		expect(canSendPhotoOf(alice("Nobody", {}, { allowMembers: "abc, 10" }))).toBe(false);
	});

	describe("friends, which only their own game can check", () => {
		const answer = (allowed: unknown) => ({ command: { name: "photo-access-response", args: [{ name: "allowed", value: allowed }] } }) as unknown as LSCGMessageModel;
		const asked = () => sent.hidden().filter(m => m.command?.name === "photo-access");
		const replies = () => sent.hidden().filter(m => m.command?.name === "photo-access-response");
		afterEach(() => forgetPhotoAccess());

		it("is stored so that older versions, which can't ask, let in only the owner, lovers and whitelist", () => {
			const s: { allowance?: never; friends?: boolean } = {};
			choosePhotoLevel(s, "Friends");
			expect(s).toEqual({ allowance: "Whitelist", friends: true });
			expect(photoLevelChosen(s)).toBe("Friends");
			choosePhotoLevel(s, "Lovers");
			expect(s).toEqual({ allowance: "Lovers", friends: undefined });
			// The flag means nothing with any other level.
			expect(photoLevelChosen({ allowance: "Lovers", friends: true })).toBe("Lovers");
		});

		it("asks their game once, and goes by its answer until what they've shared changes", async () => {
			const A = alice("Whitelist", {}, { friends: true });
			expect(canSendPhotoOf(A)).toBe(false);
			expect(photoAccessPending(A)).toBe(true);
			const first = settlePhotoAccess(A);
			const again = settlePhotoAccess(A);
			expect(asked().map(m => m.target)).toEqual([2]);
			// An answer from someone who wasn't asked, or that isn't a yes or no, changes nothing.
			photos.IncomingAccessAnswer(3, answer(true));
			photos.IncomingAccessAnswer(2, answer("yes"));
			expect(photoAccessPending(A)).toBe(true);
			photos.IncomingAccessAnswer(2, answer(true));
			expect(await first).toBe(true);
			expect(await again).toBe(true);
			expect(canSendPhotoOf(A)).toBe(true);
			expect(photoAccessPending(A)).toBe(false);
			(A as unknown as { LSCG: { PhotoArtModule: Record<string, unknown> } }).LSCG.PhotoArtModule.blockMembers = "9";
			expect(photoAccessPending(A)).toBe(true);
			expect(canSendPhotoOf(A)).toBe(false);
		});

		it("takes no answer in time as no, for a while", async () => {
			vi.useFakeTimers();
			onTestFinished(() => { vi.useRealTimers(); });
			const A = alice("Whitelist", {}, { friends: true });
			const waiting = settlePhotoAccess(A);
			vi.advanceTimersByTime(ASK_TIMEOUT_MS + 1);
			expect(await waiting).toBe(false);
			expect(photoAccessPending(A)).toBe(false);
			expect(canSendPhotoOf(A)).toBe(false);
			photos.IncomingAccessAnswer(2, answer(true)); // too late
			expect(canSendPhotoOf(A)).toBe(false);
		});

		it("doesn't ask where their lists, level or item permission already say", () => {
			expect(canSendPhotoOf(alice("Whitelist", { WhiteList: [1] }, { friends: true }))).toBe(true);
			expect(photoAccessPending(alice("Whitelist", {}, { friends: true, blockMembers: "1" }))).toBe(false);
			vi.mocked(ServerChatRoomGetAllowItem).mockReturnValueOnce(false);
			expect(photoAccessPending(alice("Whitelist", {}, { friends: true }))).toBe(false);
			expect(asked()).toEqual([]);
		});

		it("answers for you by your own settings, your friend list included, once a second to each", () => {
			choosePhotoLevel(photos.settings, "Friends");
			player().FriendList = [2];
			addToRoom(makeCharacter({ MemberNumber: 2 }));
			addToRoom(makeCharacter({ MemberNumber: 3 }));
			photos.IncomingAccessRequest(2);
			photos.IncomingAccessRequest(3);
			photos.IncomingAccessRequest(2); // straight away again: not answered
			expect(replies().map(m => [m.target, m.command!.args[0].value])).toEqual([[2, true], [3, false]]);
			photos.settings.blockMembers = "2";
			vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2000);
			photos.IncomingAccessRequest(2);
			expect(replies().at(-1)!.command!.args[0].value).toBe(false);
		});
	});

	it("shares only the permission and your lists with the room", () => {
		photos.settings.allowance = "Lovers";
		photos.settings.allowMembers = "5";
		photos.settings.promptTemplate = "private words";
		expect(core.publicSettings.PhotoArtModule).toEqual({ enabled: false, allowance: "Lovers", allowMembers: "5" });
	});
});

describe("sending", () => {
	beforeEach(() => {
		setBackendValue("openai", "key", "sk-test");
		photos.settings.enabled = true;
		photos.settings.backend = "openai";
	});

	it("keeps keys out of the account's settings", () => {
		expect(JSON.stringify(player().LSCG)).not.toContain("sk-test");
		expect(backendConfig("openai").key).toBe("sk-test");
	});

	it("lets any backend be set to exposed, but every one starts careful", () => {
		expect(contentLimit("gemini")).toBe(ContentLevel.Clothed);
		expect(contentLimit("openai")).toBe(ContentLevel.Clothed);
		setBackendValue("gemini", "limit", ContentLevel.Exposed);
		setBackendValue("openai", "limit", ContentLevel.Exposed);
		expect(contentLimit("gemini")).toBe(ContentLevel.Exposed);
		expect(contentLimit("openai")).toBe(ContentLevel.Exposed);
	});

	it("makes no request for a photo over the limit", async () => {
		await expect(photos.delivery.send(job({ level: ContentLevel.Restrained }), "openai")).rejects.toThrow("over the limit");
		put(player(), "ItemArms", "HempRope");
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(document.body.textContent).toContain("Not sent to OpenAI");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("waits for the Send button when asked to confirm", async () => {
		fetchMock.mockResolvedValue(json({ data: [{ b64_json: "aGVsbG8=" }] }));
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(tool("Make a rendering").textContent).toBe("1"); // one waiting to be sent
		sendTicked("Send to OpenAI");
		await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(1));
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
		sendTicked("Send to OpenAI");
		await vi.waitFor(() => expect(document.body.textContent).toContain("doesn't allow photos of them"));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("always asks before sending to NovelAI, with its own tags", () => {
		setBackendValue("novelai", "key", "pst-test");
		photos.settings.backend = "novelai";
		photos.settings.confirm = false;
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(openMenu("Make a rendering").textContent).toContain("Always asks first");
		expect(menuOf()!.querySelector<HTMLButtonElement>(".lscg-photo-send")!.textContent).toBe("Send to NovelAI");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	describe("to more than one backend", () => {
		const answer = async (url: unknown) => String(url).includes("generateContent")
			? json({ candidates: [{ content: { parts: [{ inlineData: { data: "aGVsbG8=", mimeType: "image/png" } }] } }] })
			: json({ data: [{ b64_json: "aGVsbG8=" }] });
		const sentTo = () => fetchMock.mock.calls.map(c => String(c[0]));

		beforeEach(() => {
			setBackendValue("gemini", "key", "g-test");
			setBackendValue("openai", "limit", ContentLevel.Exposed);
			setBackendValue("gemini", "limit", ContentLevel.Restrained);
			photos.settings.alsoSend = ["gemini"];
			fetchMock.mockImplementation(answer);
		});

		it("waits, then sends to just the ones ticked", async () => {
			photos.OnPhoto(player() as unknown as Character, PNG);
			expect(fetchMock).not.toHaveBeenCalled();
			expect(tool("Make a rendering").textContent).toBe("2");
			openMenu("Make a rendering");
			expect(menuOf()!.querySelector(".lscg-photo-send")!.textContent).toBe("Send to 2 backends");
			tickOf("OpenAI").click(); // not this one
			sendTicked("Send to Google Gemini");
			await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(1));
			expect(sentTo()).toHaveLength(1);
			expect(document.body.textContent).not.toContain("Sent to"); // the picture's there, and says where it's from on hover
			expect(flyout().querySelector<HTMLElement>('.lscg-photo-thumb[aria-label="Rendering"]')!.title).toBe("Rendering: from Google Gemini");
			expect(sentTo()[0]).toContain("generateContent");
			// OpenAI stays as it was left, unticked, and Gemini can be asked for another.
			expect(photoPanel.current!.makes!.map(m => [m.id, m.checked])).toEqual([["openai", false], ["gemini", false]]);
		});

		it("keeps the backends ticked and the pose picked whichever of them is changed", () => {
			photos.OnPhoto(player() as unknown as Character, PNG, undefined, "feet");
			const pose = () => openMenu("Make a rendering").querySelector<HTMLSelectElement>('select[aria-label="Pose"]')!;
			expect(pose().options.length).toBeGreaterThan(2);
			tickOf("OpenAI").click(); // off, and Gemini stays on
			pose().value = "1";
			pose().dispatchEvent(new Event("change", { bubbles: true }));
			expect(pose().value).toBe("1");
			expect(tickOf("OpenAI").checked).toBe(false);
			expect(tickOf("Google Gemini").checked).toBe(true);
			expect(menuOf()!.querySelector(".lscg-photo-send")!.textContent).toBe("Send to Google Gemini");
			// The other way: ticking leaves the pose where it was.
			tickOf("OpenAI").click();
			expect(pose().value).toBe("1");
			pose().value = "2";
			pose().dispatchEvent(new Event("change", { bubbles: true }));
			expect(tickOf("OpenAI").checked).toBe(true);
			expect(tickOf("Google Gemini").checked).toBe(true);
		});

		it("sends to all at once, holding a place for each until it comes back", async () => {
			const gates = new Map<string, { url: string; answer: (r: Response) => void }>();
			fetchMock.mockImplementation(url => new Promise<Response>(resolve => {
				gates.set(String(url).includes("generateContent") ? "gemini" : "openai", { url: String(url), answer: resolve });
			}));
			photos.OnPhoto(player() as unknown as Character, PNG);
			sendTicked("Send to 2 backends");
			// Both asked, neither answered: the second didn't wait for the first.
			await vi.waitFor(() => expect(gates.size).toBe(2));
			const places = () => Array.from(flyout().querySelectorAll<HTMLElement>(".lscg-photo-pending")).map(p => p.getAttribute("aria-label"));
			expect(places()).toEqual(["Waiting for OpenAI", "Waiting for Google Gemini"]);
			expect(photoPanel.current!.renders).toHaveLength(0);
			// While they're on their way they can't be asked again, and the ticks are cleared.
			expect(openMenu("Make a rendering").querySelectorAll(".lscg-photo-check[aria-disabled='true']")).toHaveLength(2);
			expect(menuOf()!.textContent).toContain("Making one now");
			// The faster one lands in its own place, and the other's stays held.
			gates.get("gemini")!.answer(await answer(gates.get("gemini")!.url));
			await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(1));
			expect(places()).toEqual(["Waiting for OpenAI"]);
			expect(photoPanel.current!.renders[0].from).toBe("Google Gemini");
			// It sits after the place held for OpenAI, which is listed first, not ahead of it for having been quicker.
			const strip = () => Array.from(flyout().querySelectorAll(".lscg-photo-strip > *")).map(el => el.getAttribute("aria-label")).filter(label => label !== "Make another rendering");
			expect(strip()).toEqual(["Photo", "Waiting for OpenAI", "Rendering"]);
			gates.get("openai")!.answer(await answer(gates.get("openai")!.url));
			await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(2));
			expect(places()).toEqual([]);
			expect(photoPanel.current!.renders.map(r => r.from)).toEqual(["OpenAI", "Google Gemini"]);
			expect(strip()).toEqual(["Photo", "Rendering 1", "Rendering 2"]);
			expect(openMenu("Make a rendering").querySelectorAll(".lscg-photo-check[aria-disabled='true']")).toHaveLength(0);
		});

		it("lets the others land when one fails, and frees the failed one to try again", async () => {
			let fail!: (r: Response) => void;
			fetchMock.mockImplementation(url => String(url).includes("generateContent")
				? new Promise<Response>(resolve => { fail = resolve; })
				: answer(url));
			photos.OnPhoto(player() as unknown as Character, PNG);
			sendTicked("Send to 2 backends");
			await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(1)); // OpenAI came back while Gemini is still out
			expect(flyout().querySelectorAll(".lscg-photo-pending")).toHaveLength(1);
			fail(json({}, 500));
			await vi.waitFor(() => expect(photoPanel.current!.note).toContain("Photolab:"));
			expect(flyout().querySelectorAll(".lscg-photo-pending")).toHaveLength(0);
			expect(photoPanel.current!.makes!.map(m => [m.id, m.checked, !!m.disabled])).toEqual([["openai", false, false], ["gemini", true, false]]);
		});

		it("sends to every one ticked", async () => {
			photos.OnPhoto(player() as unknown as Character, PNG);
			sendTicked("Send to 2 backends");
			await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(2));
			expect(photoPanel.current!.renders.map(r => r.from)).toEqual(["OpenAI", "Google Gemini"]);
			expect([1, 2].map(n => flyout().querySelector<HTMLElement>(`.lscg-photo-thumb[aria-label="Rendering ${n}"]`)!.title)).toEqual(["Rendering 1: from OpenAI", "Rendering 2: from Google Gemini"]);
			// Each keeps the photo's own title.
			expect(photoPanel.current!.renders.map(r => r.title)).toEqual([photoPanel.current!.title, photoPanel.current!.title]);
			expect(photoPanel.current!.note).toBe("");
			expect(sentTo().filter(u => u.includes("generateContent"))).toHaveLength(1);
			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(photoPanel.current!.makes!.every(m => !m.checked)).toBe(true); // nothing waiting, though each can be asked for again
		});

		it("sends straight to all of them when not asked to confirm", async () => {
			photos.settings.confirm = false;
			photos.OnPhoto(player() as unknown as Character, PNG);
			await vi.waitFor(() => expect(photoPanel.current!.renders).toHaveLength(2));
			expect(fetchMock).toHaveBeenCalledTimes(2);
		});

		it("keeps a failure to itself, leaves it ticked to try again, and still sends the others", async () => {
			fetchMock.mockImplementation(async url => String(url).includes("generateContent") ? json({}, 500) : answer(url));
			photos.OnPhoto(player() as unknown as Character, PNG);
			sendTicked("Send to 2 backends");
			await vi.waitFor(() => expect(photoPanel.current!.note).toContain("Photolab:"));
			expect(photoPanel.current!.note).not.toContain("Sent to OpenAI");
			expect(photoPanel.current!.renders).toHaveLength(1);
			expect(photoPanel.current!.makes!.map(m => [m.id, m.checked])).toEqual([["openai", false], ["gemini", true]]);
		});

		it("greys out one that's over its limit or not set up, with why, and sends to the rest", () => {
			setBackendValue("gemini", "limit", ContentLevel.Clothed);
			put(player(), "ItemArms", "HempRope");
			setBackendValue("openai", "limit", ContentLevel.Restrained);
			setBackendValue("pixai", "key", "");
			photos.settings.alsoSend = ["gemini", "pixai"];
			photos.OnPhoto(player() as unknown as Character, PNG);
			const note = photoPanel.current!.note;
			expect(note).toContain("Not sent to Google Gemini: over its limit");
			expect(note).toContain("Not sent to PixAI: it isn't set up");
			expect(note).toContain("Not sent yet");
			const rows = photoPanel.current!.makes!;
			expect(rows.map(m => [m.id, m.checked, !!m.disabled])).toEqual([["openai", true, false], ["gemini", false, true], ["pixai", false, true]]);
			expect(rows[1].note).toContain("over its limit of");
			expect(rows[2].note).toContain("isn't set up");
			openMenu("Make a rendering");
			expect(menuOf()!.querySelector<HTMLInputElement>(".lscg-photo-check[aria-disabled='true'] input")!.disabled).toBe(true);
			expect(menuOf()!.querySelector(".lscg-photo-send")!.textContent).toBe("Send to OpenAI");
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it("lists none but the backends there are, by name", () => {
			photos.settings.backend = "constructor" as never;
			photos.settings.alsoSend = ["toString", "__proto__", "openai"] as never;
			expect(backendList(photos.settings)).toEqual(["manual", "openai"]);
			addBackend(photos.settings, "hasOwnProperty" as never);
			expect(backendList(photos.settings)).toEqual(["manual", "openai"]);
		});

		it("counts the chosen backend once, whatever's listed", () => {
			photos.settings.alsoSend = ["openai", "gemini", "gemini"];
			photos.OnPhoto(player() as unknown as Character, PNG);
			expect(photoPanel.current!.makes!.map(m => m.id)).toEqual(["openai", "gemini"]);
		});
	});

	describe("the list of backends", () => {
		const list = () => backendList(photos.settings);
		beforeEach(() => { photos.settings.backend = "manual"; photos.settings.alsoSend = []; });

		it("starts with just the main one, and reads accounts from before the list the same", () => {
			expect(list()).toEqual(["manual"]);
			photos.settings.backend = "openai";
			photos.settings.alsoSend = undefined;
			expect(list()).toEqual(["openai"]);
			photos.settings.alsoSend = ["gemini", "openai", "nonsense" as never, "gemini"];
			expect(list()).toEqual(["openai", "gemini"]);
		});

		it("adds to the end, once, and says what's left to add", () => {
			photos.settings.backend = "openai";
			addBackend(photos.settings, "gemini");
			addBackend(photos.settings, "pixai");
			addBackend(photos.settings, "gemini");
			addBackend(photos.settings, "openai");
			expect(list()).toEqual(["openai", "gemini", "pixai"]);
			expect(unlisted(photos.settings)).not.toContain("gemini");
			expect(unlisted(photos.settings)).toContain("novelai");
		});

		it("makes another the main one, keeping the old main in the list", () => {
			photos.settings.backend = "openai";
			photos.settings.alsoSend = ["gemini", "pixai"];
			makeMain(photos.settings, "pixai");
			expect(list()).toEqual(["pixai", "openai", "gemini"]);
			expect(photos.settings.backend).toBe("pixai");
		});

		it("puts them in the order given, the first being the main one, and keeps any left out", () => {
			photos.settings.backend = "openai";
			photos.settings.alsoSend = ["gemini", "pixai"];
			reorderBackends(photos.settings, ["pixai", "openai", "gemini"]);
			expect(list()).toEqual(["pixai", "openai", "gemini"]);
			expect(photos.settings.backend).toBe("pixai");
			expect(photos.settings.alsoSend).toEqual(["openai", "gemini"]);
			reorderBackends(photos.settings, ["gemini", "novelai"]); // one that isn't listed is ignored, and what's left out follows
			expect(list()).toEqual(["gemini", "pixai", "openai"]);
		});

		it("removes one, passes on the main one if it was that, and keeps the last", () => {
			photos.settings.backend = "openai";
			photos.settings.alsoSend = ["gemini", "pixai"];
			removeBackend(photos.settings, "gemini");
			expect(list()).toEqual(["openai", "pixai"]);
			removeBackend(photos.settings, "openai");
			expect(list()).toEqual(["pixai"]);
			expect(photos.settings.backend).toBe("pixai");
			removeBackend(photos.settings, "pixai");
			expect(list()).toEqual(["pixai"]);
		});

		describe("on the settings screen", () => {
			let page: GuiPhotoArt;
			const host = () => document.getElementById("lscg-photolab-settings")!;
			const backendsTab = () => Array.from(host().querySelectorAll<HTMLElement>(".lscg-kit-panel")).find(p => p.querySelector(".lscg-photo-backends"))!;
			const summaries = () => Array.from(backendsTab().querySelectorAll(".lscg-photo-backends > details > summary")).map(s => s.textContent);
			const press = (scope: ParentNode, label: string) =>
				Array.from(scope.querySelectorAll("button")).find(b => b.textContent === label)!.click();

			beforeEach(() => {
				HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
				HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
				Object.assign(globalThis, { MainCanvas: { canvas: document.createElement("canvas") }, CommonGetFontName: () => "arial" });
				page = new GuiPhotoArt(photos);
				page.Load();
			});
			afterEach(() => { page.Unload(); document.body.replaceChildren(); });

			it("shows only the backends in the list, main first, and adds from a popup", () => {
				expect(summaries()).toEqual(["Manual hand-off (main)"]);
				press(backendsTab(), "Add…");
				const dialog = host().querySelector("dialog")!;
				expect(dialog.textContent).not.toContain("Manual hand-off");
				press(dialog, "Google Gemini"); // its key isn't set
				expect(summaries()).toEqual(["Manual hand-off (main)", "Google Gemini - not set up yet"]);
				expect(photos.settings.alsoSend).toEqual(["gemini"]);
				expect(host().querySelector("dialog")).toBeNull(); // it closed
			});

			it("puts them in order with the handle's keys, or by dragging a row to another's place", () => {
				addBackend(photos.settings, "openai");
				addBackend(photos.settings, "gemini");
				page.Unload();
				page.Load();
				const names = () => summaries().map(text => text.replace(" - not set up yet", ""));
				const rows = () => Array.from(backendsTab().querySelectorAll<HTMLElement>(".lscg-photo-backends > details"));
				const grip = (at: number) => rows()[at].querySelector<HTMLButtonElement>(".lscg-photo-grip")!;
				expect(names()).toEqual(["Manual hand-off (main)", "OpenAI", "Google Gemini"]);
				grip(2).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
				expect(names()).toEqual(["Manual hand-off (main)", "Google Gemini", "OpenAI"]);
				grip(1).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
				expect(names()).toEqual(["Google Gemini (main)", "Manual hand-off", "OpenAI"]); // the first is the main one
				expect(photos.settings.backend).toBe("gemini");
				grip(0).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); // nowhere to go
				expect(names()[0]).toBe("Google Gemini (main)");
				// Dragging: the pointer below the top half of a row puts it after, above puts it before.
				const list = backendsTab().querySelector<HTMLElement>(".lscg-photo-backends")!;
				rows().forEach((row, i) => { row.getBoundingClientRect = () => ({ top: i * 100, height: 100, bottom: i * 100 + 100 } as DOMRect); });
				const drag = (from: number, y: number) => {
					rows()[from].dispatchEvent(new Event("dragstart", { bubbles: true }));
					list.dispatchEvent(Object.assign(new Event("dragover", { bubbles: true, cancelable: true }), { clientY: y }));
					list.dispatchEvent(Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { clientY: y }));
					rows()[from]?.dispatchEvent(new Event("dragend", { bubbles: true }));
				};
				drag(2, 20); // OpenAI to above the first row
				expect(names()).toEqual(["OpenAI (main)", "Google Gemini", "Manual hand-off"]);
				drag(0, 500); // below the last
				expect(names()).toEqual(["Google Gemini (main)", "Manual hand-off", "OpenAI"]);
				expect(list.querySelector(".lscg-photo-drop-before, .lscg-photo-drop-end")).toBeNull();
			});

			it("tries a backend out from its own row, each in a popup: its prompt, and a selfie sent to it", async () => {
				addBackend(photos.settings, "openai");
				page.Unload();
				page.Load();
				const row = (at: number) => backendsTab().querySelectorAll<HTMLElement>(".lscg-photo-backends > details")[at];
				// Nothing for them on the tab itself any more.
				const outside = Array.from(backendsTab().children).filter(c => !c.matches(".lscg-photo-backends"));
				expect(outside.some(c => /Test with a selfie|Preview the prompt/.test(c.textContent ?? ""))).toBe(false);
				// The manual hand-off sends nothing itself, so it has no selfie to test, but its prompt can be previewed.
				expect(Array.from(row(0).querySelectorAll("button")).filter(b => b.textContent === "Test…" && !b.closest("[hidden]"))).toHaveLength(0);
				press(row(0), "Preview…");
				const handoff = host().querySelector<HTMLTextAreaElement>("dialog textarea")!;
				expect(handoff.value).toContain("Backend: Manual hand-off");
				press(host().querySelector("dialog")!, "Done");
				// The second shows its own prompt, not the main one's.
				press(row(1), "Preview…");
				expect(host().querySelector<HTMLTextAreaElement>("dialog textarea")!.value).toContain("Backend: OpenAI");
				press(host().querySelector("dialog")!, "Done");
				// And sends its own selfie.
				const test = vi.spyOn(photos, "TestSelfie").mockResolvedValue(null);
				press(row(1), "Test…");
				press(host().querySelector("dialog")!, "Send a selfie");
				await vi.waitFor(() => expect(host().querySelector("dialog")!.textContent).toContain("Sent."));
				expect(test).toHaveBeenCalledWith("openai");
				test.mockRestore();
			});

			it("says on the backend tab when a change couldn't be kept because the browser's storage is full", () => {
				addBackend(photos.settings, "openai");
				page.Unload();
				page.Load();
				const keyBox = () => Array.from(backendsTab().querySelectorAll<HTMLInputElement>(".lscg-photo-backends > details input[type=password]"))[0];
				expect(host().textContent).not.toContain("Browser storage is full");
				const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("exceeded the quota", "QuotaExceededError"); });
				vi.spyOn(console, "warn").mockImplementation(() => undefined);
				keyBox().value = "sk-new";
				keyBox().dispatchEvent(new Event("change", { bubbles: true }));
				expect(host().textContent).toContain("Browser storage is full");
				expect(host().textContent).toContain("can't be kept");
				expect(backendConfig("openai").key).not.toBe("sk-new");
				// Once there's room again, the next change is kept, and the warning goes.
				full.mockRestore();
				keyBox().value = "sk-new";
				keyBox().dispatchEvent(new Event("change", { bubbles: true }));
				expect(host().textContent).not.toContain("Browser storage is full");
				expect(backendConfig("openai").key).toBe("sk-new");
				vi.restoreAllMocks();
			});

			it("makes one the main one, or removes it, from inside its row", () => {
				addBackend(photos.settings, "openai");
				page.Unload();
				page.Load();
				const row = () => backendsTab().querySelectorAll<HTMLElement>(".lscg-photo-backends > details")[1];
				press(row(), "Make main");
				expect(summaries()).toEqual(["OpenAI (main)", "Manual hand-off"]);
				press(row(), "Remove");
				expect(summaries()).toEqual(["OpenAI (main)"]);
				expect(photos.settings.backend).toBe("openai");
			});
		});
	});

	it("adds what's in the photo to a prompt you wrote, unless it places it or you turn that off", async () => {
		fetchMock.mockImplementation(async () => json({ data: [{ b64_json: "aGVsbG8=" }] }));
		const sentPrompt = async (template: string) => {
			photos.settings.promptTemplate = template;
			await photos.delivery.send(job(), "openai");
			return (fetchMock.mock.lastCall![1]!.body as FormData).get("prompt") as string;
		};
		expect(await sentPrompt("run my workflow")).toContain("\nCharacter, as seen in the reference (notes only: where they differ, the picture is right): shirt\nPosition: standing\nDemeanour: relaxed\nSetting: plain");
		expect(await sentPrompt("{{description}} {{pose}} {{attitude}} {{background}} {{pronouns}}")).not.toContain("From this photo");
		photos.settings.addDetails = false;
		expect(await sentPrompt("run my workflow")).toBe(`run my workflow\n${ONE_CHARACTER}\nThe character is an adult.`);
	});

	it("adds the long description for NovelAI only to carry crafted text", async () => {
		setBackendValue("novelai", "key", "pst-test");
		fetchMock.mockImplementation(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]) as BodyInit));
		const sentPrompt = async () => {
			await photos.delivery.send(job(), "novelai");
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
		await photos.delivery.send(job(), "openai");
		expect((fetchMock.mock.calls[0][1]!.body as FormData).get("prompt")).toBe(`draw shirt\n${ONE_CHARACTER}\nThe character is an adult.`);
	});

	it("won't send a prompt with a word for a child in it", async () => {
		for (const word of ["a young girl", "teenage", "loli", "child"]) {
			photos.settings.promptTemplate = `draw ${word}`;
			await expect(photos.delivery.send(job(), "openai"), word).rejects.toThrow("words for children");
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("never sends age-play or school-themed items anywhere", async () => {
		put(player(), "Panties", "Diapers1");
		photos.OnPhoto(player() as unknown as Character, PNG);
		expect(document.body.textContent).toContain("doesn't send photos with age-play");
		await expect(photos.delivery.send(job({ barred: "Diaper" }), "openai")).rejects.toThrow("age-play");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("pauses a backend after three refusals in a row", async () => {
		setBackendValue("openrouter", "key", "or-test");
		fetchMock.mockImplementation(async () => json({ error: { code: "moderation_blocked", message: "no" } }, 400));
		for (let i = 0; i < 3; i++) await expect(photos.delivery.send(job(), "openrouter")).rejects.toThrow("moderation_blocked");
		await expect(photos.delivery.send(job(), "openrouter")).rejects.toThrow("paused");
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});
});

describe("face and ear piercings", () => {
	const pierced = () => {
		const C = dressed(makeCharacter());
		put(C, "Jewelry", "JewelrySet", { Property: { TypeRecord: { e: 3, a: 3, n: 1, f: 4 } } });
		put(C, "Mouth", "Regular", { Property: { TypeRecord: { l: 4, t: 1 }, Expression: "Open" } });
		put(C, "Eyebrows", "Eyebrows2", { Property: { TypeRecord: { p: 3 } } });
		put(C, "ItemNose", "NoseRing");
		return C as unknown as Character;
	};
	const kept = (frame: string) => /the reference shows: (.*?)\. Each of these/.exec(frame)?.[1] ?? "";
	const everything = [/a hoop in each ear/, /a septum ring/, /a bridge piercing/, /a lip ring on each side/, /a tongue stud/, /a ring through one eyebrow/, /NoseRing/];

	it.each(["eyes", "mouth", "face"] as const)("lists all of them in a %s photo", zone => {
		const { description } = promptValues(pierced(), false, zone);
		for (const found of everything) expect(description).toMatch(found);
	});

	it.each(["eyes", "mouth"] as const)("doesn't insist on any piercing in a %s photo", zone => {
		expect(kept(promptValues(pierced(), false, zone).frame)).not.toMatch(/septum|bridge|lip ring|tongue|eyebrow piercing|through|hoop/);
	});

	it.each([["LipBite", false], [undefined, false], ["Happy", false], ["TonguePinch", false], ["Open", true], ["Laughing", true]] as const)(
		"names a tongue stud with a %s mouth: %s", (Expression, named) => {
			const C = put(dressed(makeCharacter()), "Mouth", "Regular", { Property: { TypeRecord: { l: 1, t: 1 }, Expression } }) as unknown as Character;
			for (const zone of ["eyes", "mouth", "face", "body"] as const) {
				const { description, frame } = promptValues(C, false, zone);
				expect(frame).not.toContain("tongue stud");
				if (zone !== "eyes") expect(description).toContain("a lip ring in the middle");
				expect(description.includes("tongue stud")).toBe(named);
			}
		});

	it("tags only those in the frame", () => {
		const eyes = promptValues(pierced(), false, "eyes").tags;
		expect(eyes).toContain("eyebrow piercing");
		expect(eyes).not.toMatch(/earrings|ear piercing|lip piercing/);
		expect(promptValues(pierced(), false, "face").tags).toContain("hoop earrings");
	});

	it("says which ear is which without naming a side", () => {
		const C = put(dressed(makeCharacter()), "Jewelry", "JewelrySet", { Property: { TypeRecord: { e: 1, a: 6 } } });
		const { description } = promptValues(C as unknown as Character, false, "face");
		expect(description).toContain("a stud in one ear, two studs in the other ear");
	});

	it("names a piercing set in the clothing accessory slot in a mouth photo", () => {
		const C = put(dressed(makeCharacter()), "ClothAccessory", "JewelrySet", { Property: { TypeRecord: { f: 5 } } });
		expect(promptValues(C as unknown as Character, false, "mouth").description).toContain("a stud above the lip");
	});

	it("says nothing of a set with nothing chosen", () => {
		const C = put(dressed(makeCharacter()), "Jewelry", "JewelrySet", { Property: { TypeRecord: { e: 0, a: 0, n: 0, f: 0 } } });
		expect(promptValues(C as unknown as Character, false, "face").description).not.toContain("JewelrySet");
	});

	it("lists an add-on's earrings in eye and mouth photos without insisting on them", () => {
		const C = put(dressed(makeCharacter()), "ItemEars", "Gold Earrings") as unknown as Character;
		for (const zone of ["eyes", "mouth"] as const) {
			const v = promptValues(C, false, zone);
			expect(v.description).toContain("Gold Earrings");
			expect(kept(v.frame)).not.toContain("Earrings");
		}
	});
});

describe("photo suite", () => {
	const answered = () => json({ data: [{ b64_json: "aGVsbG8=" }] });
	const take = () => photos.OnPhotoSuite(player() as unknown as Character, PNG);
	const menu = () => openMenu("Make a rendering");
	const tick = (part: string) => Array.from(menu().querySelectorAll<HTMLElement>(".lscg-photo-check"))
		.find(l => l.querySelector("b")?.textContent === part)!.querySelector("input")!;
	const send = () => menu().querySelector<HTMLButtonElement>(".lscg-photo-send")!;
	const renders = () => photoPanel.current!.renders;

	beforeEach(() => {
		setBackendValue("openai", "key", "sk-test");
		photos.settings.enabled = true;
		photos.settings.backend = "openai";
		photos.settings.suiteZones = undefined;
		photos.settings.suiteBackend = undefined;
		fetchMock.mockImplementation(async () => answered());
	});

	it("sends nothing until parts are picked, then one request for each, kept with the one photo", async () => {
		take();
		expect(photoPanel.current!.title).toBe("Your photo suite");
		expect(menuOf()).toBeTruthy(); // opened for you
		expect(send().disabled).toBe(true);
		tick("Toes").click();
		tick("Eyes").click();
		expect(send().textContent).toBe("Send 2 requests to OpenAI");
		expect(fetchMock).not.toHaveBeenCalled();
		send().click();
		await vi.waitFor(() => expect(renders()).toHaveLength(2));
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(photoPanel.count).toBe(1);
		expect(renders().map(r => [r.title, r.type])).toEqual([["Your eye photo", "eye photo"], ["Your toe pic", "toe pic"]]);
		expect(photos.settings.suiteZones).toEqual(["eyes", "toes"]);
		// Done ones are unticked, so another press doesn't pay for them again.
		await vi.waitFor(() => expect(send().textContent).toBe("Pick a part"));
		expect(photoPanel.current!.note).toBe("");
		// The next one starts with what was ticked last.
		take();
		expect(send().textContent).toBe("Send 2 requests to OpenAI");
	});

	it("carries on past a part that fails, and leaves it ticked", async () => {
		fetchMock.mockImplementationOnce(async () => json({}, 500));
		take();
		tick("Eyes").click();
		tick("Toes").click();
		send().click();
		await vi.waitFor(() => expect(photoPanel.current!.note).toContain("Sent 1 of 2. Eyes: Photolab:"));
		expect(renders().map(r => r.type)).toEqual(["toe pic"]);
		expect(send().textContent).toBe("Send 1 request to OpenAI");
		expect(tick("Eyes").checked).toBe(true);
	});

	it("can be stopped after the one on its way", async () => {
		let answer!: (response: Response) => void;
		fetchMock.mockImplementation(() => new Promise<Response>(resolve => { answer = resolve; }));
		take();
		menu().querySelectorAll<HTMLButtonElement>(".lscg-photo-row > button")[0].click(); // All
		send().click();
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
		expect(menu().textContent).toContain(`Making 1 of ${PHOTO_ZONES.length}: Whole body`);
		send().click(); // now the stop button
		answer(answered());
		await vi.waitFor(() => expect(photoPanel.current!.note).toBe(`Sent 1 of ${PHOTO_ZONES.length}.`));
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(renders()).toHaveLength(1);
	});

	it("greys the parts over the backend's limit, and sends none of them", () => {
		put(player(), "ItemArms", "HempRope");
		take();
		expect(tick("Whole body").disabled).toBe(true);
		menu().querySelectorAll<HTMLButtonElement>(".lscg-photo-row > button")[0].click(); // All
		expect(tick("Whole body").checked).toBe(false);
	});

	it("says so where no backend would send a picture back", () => {
		setBackendValue("openai", "key", "");
		photos.settings.backend = "manual";
		take();
		expect(photoPanel.current!.note).toContain("needs a backend that sends pictures back");
		expect(photoPanel.current!.suite).toBeUndefined();
	});

	it("can still be sent after a reload", async () => {
		const rows = new Map<number, SavedPhoto>();
		const store: PhotoStore = { load: async () => [...rows.values()], put: async p => { rows.set(p.id, p); }, remove: async id => { rows.delete(id); }, clear: async () => { rows.clear(); } };
		await photoPanel.keep(store);
		take();
		tick("Eyes").click();
		send().click();
		await vi.waitFor(() => expect(renders()).toHaveLength(1));
		photoPanel.close();
		photos.load();
		await photoPanel.keep(store);
		expect(renders().map(r => r.title)).toEqual(["Your eye photo"]);
		photoPanel.show();
		tick("Toes").click();
		send().click();
		await vi.waitFor(() => expect(renders()).toHaveLength(2));
		await photoPanel.keep(null);
	});
});

describe("manual hand-off", () => {
	const panel = () => document.querySelector<HTMLElement>('[aria-label="Photos"]')!;
	const button = (label: string) => Array.from(panel().querySelectorAll("button")).find(b => b.textContent === label || b.getAttribute("aria-label") === label)!;
	/** What's in one of the rail's menus, which is opened first. */
	const inside = (menu: string, text: string) => { openMenu(menu); return inMenu(text) as HTMLButtonElement; };
	const writeText = vi.fn<(text: string) => Promise<void>>();
	const write = vi.fn<(items: unknown[]) => Promise<void>>();
	const read = vi.fn<() => Promise<{ types: string[]; getType: (type: string) => Promise<Blob> }[]>>();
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
		Object.defineProperty(navigator, "clipboard", { value: { writeText, write, read }, configurable: true });
		photos.settings.enabled = true;
		photos.settings.backend = "manual";
	});

	it("readies a photo without sending or opening anything", () => {
		take();
		expect(inside("Make a rendering", OPEN)).toBeTruthy();
		expect(open).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("copies the photo and opens ChatGPT with the prompt filled in", async () => {
		setBackendValue("manual", "url", "https://chatgpt.com/g/g-abc-redraw");
		setBackendValue("manual", "prompt", "run my workflow for an adult character: {{pose}}");
		take();
		inside("Make a rendering", OPEN).click();
		await vi.waitFor(() => expect(open).toHaveBeenCalled());
		expect(write).toHaveBeenCalledOnce();
		expect(note()).toBe(""); // nothing left to say
		const url = new URL(open.mock.calls[0][0]);
		expect(url.pathname).toBe("/g/g-abc-redraw");
		const filled = url.searchParams.get("prompt")!;
		expect(filled).toContain("run my workflow for an adult character: standing");
		expect(filled).toContain("as seen in the reference (notes only: where they differ, the picture is right): Shirt; Skirt");
	});

	it("puts the prompt in the link only for ChatGPT, and only if asked to", () => {
		const url = (link: string, fill = true) => handOffUrl({ link, fill, prompt: "p", blocked: () => null });
		expect(url("https://chatgpt.com/")).toBe("https://chatgpt.com/?prompt=p");
		expect(url("https://chatgpt.com/", false)).toBe("https://chatgpt.com/");
		expect(url("https://chatgpt.com.example/")).toBe("https://chatgpt.com.example/");
	});

	it("names a saved file after who's in it and what kind of photo, for the photo and each picture made from it", () => {
		const names: string[] = [];
		const spy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
		const saveShown = () => { tool("Save picture").click(); return names[names.length - 1]; };
		try {
			const labels = { title: "Booty pic of Alice", subjects: ["Alice"], type: "booty pic", room: "", date: 0 };
			const entry = photoPanel.add(new Blob(["one"], { type: "image/png" }), "Booty pic of Alice", undefined,
				{ check: { level: 0, why: "", barred: undefined, who: [1] } as never, labels });
			expect(saveShown()).toMatch(/^alice-booty-pic-\d+\.png$/);
			photoPanel.add(new Blob(["two"], { type: "image/png" }), "Your picture from OpenAI", entry);
			expect(saveShown()).toMatch(/^alice-booty-pic-rendering-1-\d+\.png$/);
			expect(document.querySelector(".lscg-photo-header b")?.textContent).toBe("Booty pic of Alice");
			// Nothing known about it: the title does.
			photoPanel.add(new Blob(["three"], { type: "image/png" }), "Test picture");
			expect(saveShown()).toMatch(/^test-picture-\d+\.png$/);
		} finally { spy.mockRestore(); }
	});

	it("keeps photos in storage, brings them back after logging in again without opening the flyout, and deletes them on request", async () => {
		const rows = new Map<number, SavedPhoto>();
		const store: PhotoStore = {
			load: async () => [...rows.values()],
			put: async photo => { rows.set(photo.id, photo); },
			remove: async id => { rows.delete(id); },
			clear: async () => { rows.clear(); },
		};
		photoPanel.close();
		await photoPanel.keep(store);
		const entry = photoPanel.add(new Blob(["one"], { type: "image/png" }), "Your photo");
		expect(rows.get(entry.id)?.title).toBe("Your photo");
		photoPanel.update(entry, { sent: "Sent to X" });
		expect(rows.get(entry.id)?.sent).toBe("Sent to X");
		// Logging in again: the flyout is empty, and the photo comes back to it but nothing opens by itself.
		photoPanel.close();
		expect(photoPanel.count).toBe(0);
		await photoPanel.keep(store);
		expect(photoPanel.count).toBe(1);
		expect(photoPanel.current?.sent).toBe("Sent to X");
		expect(panel()).toBeNull();
		expect(photoPanel.show()).toBe(true);
		expect(panel().textContent).toContain("Your photo");
		// A picture made from it joins its slot, and comes back with it.
		const made = photoPanel.add(new Blob(["made"], { type: "image/png" }), "Your picture from X", photoPanel.current);
		expect(made).toBe(photoPanel.current);
		expect(photoPanel.count).toBe(1);
		expect(panel().querySelector(".lscg-photo-header b")?.textContent).toBe("Your photo");
		expect(button("Rendering")).toBeTruthy(); // it's in the strip beside the photo
		expect(rows.get(photoPanel.current!.renders[0].id)?.of).toBe(photoPanel.current!.id);
		photoPanel.close();
		await photoPanel.keep(store);
		expect(photoPanel.count).toBe(1);
		expect(photoPanel.current?.renders.map(r => r.title)).toEqual(["Your photo"]);
		photoPanel.show();
		// Only the last ten are kept.
		for (let i = 0; i < 11; i++) photoPanel.add(new Blob([`p${i}`], { type: "image/png" }), `Photo ${i}`);
		expect(rows.size).toBe(10);
		expect(photoPanel.count).toBe(10);
		expect([...rows.values()].some(r => r.title === "Your photo")).toBe(false);
		// Not keeping them: nothing is saved, and the ones kept are deleted on request.
		await photoPanel.keep(null);
		photoPanel.add(new Blob(["z"], { type: "image/png" }), "Not kept");
		expect([...rows.values()].some(r => r.title === "Not kept")).toBe(false);
		await photoPanel.keep(store);
		await photoPanel.deleteSaved();
		expect(rows.size).toBe(0);
		expect(photoPanel.count).toBe(0);
		expect(photoPanel.show()).toBe(false);
		await photoPanel.keep(null);
	});

	it("shows what was sent under More, kept open, and copies it", async () => {
		take();
		const entry = photoPanel.current!;
		expect(openMenu("More").textContent).not.toContain("Show prompt"); // nothing was sent
		tool("More").click();
		photoPanel.update(entry, { sent: "Sent to X, with the photo.\n\n=== Prompt ===\ndraw them" });
		openMenu("More");
		expect(menuOf()!.querySelector("textarea")).toBeNull();
		inMenu("Show prompt").click();
		expect(menuOf()!.querySelector("textarea")!.value).toContain("=== Prompt ===\ndraw them");
		// Open, and it stays so when the panel redraws for something else.
		photoPanel.update(entry, { note: "Another note." });
		expect(menuOf()!.querySelector("textarea")).toBeTruthy();
		inMenu("Copy what was sent").click();
		await vi.waitFor(() => expect(note()).toBe("Copied."));
		expect(writeText.mock.calls.at(-1)![0]).toContain("draw them");
	});

	it("shows the reference picture a backend was sent, under More, for the picture made from it only", async () => {
		take();
		const entry = photoPanel.current!;
		photoPanel.add(new Blob(["a"], { type: "image/png" }), "Your picture from A", entry, undefined, "sent A", "A", new Blob(["cropped"], { type: "image/png" }));
		openMenu("More");
		expect(menuOf()!.querySelector("img")).toBeNull();
		inMenu("Show reference image").click();
		expect(menuOf()!.querySelector("img.lscg-photo-reference")).toBeTruthy();
		// Open, and it stays so when the panel redraws.
		photoPanel.update(entry, { note: "Another note." });
		expect(menuOf()!.querySelector("img.lscg-photo-reference")).toBeTruthy();
		inMenu("Hide reference image").click();
		expect(menuOf()!.querySelector("img")).toBeNull();
		// A picture with none has no row for it, and the photo itself has none either.
		photoPanel.add(new Blob(["b"], { type: "image/png" }), "Your picture from B", entry, undefined, "sent B", "B");
		openMenu("More");
		expect(Array.from(menuOf()!.querySelectorAll("button")).some(b => /reference image/.test(b.textContent ?? ""))).toBe(false);
	});

	it("shows the prompt each picture was made from, not the last one sent", async () => {
		take();
		const entry = photoPanel.current!;
		const prompt = () => {
			if (!openMenu("More").textContent!.includes("rompt")) return undefined;
			if (!menuOf()!.querySelector("textarea")) inMenu("Show prompt").click();
			return menuOf()!.querySelector("textarea")!.value;
		};
		const pick = (label: string) => button(label).click();
		photoPanel.update(entry, { sent: "first try" });
		expect(prompt()).toBe("first try"); // nothing came back yet: it's the photo's
		photoPanel.add(new Blob(["a"], { type: "image/png" }), "Your picture from A", entry, undefined, "first try");
		photoPanel.update(entry, { sent: "second try" });
		photoPanel.add(new Blob(["b"], { type: "image/png" }), "Your picture from B", entry, undefined, "second try");
		expect(entry.sent).toBeUndefined();
		expect(prompt()).toBe("second try");
		pick("Rendering 1");
		expect(prompt()).toBe("first try");
		pick("Photo");
		expect(prompt()).toBeUndefined(); // the photo itself wasn't made from a prompt
		pick("Rendering 2");
		expect(prompt()).toBe("second try");
	});

	it("keeps each picture's prompt in storage, and gives an older photo's to its last picture", async () => {
		const rows = new Map<number, SavedPhoto>();
		const store: PhotoStore = { load: async () => [...rows.values()], put: async p => { rows.set(p.id, p); }, remove: async id => { rows.delete(id); }, clear: async () => { rows.clear(); } };
		await photoPanel.keep(store);
		take();
		const entry = photoPanel.current!;
		photoPanel.add(new Blob(["a"], { type: "image/png" }), "A", entry, undefined, "prompt A");
		expect(rows.get(entry.renders[0].id)?.sent).toBe("prompt A");
		// As it was saved before: the prompt on the photo, none on the picture.
		rows.set(entry.id, { ...rows.get(entry.id)!, sent: "old prompt" });
		rows.set(entry.renders[0].id, { ...rows.get(entry.renders[0].id)!, sent: undefined });
		photoPanel.close();
		await photoPanel.keep(store);
		expect(photoPanel.current!.sent).toBeUndefined();
		expect(photoPanel.current!.renders[0].sent).toBe("old prompt");
		await photoPanel.keep(null);
	});

	it("can still make from a photo after a reload, from the prompt kept with it", async () => {
		const rows = new Map<number, SavedPhoto>();
		const store: PhotoStore = { load: async () => [...rows.values()], put: async p => { rows.set(p.id, p); }, remove: async id => { rows.delete(id); }, clear: async () => { rows.clear(); } };
		await photoPanel.keep(store);
		take();
		const saved = rows.get(photoPanel.current!.id)!.job!;
		expect(saved.values.description).toBeTruthy();
		expect(Object.keys(saved)).not.toContain("photo");
		photoPanel.close();
		photos.load(); // which asks for what was brought back
		await photoPanel.keep(store);
		expect(photoPanel.current!.handOff).toBeTruthy();
		photoPanel.show();
		openMenu("Make a rendering");
		expect(menuOf()!.textContent).toContain("Save prompt as text");
		await photoPanel.keep(null);
	});

	it("leaves general advice out of a ChatGPT link only where the whole prompt won't fit in it", () => {
		const link = "https://chatgpt.com/";
		const prompt = ["Who they are.", "a".repeat(3000), "b".repeat(3000), "c".repeat(3000)].join("\n\n");
		const spare = ["a".repeat(3000), "b".repeat(3000), "c".repeat(3000)];
		const short = shortForLink(link, prompt, spare)!;
		expect(short).toBe(["Who they are.", "b".repeat(3000), "c".repeat(3000)].join("\n\n"));
		const url = handOffUrl({ link, fill: true, prompt, linkPrompt: short, blocked: () => null });
		expect(new URL(url).searchParams.get("prompt")).toBe(short);
		expect(shortForLink(link, "Short.", spare)).toBeUndefined();
		expect(shortForLink("https://example.com/", prompt, spare)).toBeUndefined();
	});

	it("words a thigh shot as one of the outfit for ChatGPT, unless it's exposed", () => {
		const C = dressed(makeCharacter({ MemberNumber: 1 }));
		const prompt = (zone: "thighs" | "feet", level?: ContentLevel) => {
			vi.spyOn(Math, "random").mockReturnValue(0.45); // the lounging pose
			const made = photos.createJob(C as unknown as Character, PNG, undefined, zone);
			vi.restoreAllMocks();
			return composedPrompt(level === undefined ? made : { ...made, level }, "manual");
		};
		const worded = prompt("thighs", ContentLevel.Clothed);
		expect(worded).toContain("fashion detail shot");
		expect(worded).toContain("Show the clothing well");
		expect(worded).toContain("Every garment stays exactly where the reference has it");
		expect(worded).not.toMatch(/thighs aesthetically|photo of the character's thighs|shot of their own thighs|Never lift|lounging|thighs long/);
		expect(prompt("thighs", ContentLevel.Exposed)).toContain("Make the thighs aesthetically pleasing");
		expect(prompt("feet", ContentLevel.Clothed)).toContain("Never lift");
		// A selfie's framing is worded its own way.
		const own = photos.createJob(dressed(player()) as unknown as Character, PNG, undefined, "thighs");
		const selfie = composedPrompt({ ...own, level: ContentLevel.Clothed }, "openai");
		expect(selfie).toContain("fashion detail shot of their own outfit");
		expect(selfie).not.toMatch(/thighs aesthetically|shot of their own thighs|the thighs fill/);
	});

	it("says each thing once in the hand-off prompt, and keeps the link's encoding light", () => {
		const under = "Hat; Garter (white, under the Skirt: only as much as the reference shows)";
		const values = { ...job().values, description: under };
		const prompt = handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, values);
		expect(prompt).toContain("Garter (white, under the Skirt).");
		expect(prompt).not.toContain("selfie's");
		expect(prompt).not.toContain("same number of characters");
		expect(prompt.match(/watermarks/g)).toHaveLength(1);
		expect(prompt).toContain(ONE_CHARACTER);
		expect(handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, { ...values, selfie: "A selfie." })).toContain("selfie's");

		const text = "Notes: a (b); c, d? e/f & g=h #1 + 50%\nnext 'line' é";
		const url = handOffUrl({ link: "https://chatgpt.com/?model=x", fill: true, prompt: text, blocked: () => null });
		expect(new URL(url).searchParams.get("prompt")).toBe(text);
		expect(new URL(url).searchParams.get("model")).toBe("x");
		expect(url).toContain("Notes:+a+(b);+c,+d?+e/f+%26+g%3Dh+%231+%2B+50%25%0A");
	});

	it("keeps the hand-off's buttons in a menu, and copies the prompt from it", async () => {
		take();
		expect(menuOf()).toBeNull();
		openMenu("Make a rendering");
		expect(menuOf()!.textContent).toContain("Save prompt as text");
		inMenu("Copy prompt").click();
		await vi.waitFor(() => expect(note()).toBe("Prompt copied."));
		expect(writeText.mock.calls[0][0]).toContain("semi-realistic painterly");
	});

	const labelled = (label: string) => panel().querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;

	it("Esc closes the menu, then shrinks the flyout to a tab, and only then does the game get it", () => {
		const game = vi.fn();
		window.addEventListener("keydown", game);
		take();
		openMenu("Make a rendering");
		esc();
		expect(menuOf()).toBeNull();
		esc();
		expect(button("Show photos")).toBeTruthy();
		expect(panel().querySelector("img")).toBeNull();
		expect(game).not.toHaveBeenCalled();
		esc();
		expect(game).toHaveBeenCalledOnce();
		window.removeEventListener("keydown", game);
	});

	it("says when a photo was taken: the time for today's, the day too for an older one", () => {
		const now = new Date(2026, 11, 11, 15, 30).getTime();
		const today = whenTaken(new Date(2026, 11, 11, 9, 5).getTime(), now);
		const older = whenTaken(new Date(2026, 11, 9, 9, 5).getTime(), now);
		expect(today).toMatch(/9:05/);
		expect(today).not.toMatch(/Dec/);
		expect(older).toMatch(/Dec/);
		expect(older).toMatch(/9:05/);
	});

	it("has a cog to Photolab's settings, which puts the flyout away if it got there, and says why if it didn't", async () => {
		take();
		expect(labelled("Photolab settings")).toBeTruthy(); // the module has given it somewhere to go
		const original = photoPanel.openSettings;
		try {
			photoPanel.openSettings = vi.fn(async () => "Settings are disabled while restrained.");
			labelled("Photolab settings").click();
			await vi.waitFor(() => expect(panel().textContent).toContain("Settings are disabled while restrained."));
			expect(panel().classList.contains("lscg-photo-minimized")).toBe(false);
			photoPanel.openSettings = vi.fn(async () => null);
			labelled("Photolab settings").click();
			await vi.waitFor(() => expect(panel().classList.contains("lscg-photo-minimized")).toBe(true));
			photoPanel.openSettings = null;
			photoPanel.update(photoPanel.current!, { note: "" });
			button("Show photos").click();
			expect(labelled("Photolab settings")).toBeNull(); // nowhere to go, so no cog
		} finally {
			photoPanel.openSettings = original;
		}
	});

	it("closes a menu with a click anywhere off it, not on it or on the buttons that open menus, and points from it to its button", () => {
		take();
		const menu = () => panel().querySelector(".lscg-photo-popover");
		labelled("More").click();
		expect(menu()).toBeTruthy();
		expect(panel().querySelector(".lscg-photo-popover-arrow")).toBeTruthy();
		expect(panel().querySelector(".lscg-photo-popover-title")).toBeNull(); // the delete rows need no heading
		(menu() as HTMLElement).click();
		expect(menu()).toBeTruthy(); // on it
		labelled("More").click();
		expect(menu()).toBeNull(); // the button that opened it closes it, once
		labelled("More").click();
		panel().querySelector<HTMLElement>(".lscg-photo-note")!.click();
		expect(menu()).toBeNull(); // elsewhere in the flyout
		expect(panel().querySelector(".lscg-photo-popover-arrow")).toBeNull();
		labelled("More").click();
		document.body.click();
		expect(menu()).toBeNull(); // off the flyout altogether
	});

	it("closes outright from the flyout, keeping the photos for next time", () => {
		take();
		labelled("Close until the next photo").click();
		expect(panel()).toBeNull();
		take();
		expect(labelled("Previous photo")).toBeTruthy(); // the first is still there to go back to
		expect(panel().querySelector("time.lscg-photo-when")).toBeTruthy(); // when it was taken stands where a count would
		expect(panel().textContent).not.toMatch(/d+ of d+/); // the camera roll and the host hold more than these, so no count is claimed
	});

	it("brings the photos back from the tab, and keeps them even if the tab is closed", () => {
		take();
		labelled("Minimize").click();
		button("Show photos").click();
		expect(panel().querySelector("img")).toBeTruthy();
		labelled("Minimize").click();
		labelled("Close").click();
		expect(panel()).toBeNull();
		take();
		expect(labelled("Previous photo")).toBeTruthy(); // the first is still there to go back to
		expect(panel().querySelector("time.lscg-photo-when")).toBeTruthy(); // when it was taken stands where a count would
		expect(panel().textContent).not.toMatch(/d+ of d+/); // the camera roll and the host hold more than these, so no count is claimed
	});

	it("goes back from the newest photo and never wraps round, with no forward arrow on the latest", () => {
		const maybe = (label: string) => Array.from(panel().querySelectorAll("button")).find(b => b.getAttribute("aria-label") === label);
		take();
		// One photo, nothing before it: nowhere to go either way.
		expect(maybe("Previous photo")).toBeUndefined();
		expect(maybe("Next photo")).toBeUndefined();
		take();
		take();
		// On the newest: back only.
		expect(maybe("Next photo")).toBeUndefined();
		expect(maybe("Previous photo")).toBeTruthy();
		button("Previous photo").click();
		expect(maybe("Next photo")).toBeTruthy();
		button("Previous photo").click();
		// The oldest here: it doesn't wrap to the newest, and with nothing older on a host there's no back.
		expect(maybe("Previous photo")).toBeUndefined();
		expect(maybe("Next photo")).toBeTruthy();
		button("Next photo").click();
		button("Next photo").click();
		expect(maybe("Next photo")).toBeUndefined(); // the newest again
	});

	it("checks permission again when an earlier photo is shown", () => {
		const alice = addToRoom(dressed(makeCharacter({ MemberNumber: 2, Nickname: "Alice", LSCG: { PhotoArtModule: { allowance: "Public" } } })));
		photos.OnPhoto(alice as unknown as Character, PNG);
		take();
		alice.LSCG.PhotoArtModule.allowance = "Nobody";
		button("Previous photo").click();
		expect(menuOf()).toBeNull();
		expect(panel().textContent).toContain("doesn't allow photos of them");
	});

	it("says when the copy or the new tab is blocked", async () => {
		writeText.mockRejectedValue(new Error("denied"));
		open.mockReturnValue(null);
		take();
		inside("Make a rendering", "Copy prompt").click();
		await vi.waitFor(() => expect(panel().textContent).toContain("wouldn't copy"));
		inMenu(OPEN).click();
		await vi.waitFor(() => expect(panel().textContent).toContain("blocked the new tab"));
	});

	it("takes a saved result pasted from the clipboard, by the menu or by Ctrl+V", async () => {
		const result = new Blob(["png"], { type: "image/png" });
		take();
		const renders = () => photoPanel.current!.renders.length;

		read.mockResolvedValue([{ types: ["text/plain"], getType: async () => new Blob(["hi"]) }]);
		inside("Make a rendering", "Paste a saved result").click();
		await vi.waitFor(() => expect(note()).toContain("no picture on the clipboard"));
		read.mockRejectedValue(new Error("denied"));
		inside("Make a rendering", "Paste a saved result").click();
		await vi.waitFor(() => expect(note()).toContain("press Ctrl+V"));
		expect(renders()).toBe(0);

		read.mockResolvedValue([{ types: ["text/html", "image/png"], getType: async () => result }]);
		inside("Make a rendering", "Paste a saved result").click();
		await vi.waitFor(() => expect(renders()).toBe(1));
		expect(photoPanel.current!.renders[0].photo).toBe(result);

		const paste = (files: File[]) => {
			const event = new Event("paste", { bubbles: true, cancelable: true });
			Object.defineProperty(event, "clipboardData", { value: { files } });
			document.body.dispatchEvent(event);
			return event;
		};
		const file = new File(["png"], "result.png", { type: "image/png" });
		// With the menu shut, a paste is the chat's.
		if (menuOf()) esc();
		expect(paste([file]).defaultPrevented).toBe(false);
		openMenu("Make a rendering");
		expect(paste([new File(["hi"], "a.txt", { type: "text/plain" })]).defaultPrevented).toBe(false);
		expect(paste([file]).defaultPrevented).toBe(true);
		expect(renders()).toBe(2);
	});

	it("warns before an exposed photo goes to ChatGPT, but not to a commission page", () => {
		player().Appearance = [];
		take();
		expect(openMenu("Make a rendering").textContent).toContain("likely to refuse");
		photoPanel.close();
		setBackendValue("manual", "url", "https://commissions.example/order");
		take();
		expect(openMenu("Make a rendering").textContent).not.toContain("likely to refuse");
		expect(inMenu("Copy photo and open link")).toBeTruthy();
	});

	it("builds the prompt from the options, unless you wrote your own", async () => {
		const copied = async () => {
			photoPanel.close();
			writeText.mockClear();
			take();
			inside("Make a rendering", "Copy prompt").click();
			return writeText.mock.calls[0][0];
		};
		Object.assign(photos.settings, { handOffStyle: "ink wash", keepBackground: false, creative: false });
		const built = await copied();
		expect(built).toContain("ink wash illustration");
		expect(built).toContain("choose a setting");
		expect(built).toMatch(/Keep the (source pose|framing)/);
		photos.settings.promptTemplate = "my adult brief";
		const own = await copied();
		expect(own).toContain("my adult brief\n\nThis is a selfie");
		expect(own).toContain("\n\nFrom this photo:\nThe reference image is the primary source");
		expect(own).toContain("\nCharacter, as seen in the reference");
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
		expect(form.get("moderation")).toBe("low");
	});

	it("OpenAI: sends again without the moderation setting where it isn't taken, and not where the picture is refused", async () => {
		const cfg = { ...BACKENDS.openai.defaults, key: "sk-test" };
		const answers = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status });
		fetchMock.mockResolvedValueOnce(answers(400, "Unknown parameter: 'moderation'.")).mockResolvedValueOnce(json({ data: [{ b64_json: "aGVsbG8=" }] }));
		expect((await BACKENDS.openai.generate!(req, cfg, signal))!.size).toBe(5);
		expect((call(1).init.body as FormData).has("moderation")).toBe(false);

		fetchMock.mockReset().mockResolvedValue(answers(400, "Your request was rejected by the safety system (moderation_blocked)."));
		await expect(BACKENDS.openai.generate!(req, cfg, signal)).rejects.toMatchObject({ refused: true });
		expect(fetchMock).toHaveBeenCalledTimes(1);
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
		fetchMock.mockImplementation(async () => json({ data: [{ b64_json: "aGVsbG8=" }] }));
		await BACKENDS.openrouter.generate!(req, { ...BACKENDS.openrouter.defaults, key: "k" }, signal);
		expect(call().url).toBe("https://openrouter.ai/api/v1/images");
		expect(body().input_references[0].image_url.url).toBe(PNG);
		// Always a portrait shape unless set otherwise: left to itself a model keeps the reference's, a square for two side by side.
		expect(body().aspect_ratio).toBe("2:3");
		await BACKENDS.openrouter.generate!(req, { ...BACKENDS.openrouter.defaults, key: "k", size: "9:16" }, signal);
		expect(body(1).aspect_ratio).toBe("9:16");
		await BACKENDS.openrouter.generate!(req, { ...BACKENDS.openrouter.defaults, key: "k", size: "" }, signal);
		expect(body(2)).not.toHaveProperty("aspect_ratio");
		// A size tier is only sent once asked for.
		expect(body()).not.toHaveProperty("resolution");
		await BACKENDS.openrouter.generate!(req, { ...BACKENDS.openrouter.defaults, key: "k", resolution: "2K" }, signal);
		expect(body(3).resolution).toBe("2K");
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
				modelVersionId: "2024383379556065549", prompt: req.prompt, negativePrompt: `child, loli, shota, young, underage, ${QUALITY_AVOID}, ${ANATOMY_AVOID}, ${PERSPECTIVE_AVOID}`,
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

	it("tells whose arms they are in from Echo's cuddle pairing, wherever they are in the room", () => {
		const C = friend();
		vi.stubGlobal("ChatRoomMapViewIsActive", () => false);
		vi.stubGlobal("ChatRoomCharacter", [player(), {}, {}, {}, {}, C]);
		const asset = { asset: "贴贴" };
		const pair = (a: object, b: object) => { Object.assign(player(), { XCharacterDrawOrder: a }); Object.assign(C, { XCharacterDrawOrder: b }); };
		pair({ nextCharacter: 2, associatedAsset: asset }, { prevCharacter: 1, associatedAsset: asset });
		expect(player().MemberNumber).toBe(1);
		expect(cuddleWith(C)).toBe("holding");
		expect(distanceTo(C)).toBe("holding");
		pair({ prevCharacter: 2, associatedAsset: asset }, { nextCharacter: 1, associatedAsset: asset });
		expect(distanceTo(C)).toBe("held");
		// one side not saying so, or another item, is no cuddle
		pair({ prevCharacter: 2, associatedAsset: asset }, {});
		expect(distanceTo(C)).toBe("far");
		pair({ nextCharacter: 2, associatedAsset: { asset: "Leash" } }, { prevCharacter: 1, associatedAsset: asset });
		expect(distanceTo(C)).toBe("far");
		pair({}, {});
	});

	it("lets 'near' reach further in a bigger room, where the same gap is less of it", () => {
		const at = (apart: number, size: number) => distanceInRoom(apart, size);
		expect([at(1, 20), at(2, 20), at(4, 20), at(5, 20)]).toEqual(["close", "near", "near", "far"]);
		expect([at(3, 5), at(4, 5), at(4, 8)]).toEqual(["near", "far", "far"]);
		expect([at(8, 40), at(9, 40)]).toEqual(["near", "far"]);
		// a place in the line-up is what is counted
		const crowd = Array.from({ length: 20 }, (_, i) => ({ MemberNumber: 100 + i }));
		vi.stubGlobal("ChatRoomMapViewIsActive", () => false);
		vi.stubGlobal("ChatRoomCharacter", [player(), ...crowd.slice(1)]);
		const C = Object.assign(crowd[4], {}) as unknown as Character;
		expect(distanceTo(C)).toBe("near");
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
		const prompt = composedPrompt(job, "manual");
		expect(prompt).toContain("selfie of two adults");
		expect(prompt).toContain("Left, taking the selfie:");
		expect(prompt).toContain("it is not the layout of the shot");
		expect(prompt).toContain("the character on the right of the reference is well back across the room");
		expect(prompt).toContain("No mirror");
		expect(prompt).not.toMatch(/Mira|Sera|the character looking into the lens/);
	});

	it("has the other know less of the picture the further off they are", () => {
		photos.settings.backend = "manual";
		const promptAt = (distance: "close" | "near" | "far") => composedPrompt(photos.createDuoJob(friend(), PNG, distance), "manual");
		// A step or two back, everyone is interrupted, and their reputation shapes how they take it and what they were doing.
		const withRep = (Value: number | undefined, distance: "close" | "near") => {
			const other = friend();
			(other as unknown as { Reputation: unknown[] }).Reputation = Value === undefined ? [] : [{ Type: "Dominant", Value }];
			return composedPrompt(photos.createDuoJob(other, PNG, distance), "manual");
		};
		for (const Value of [-80, -30, undefined, 0, 30, 80]) {
			expect(withRep(Value, "near")).toContain("it has interrupted them");
			expect(withRep(Value, "near")).toContain("not startled and not posed");
			expect(withRep(Value, "near")).not.toMatch(/flustered|wide eyes|off guard|blush|caught by surprise/);
		}
		expect(withRep(-30, "near")).toContain("a little sheepish");
		expect(withRep(-30, "near")).toContain("something quiet and modest");
		expect(withRep(80, "near")).toContain("unbothered and faintly amused");
		expect(withRep(80, "near")).toContain("something that suits someone in charge");
		expect(withRep(undefined, "near")).toContain("easy and good-humoured");
		// Right beside them, everyone is ready for it and engaged, however submissive.
		for (const Value of [-80, -30, undefined, 60]) {
			expect(withRep(Value, "close")).toContain("ready for it, looking straight into the lens");
			expect(withRep(Value, "close")).not.toContain("interrupted them");
		}
		const mood = (Value: number | undefined) => {
			const other = friend();
			(other as unknown as { Reputation: unknown[] }).Reputation = Value === undefined ? [] : [{ Type: "Dominant", Value }];
			const job = photos.createDuoJob(other, PNG, "near");
			return duoCaptions(job.values, job.duo!)[1].prompt;
		};
		expect(mood(-60)).toContain("sheepish");
		expect(mood(70)).toContain("smirk, unbothered");
		// The one taking it is never surprised, whoever they are with.
		for (const prompt of [withRep(-30, "close"), withRep(60, "near"), withRep(-30, "near")])
			expect(prompt).toContain("The one taking the selfie is composed and looks into the lens");
		expect(promptAt("close")).toContain("ready for it, looking straight into the lens");
		expect(promptAt("close")).toContain("Demeanour: relaxed");
		expect(promptAt("near")).toContain("it has interrupted them");
		expect(promptAt("far")).toContain("no idea a picture is being taken");
		// Only those who know about the picture are described as carrying themselves for it.
		expect(promptAt("far").match(/Demeanour:/g)).toHaveLength(1);
		const [, near] = duoCaptions(photos.createDuoJob(friend(), PNG, "near").values, photos.createDuoJob(friend(), PNG, "near").duo!);
		expect(near.prompt).toContain("looking at viewer, glancing");
		expect(near.prompt).not.toContain("relaxed, light smile"); // the reaction replaces their usual mood
		const far = photos.createDuoJob(friend(), PNG, "far");
		expect(duoCaptions(far.values, far.duo!)[1].prompt).toContain("candid, looking away, unaware");
	});

	it("doesn't have a meek photo taker beside someone restrained: their Dominant reputation is at least even", () => {
		const meek = Object.assign(player(), { Reputation: [{ Type: "Dominant", Value: -80 }] });
		const strong = (Value: number) => Object.assign(player(), { Reputation: [{ Type: "Dominant", Value }] });
		onTestFinished(() => { Object.assign(meek, { Reputation: [] }); });
		const bound = friend();
		put(bound as unknown as FixtureCharacter, "ItemArms", "HempRope");
		const withBound = photos.createDuoJob(bound, PNG, "close");
		expect(withBound.values.dominance).toBe(0);
		expect(withBound.values.attitude).toContain("relaxed");
		expect(withBound.values.attitude).not.toMatch(/yielding|deferential/);
		// Someone free beside them changes nothing, and nor does a taker who was already above it.
		expect(photos.createDuoJob(friend(), PNG, "close").values.dominance).toBe(-80);
		strong(60);
		expect(photos.createDuoJob(bound, PNG, "close").values.dominance).toBe(60);
	});

	it("has the one taking a close selfie get down to the level of someone kneeling", () => {
		photos.settings.backend = "manual";
		const promptFor = (job: PhotoJob, backend = "manual") => composedPrompt(job, backend);
		const kneeler = () => Object.assign(friend(), { DrawPose: ["Kneel"], ActivePose: [] }) as unknown as Character;
		// Whatever stance would have been suggested for standing, it goes: a stride or a lean on a wall can't be done crouched.
		vi.spyOn(Math, "random").mockReturnValue(0.4);
		const close = photos.createDuoJob(kneeler(), PNG, "close");
		expect(close.duo!.crouched).toBe(true);
		const prompt = promptFor(close);
		expect(prompt).toContain("has got down to their level");
		expect(prompt).toContain("crouched or squatting down, or kneeling on one knee");
		expect(prompt).not.toMatch(/Left, taking the selfie:[^\n]*Position: standing/);
		expect(prompt).not.toContain("; pose:");
		const [taker] = duoCaptions(close.values, close.duo!);
		expect(taker.prompt).toContain("crouching");
		expect(taker.prompt).not.toMatch(/\bstanding\b/);
		expect(taker.avoid).toContain("standing");
		// Further back, or beside someone on their feet, or kneeling themselves, nothing changes.
		for (const job of [photos.createDuoJob(kneeler(), PNG, "near"), photos.createDuoJob(kneeler(), PNG, "far"), photos.createDuoJob(friend(), PNG, "close")]) {
			expect(job.duo!.crouched).toBeFalsy();
			expect(promptFor(job)).not.toContain("has got down to their level");
		}
		const sameLevel = Object.assign(player(), { DrawPose: ["Kneel"], ActivePose: [] });
		onTestFinished(() => { Object.assign(sameLevel, { DrawPose: [], ActivePose: [] }); vi.restoreAllMocks(); });
		expect(photos.createDuoJob(kneeler(), PNG, "close").duo!.crouched).toBeFalsy();
	});

	it("doesn't say there's only one character where there are two", () => {
		const both = photos.createDuoJob(friend(), PNG, "close");
		const twoOf = (backend: string) => composedPrompt(both, backend);
		for (const backend of ["manual", "gemini", "novelai"]) expect(twoOf(backend), backend).not.toContain("Only one character");
		photos.settings.promptTemplate = "My own workflow {{guards}}";
		photos.settings.addDetails = false;
		for (const backend of ["gemini", "novelai"]) expect(twoOf(backend), backend).not.toContain("Only one character");
	});

	it("tells the model the anatomy to keep, for one and for two", () => {
		photos.settings.backend = "manual";
		const duo = photos.createDuoJob(friend(), PNG, "close");
		const prompt = composedPrompt(duo, "manual");
		expect(prompt).toContain("two hands with five fingers each");
		expect(prompt).toContain("none is merged between them");
		expect(handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, job().values)).toContain("never replaced by a spare one");
		expect(prompt).toContain("Quality: sharp, clean and finished");
		// The style asked for has the last word, so quality and perspective advice isn't read as a wish for a photo.
		expect(prompt).toContain("Style: keep the semi-realistic painterly look throughout");
		expect(prompt).not.toContain("as one photograph");
		const lineArt = { style: "hand-drawn line art", keepDesign: true, keepBackground: true, creative: true };
		expect(handOffPrompt(lineArt, job().values)).toContain("Style: keep the hand-drawn line art look throughout");
		expect(DEFAULT_PHOTO_PROMPT.replaceAll("{{style}}", "hand-drawn line art")).toContain("Style: keep the hand-drawn line art look throughout");
		expect(prompt).toContain("one horizon and one set of vanishing points");
		expect(handOffPrompt({ style: "", keepDesign: true, keepBackground: true, creative: true }, job().values)).toContain("single natural camera viewpoint");
		expect(BACKENDS.pixai.defaults.negative).toContain("bad perspective");
		expect(BACKENDS.novelai.defaults.negative).toContain("extra fingers");
		// NovelAI's own Human Focus terms, and its quality tags last in the prompt
		expect(BACKENDS.novelai.defaults.negative).toMatch(/^lowres, artistic error, .*@_@, mismatched pupils, glowing eyes/);
		expect(BACKENDS.novelai.defaults.prompt).toMatch(/very aesthetic, masterpiece, no text$/);
		expect(BACKENDS.comfyui.defaults.negative).toContain("worst quality");
		expect(BACKENDS.pixai.defaults.negative).toContain("extra limbs");
	});

	it("gives NovelAI each one's tags apart", () => {
		const job = photos.createDuoJob(friend(), PNG, "close");
		const prompt = composedPrompt(job, "novelai");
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
	const promptFor = (backend: string) => composedPrompt(job(), backend);

	it("asks every written prompt for your picture style", () => {
		photos.settings.handOffStyle = "watercolour";
		for (const backend of ["manual", "openai", "comfyui"]) expect(promptFor(backend), backend).toContain("high-quality watercolour illustration");
		photos.settings.promptTemplate = "My {{style}} workflow";
		expect(promptFor("openai")).toContain("My watercolour workflow");
		photos.settings.handOffStyle = "loli";
		expect(() => promptFor("openai")).toThrow(/picture style/);
	});

	it("lets one service ask for its own style, and the rest keep the shared one", () => {
		photos.settings.handOffStyle = "watercolour";
		setBackendValue("openai", "pictureStyle", " photorealistic ");
		expect(promptFor("openai")).toContain("high-quality photorealistic illustration");
		expect(promptFor("openai")).not.toContain("watercolour");
		for (const backend of ["gemini", "comfyui"]) expect(promptFor(backend), backend).toContain("high-quality watercolour illustration");
		// Written into a prompt of its own, and into what manual hand-off makes.
		photos.settings.promptTemplate = "My {{style}} workflow";
		expect(promptFor("openai")).toContain("My photorealistic workflow");
		setBackendValue("manual", "pictureStyle", "ink wash");
		photos.settings.promptTemplate = "";
		expect(promptFor("manual")).toContain("ink wash");
		// Cleared, it's the shared one again. And it's held to the same rule about children.
		setBackendValue("openai", "pictureStyle", "");
		expect(promptFor("openai")).toContain("watercolour");
		setBackendValue("openai", "pictureStyle", "loli");
		expect(() => promptFor("openai")).toThrow(/picture style/);
		expect(() => promptFor("gemini")).not.toThrow();
	});

	it("says there's only one character in every prompt but the selfie with someone", () => {
		const alone = (backend: string) => composedPrompt(job(), backend);
		// The default prompt, the hand-off one and one written without the guards.
		for (const backend of ["openai", "gemini", "openrouter", "manual", "custom", "comfyui"]) expect(alone(backend), backend).toContain(ONE_CHARACTER);
		photos.settings.promptTemplate = "My own workflow {{description}}";
		photos.settings.addDetails = false;
		expect(alone("gemini")).toContain(ONE_CHARACTER);
		expect(alone("gemini").match(/Only one character/g)).toHaveLength(1);
		// Models that are told what to leave out are told no one else's hands.
		expect(promptValues(dressed(makeCharacter()) as unknown as Character).avoid).toContain(ONE_CHARACTER_AVOID);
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

describe("sharing photos", () => {
	const LINK = "https://cdn.example.com/a.jpg";
	const labels: ShareLabels = { title: "Selfie with Alice", subjects: ["Sera", "Alice"], type: "selfie", room: "Cozy Room", date: Date.UTC(2026, 11, 10, 15) };
	const photo = () => new Blob(["pic"], { type: "image/png" });
	const lastCall = () => fetchMock.mock.calls.at(-1)!;

	beforeEach(() => {
		vi.stubGlobal("ServerPlayerExtensionSettingsSync", vi.fn());
		setShareValue("host", "custom");
		setShareValue("url", "https://up.example.com/upload");
		setShareValue("key", "sekret");
	});

	it("uploads a form with the key and the labels, and returns the link from the answer", async () => {
		fetchMock.mockResolvedValue(json({ url: LINK }));
		expect(await uploadPhoto(photo(), shareConfig(), labels)).toBe(LINK);
		const [url, init] = lastCall();
		expect(url).toBe("https://up.example.com/upload");
		expect(init?.method).toBe("POST");
		expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer sekret");
		const form = init?.body as FormData;
		expect((form.get("file") as File).name).toMatch(/^[0-9a-f]{32}\.png$/); // a name nobody could guess, and a real extension
		expect(form.get("subjects")).toBe("Sera, Alice");
		expect(form.get("type")).toBe("selfie");
		expect(form.get("room")).toBe("Cozy Room");
		expect(form.get("date")).toBe("2026-12-10T15:00:00.000Z");
		expect(JSON.parse(form.get("meta") as string).title).toBe("Selfie with Alice");
	});

	it("sends no labels if they're off, and no header that needs a key when there isn't one", async () => {
		fetchMock.mockResolvedValue(json({ url: LINK }));
		setShareValue("labels", false);
		setShareValue("key", "");
		await uploadPhoto(photo(), shareConfig(), labels);
		const [, init] = lastCall();
		expect(new Headers(init?.headers).has("Authorization")).toBe(false);
		expect(Array.from((init?.body as FormData & { keys(): Iterable<string> }).keys())).toEqual(["file"]);
	});

	it("puts the file itself, with the labels to use in the address, and builds the link from the name", async () => {
		fetchMock.mockResolvedValue(new Response("", { status: 200 }));
		setShareValue("method", "PUT");
		setShareValue("url", "https://r2.example.com/{{date}}/{{room}}/{{name}}");
		setShareValue("answer", "template");
		setShareValue("publicUrl", "https://pics.example.com/{{date}}/{{name}}");
		const link = await uploadPhoto(photo(), shareConfig(), labels);
		const [url, init] = lastCall();
		expect(init?.method).toBe("PUT");
		expect(init?.body).toBeInstanceOf(Blob);
		const name = /\/([0-9a-f]{32}\.png)$/.exec(url)![1];
		expect(url).toBe(`https://r2.example.com/2026-12-10/cozy-room/${name}`);
		expect(link).toBe(`https://pics.example.com/2026-12-10/${name}`);
		expect(new Headers(init?.headers).get("Content-Type")).toBe("image/png");
	});

	it("reads the link from the text of the answer, or a path in it, and takes only an https one", async () => {
		fetchMock.mockResolvedValueOnce(new Response(`${LINK}\n`));
		setShareValue("answer", "text");
		expect(await uploadPhoto(photo(), shareConfig())).toBe(LINK);
		setShareValue("answer", "json");
		setShareValue("path", "data.link");
		fetchMock.mockResolvedValueOnce(json({ data: { link: LINK } }));
		expect(await uploadPhoto(photo(), shareConfig())).toBe(LINK);
		fetchMock.mockResolvedValueOnce(json({ data: { link: "http://insecure.example.com/a.jpg" } }));
		await expect(uploadPhoto(photo(), shareConfig())).rejects.toThrow("isn't an https address");
		fetchMock.mockResolvedValueOnce(json({ other: 1 }));
		await expect(uploadPhoto(photo(), shareConfig())).rejects.toThrow("no link in it");
	});

	it("never puts the key or the address in an error", async () => {
		fetchMock.mockResolvedValue(json({ error: "bad key sekret" }, 401));
		const error = await uploadPhoto(photo(), shareConfig()).catch((e: Error) => e);
		expect((error as Error).message).toContain("401");
		expect((error as Error).message).not.toContain("sekret");
		expect((error as Error).message).not.toContain("/upload");
		setShareValue("url", "http://elsewhere.example.com/");
		await expect(uploadPhoto(photo(), shareConfig())).rejects.toThrow("https://");
	});

	it("makes words safe for an address", () => {
		expect(slug("Café  Noël's Room!")).toBe("cafe-noel-s-room");
		expect(slug("")).toBe("");
	});

	it("reads the history, newest first, from a bare list or a path, and drops what isn't a link", async () => {
		setShareValue("historyUrl", "https://up.example.com/list");
		fetchMock.mockResolvedValue(json({ data: { photos: [
			"https://cdn.example.com/plain.jpg",
			{ url: LINK, title: "Old", subjects: "Sera, Alice", type: "selfie", room: "Cozy Room", date: "2026-01-02T00:00:00Z" },
			{ link: "https://cdn.example.com/new.jpg", subjects: ["Bea"], created: Date.UTC(2026, 5, 1) },
			{ url: "javascript:alert(1)" }, { title: "no link" }, 7,
		] } }));
		setShareValue("historyPath", "data.photos");
		const items = await fetchHistory(shareConfig());
		expect(new Headers(lastCall()[1]?.headers).get("Authorization")).toBe("Bearer sekret");
		expect(items.map(i => i.url)).toEqual(["https://cdn.example.com/new.jpg", LINK, "https://cdn.example.com/plain.jpg"]);
		expect(items[1].subjects).toEqual(["Sera", "Alice"]);
		expect(items[0].subjects).toEqual(["Bea"]);
		fetchMock.mockResolvedValue(json({ nope: true }));
		await expect(fetchHistory(shareConfig())).rejects.toThrow("wasn't a list");
		expect(historyItem(null)).toBeNull();
	});

	it("finds photos by any of their labels, and says them on one line", () => {
		const items = [
			historyItem({ url: LINK, subjects: ["Sera", "Alice"], type: "selfie", room: "Cozy Room", date: Date.UTC(2026, 11, 10, 12) })!,
			historyItem({ url: "https://cdn.example.com/b.jpg", subjects: ["Bea"], type: "foot pic", room: "Dungeon" })!,
		];
		expect(filterHistory(items, "alice").map(i => i.url)).toEqual([LINK]);
		expect(filterHistory(items, "foot dungeon")).toHaveLength(1);
		expect(filterHistory(items, "alice dungeon")).toHaveLength(0);
		expect(filterHistory(items, "  ")).toHaveLength(2);
		expect(captionOf(items[0])).toMatch(/^Sera, Alice · selfie · Cozy Room · .*2026$/);
		expect(captionOf(items[1])).toBe("Bea · foot pic · Dungeon");
	});

	describe("to a bucket", () => {
		/** What the account holds for Photolab, in its own block: not in the mod's settings, which are saved on every change. */
		const account = () => JSON.parse(String((player() as unknown as { ExtensionSettings?: Record<string, string> }).ExtensionSettings?.LSCG_Photolab || "{}")) as
			{ share?: Record<string, unknown>; vault?: { data: string; share?: boolean } };
		const bucket = () => {
			setShareValue("host", "r2");
			setShareValue("account", "acct123");
			setShareValue("bucket", "pics");
			setShareValue("accessKey", "AKID1234");
			setShareValue("secretKey", "s3cr3tvalue");
			setShareValue("publicBase", "https://pics.example.com/");
			setShareValue("prefix", "photos");
		};

		it("keeps what isn't secret with the account, and the keys and the endpoint in this browser", () => {
			bucket();
			setShareValue("endpoint", "https://s3.example.com");
			setShareValue("limit", ContentLevel.Exposed);
			const held = JSON.stringify(account());
			expect(account().share).toMatchObject({ account: "acct123", bucket: "pics", publicBase: "https://pics.example.com/", prefix: "photos", limit: ContentLevel.Exposed }); // the default host isn't stored
			expect(held).not.toMatch(/AKID1234|s3cr3tvalue|s3.example.com/);
			expect(JSON.stringify(player().LSCG)).not.toMatch(/acct123|pics|AKID1234|s3cr3tvalue/); // the mod's own settings carry none of it
			expect(ServerPlayerExtensionSettingsSync).toHaveBeenCalledWith("LSCG_Photolab");
			const local = localStorage.getItem("LSCG_1_PhotoShare")!;
			expect(local).toContain("AKID1234");
			expect(local).toContain("s3cr3tvalue");
			expect(local).toContain("s3.example.com");
			expect(local).not.toMatch(/pics|acct123/);
			expect(shareConfig()).toMatchObject({ bucket: "pics", accessKey: "AKID1234", endpoint: "https://s3.example.com" });
			// Back to a default, it's taken out of the account's settings rather than kept.
			setShareValue("limit", ContentLevel.Restrained);
			expect(account().share).not.toHaveProperty("limit");
		});

		it("never sends it to the room", () => {
			bucket();
			expect(JSON.stringify(core.publicSettings)).not.toMatch(/acct123|pics.example|AKID1234|s3cr3tvalue/);
			expect(core.publicSettings.PhotoArtModule).toEqual({ enabled: false, allowance: "Nobody" });
		});

		it("on a new browser has the setup from the account but isn't ready until the keys are entered", () => {
			bucket();
			localStorage.clear(); // another browser: the account's settings come along, the keys don't
			expect(shareConfig()).toMatchObject({ host: "r2", bucket: "pics", publicBase: "https://pics.example.com/" });
			expect(shareConfigured(shareConfig())).toBe(false);
			setShareValue("accessKey", "AKID1234");
			setShareValue("secretKey", "s3cr3tvalue");
			expect(shareConfigured(shareConfig())).toBe(true);
		});

		it("moves what an earlier version kept only in this browser over to the account, leaving the keys", () => {
			localStorage.setItem("LSCG_1_PhotoShare", JSON.stringify({ host: "r2", account: "acct123", bucket: "old", limit: 3, accessKey: "AKID1234", secretKey: "s3cr3tvalue", endpoint: "https://s3.example.com" }));
			(player() as unknown as { ExtensionSettings: Record<string, string> }).ExtensionSettings = { LSCG_Photolab: JSON.stringify({ share: { bucket: "newer" } }) }; // the account already has this one
			migrateShare();
			expect(account().share).toEqual({ bucket: "newer", host: "r2", account: "acct123", limit: 3 });
			expect(JSON.parse(localStorage.getItem("LSCG_1_PhotoShare")!)).toEqual({ accessKey: "AKID1234", secretKey: "s3cr3tvalue", endpoint: "https://s3.example.com" });
			expect(shareConfig().bucket).toBe("newer");
			migrateShare(); // nothing more to move
			expect(account().share).toEqual({ bucket: "newer", host: "r2", account: "acct123", limit: 3 });
		});

		it("moves what a development version kept in the mod's own settings into the account's block", () => {
			(photos.settings as unknown as { share?: unknown }).share = { bucket: "early", prefix: "p" };
			migrateShare();
			expect(account().share).toEqual({ host: "custom", bucket: "early", prefix: "p" }); // beside what the account had
			expect((photos.settings as unknown as { share?: unknown }).share).toBeUndefined();
		});

		it("locks settings with a passphrase, and opens them only with it", async () => {
			const secrets = { backends: { openai: { key: "sk-1234", limit: 2 } }, share: { accessKey: "AKID1234", secretKey: "s3cr3tvalue", endpoint: "https://s3.example.com" } };
			const vault = await sealVault(secrets, "correct horse battery", 1000);
			expect(JSON.stringify(vault)).not.toMatch(/sk-1234|AKID1234|s3cr3tvalue|s3\.example/);
			expect(vault).toMatchObject({ v: 1, iter: 1000 });
			expect(await openVault(vault, "correct horse battery")).toEqual(secrets);
			await expect(openVault(vault, "correct horse batterY")).rejects.toThrow("doesn't open the saved keys");
			await expect(openVault({ ...vault, data: vault.data.slice(0, -4) + "AAAA" }, "correct horse battery")).rejects.toThrow("doesn't open");
			await expect(openVault({ ...vault, v: 2 } as never, "correct horse battery")).rejects.toThrow("can't read");
			// Locked twice, it's not the same bytes: nothing to compare between copies.
			const second = await sealVault(secrets, "correct horse battery", 1000);
			expect(second.salt).not.toBe(vault.salt);
			expect(second.data).not.toBe(vault.data);
			await expect(sealVault(secrets, "short", 1000)).rejects.toThrow("at least 10 characters");
		});

		it("unlocks only the backends there are, whatever else the locked copy names", async () => {
			bucket();
			// A copy can hold any names; "constructor" and "__proto__" are ones every object has.
			localStorage.setItem("LSCG_1_PhotoArt", '{"openai":{"key":"sk-secret"},"constructor":{"key":"evil"},"toString":{"key":"evil"},"__proto__":{"key":"evil"}}');
			await saveSecrets("correct horse battery");
			localStorage.clear();
			await unlockSecrets("correct horse battery");
			const kept = JSON.parse(localStorage.getItem("LSCG_1_PhotoArt")!);
			expect(Object.keys(kept)).toEqual(["openai"]);
			expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
			expect(backendConfig("openai").key).toBe("sk-secret");
		});

		it("asks for the passphrase on logging in, in a browser that has none of it, unless told not to", async () => {
			bucket();
			setBackendValue("openai", "key", "sk-secret");
			await saveSecrets("correct horse battery");
			const prompt = () => document.querySelector<HTMLDialogElement>('dialog[aria-label="Unlock Photolab"]');
			const login = () => { photos.load(); vi.advanceTimersByTime(1000); };
			const press = (text: string) => Array.from(prompt()!.querySelectorAll("button")).find(b => b.textContent === text)!.click();
			vi.useFakeTimers();
			onTestFinished(() => { photos.unload(); vi.useRealTimers(); });
			(player().LSCG as any).PhotoArtModule.enabled = true;

			login(); // this browser has its own
			expect(prompt()).toBeNull();

			localStorage.clear();
			(player().LSCG as any).PhotoArtModule.enabled = false;
			login();
			expect(prompt()).toBeNull();

			(player().LSCG as any).PhotoArtModule.enabled = true;
			login();
			press("Not now");
			login(); // asked again next time
			press("Don't ask on this browser");
			expect(prompt()).toBeNull();
			login();
			expect(prompt()).toBeNull();
			expect(needsUnlock()).toBe(true);
		});

		it("keeps every key and setting with the account, locked, and brings them back in a browser that has none", async () => {
			bucket();
			setShareValue("endpoint", "https://s3.example.com");
			setBackendValue("openai", "key", "sk-secret");
			setBackendValue("openai", "limit", ContentLevel.Restrained);
			setBackendValue("custom", "url", "https://hook.example.com/x");
			setBackendValue("novelai", "key", "nai-secret");
			setBackendValue("novelai", "styleImage", "data:image/jpeg;base64,AAAA");
			expect(needsUnlock()).toBe(false); // it's all right here
			await expect(saveSecrets("too short")).rejects.toThrow("at least 10 characters");
			expect(accountVault()).toBeUndefined();
			await saveSecrets("correct horse battery");
			expect(accountVault()).toMatchObject({ v: 1, share: true });
			expect(JSON.stringify(account())).not.toMatch(/AKID1234|s3cr3tvalue|s3\.example\.com|sk-secret|nai-secret|hook\.example\.com|AAAA/);
			// The locked copy is in the account's own block, so the mod's settings, which are saved over and over, don't carry it.
			expect(JSON.stringify(player().LSCG)).not.toContain(accountVault()!.data);
			expect(JSON.stringify(core.publicSettings)).not.toContain(accountVault()!.data);

			// A private window, or another browser: the account's settings, and none of what was kept in the browser.
			localStorage.clear();
			expect(needsUnlock()).toBe(true);
			expect(shareLocked()).toBe(true);
			expect(shareConfigured(shareConfig())).toBe(false);
			expect(backendConfig("openai").key).toBeUndefined();
			await expect(unlockSecrets("not the passphrase")).rejects.toThrow("doesn't open");
			expect(needsUnlock()).toBe(true);
			await unlockSecrets("correct horse battery");
			expect(needsUnlock()).toBe(false);
			expect(shareLocked()).toBe(false);
			expect(shareConfig()).toMatchObject({ accessKey: "AKID1234", secretKey: "s3cr3tvalue", endpoint: "https://s3.example.com", bucket: "pics" });
			expect(shareConfigured(shareConfig())).toBe(true);
			expect(backendConfig("openai")).toMatchObject({ key: "sk-secret", limit: ContentLevel.Restrained });
			expect(backendConfig("custom").url).toBe("https://hook.example.com/x");
			expect(backendConfig("novelai").key).toBe("nai-secret");
			expect(backendConfig("novelai").styleImage).toBeUndefined(); // too big to keep with the account

			forgetSecrets();
			expect(accountVault()).toBeUndefined();
			expect(backendConfig("openai").key).toBe("sk-secret"); // this browser keeps its own
			await expect(unlockSecrets("correct horse battery")).rejects.toThrow("Nothing is saved");
		});

		it("says where the keys stand: here only, locked, saved, changed since, or taken away", async () => {
			const states = () => Object.fromEntries(keyStatus().items.map(item => [item.name, item.state]));
			localStorage.clear();
			expect(keyStatus()).toEqual({ state: "empty", items: [] });
			bucket();
			setBackendValue("openai", "key", "sk-secret");
			// Nothing locked yet: it's in this browser alone.
			expect(keyStatus().state).toBe("unsaved");
			expect(states()).toMatchObject({ Sharing: "unsaved" });
			expect(Object.values(states())).toEqual(["unsaved", "unsaved"]);
			await saveSecrets("correct horse battery");
			expect(keyStatus().state).toBe("saved");
			expect(Object.values(states())).toEqual(["saved", "saved"]);
			expect(keyStatus().savedAt).toBeGreaterThan(0);
			// An edit, or a new key, is a change the account doesn't have.
			setBackendValue("openai", "key", "sk-other");
			setBackendValue("novelai", "key", "nai-secret");
			expect(keyStatus().state).toBe("changed");
			expect(Object.values(states()).sort()).toEqual(["changed", "saved", "unsaved"]);
			// Put back, it's the same again; the order values were set in doesn't matter.
			setBackendValue("openai", "key", "sk-secret");
			setBackendValue("novelai", "key", "");
			expect(keyStatus().state).toBe("saved");
			// Taken away here: still in the locked copy.
			setBackendValue("openai", "key", "");
			expect(keyStatus().state).toBe("changed");
			expect(Object.values(states())).toContain("missing");
			// A browser with none of its own: locked, and opening it makes it the same as the copy.
			localStorage.clear();
			expect(keyStatus()).toMatchObject({ state: "locked", items: [] });
			await unlockSecrets("correct horse battery");
			expect(keyStatus().state).toBe("saved");
			setBackendValue("openai", "key", "changed again");
			expect(keyStatus().state).toBe("changed");
			// What the account holds is gone, so everything here is just here.
			forgetSecrets();
			expect(keyStatus().state).toBe("unsaved");
			setKeepLocal(true);
			expect(keyStatus().state).toBe("local");
			expect(Object.values(states()).every(state => state === "here")).toBe(true);
			// None of it tells a key from another: only that it changed.
			expect(localStorage.getItem("LSCG_1_PhotoSaved") ?? "").not.toMatch(/sk-|nai-|AKID1234|s3cr3tvalue/);
		});

		it("keeps everything in this browser if asked, and goes back to syncing when turned off", async () => {
			bucket();
			setBackendValue("openai", "key", "sk-secret");
			await saveSecrets("correct horse battery");
			expect(account().share).toBeDefined();
			expect(account().vault).toBeDefined();
			setKeepLocal(true);
			expect(keepsLocal()).toBe(true);
			// What the account held comes here, and the account keeps none of it, nor the locked copy.
			expect(account()).toEqual({});
			expect(accountVault()).toBeUndefined();
			expect(JSON.stringify(player().LSCG)).not.toMatch(/acct123|pics|AKID1234|sk-secret/);
			expect(shareConfig()).toMatchObject({ account: "acct123", bucket: "pics", publicBase: "https://pics.example.com/", accessKey: "AKID1234" });
			expect(localStorage.getItem("LSCG_1_PhotoShare")).toContain("acct123");
			expect(needsUnlock()).toBe(false);
			// From then on it's all written here.
			setShareValue("bucket", "other");
			expect(account()).toEqual({});
			expect(shareConfig().bucket).toBe("other");
			migrateShare();
			expect(account()).toEqual({});
			await expect(saveSecrets("correct horse battery")).rejects.toThrow("keep everything in this browser only");
			// Turned off, the synced settings go back to the account, and the keys stay here.
			setKeepLocal(false);
			expect(account().share).toMatchObject({ account: "acct123", bucket: "other" });
			expect(account().share).not.toHaveProperty("accessKey");
			expect(JSON.parse(localStorage.getItem("LSCG_1_PhotoShare")!)).toMatchObject({ accessKey: "AKID1234", secretKey: "s3cr3tvalue" });
			expect(JSON.parse(localStorage.getItem("LSCG_1_PhotoShare")!)).not.toHaveProperty("bucket");
			expect(shareConfig().bucket).toBe("other");
		});

		it("saves only what's there, and not more than the account can hold", async () => {
			localStorage.clear(); // the setup around these tests has put a host in
			await expect(saveSecrets("correct horse battery")).rejects.toThrow("no keys or settings in this browser");
			setBackendValue("comfyui", "workflow", "x".repeat(200_000));
			await expect(saveSecrets("correct horse battery")).rejects.toThrow("too big to keep with your account");
			expect(accountVault()).toBeUndefined();
		});

		it("has no sharing keys to unlock for a custom host, or if the saved copy has none", async () => {
			bucket();
			await saveSecrets("correct horse battery");
			localStorage.clear();
			setShareValue("host", "custom");
			expect(shareLocked()).toBe(false);
			setShareValue("host", "r2");
			forgetSecrets();
			setBackendValue("openai", "key", "sk-secret");
			await saveSecrets("correct horse battery");
			expect(accountVault()?.share).toBe(false);
			localStorage.clear();
			expect(needsUnlock()).toBe(true);
			expect(shareLocked()).toBe(false); // it wouldn't help
		});

		it("signs a request the way AWS documents it", async () => {
			// The example "GET Object" request in AWS's Signature Version 4 guide.
			const headers = await signRequest({
				method: "GET", url: "https://examplebucket.s3.amazonaws.com/test.txt", region: "us-east-1",
				accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
				now: new Date(Date.UTC(2013, 4, 24)), headers: { Range: "bytes=0-9" },
				payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			});
			expect(headers.Authorization).toContain("Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request");
			expect(headers.Authorization).toContain("SignedHeaders=host;range;x-amz-content-sha256;x-amz-date");
			expect(headers.Authorization).toContain("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
		});

		it("needs the account, bucket, both keys and a public address before it's ready", () => {
			setShareValue("host", "r2");
			expect(shareConfigured(shareConfig())).toBe(false);
			bucket();
			expect(shareConfigured(shareConfig())).toBe(true);
			expect(historyAvailable(shareConfig())).toBe(true);
			setShareValue("history", false);
			expect(historyAvailable(shareConfig())).toBe(false);
			setShareValue("account", "");
			expect(shareConfigured(shareConfig())).toBe(false);
			setShareValue("host", "s3");
			expect(shareConfigured(shareConfig())).toBe(false); // no endpoint
			setShareValue("endpoint", "https://s3.example.com");
			expect(shareConfigured(shareConfig())).toBe(true);
		});

		it("puts the file in the bucket, signed, under the folder, with a short name and its labels kept with it", async () => {
			bucket();
			fetchMock.mockResolvedValue(new Response("", { status: 200 }));
			const link = await uploadPhoto(photo(), shareConfig(), labels);
			const [url, init] = lastCall();
			const key = /^https:\/\/acct123\.r2\.cloudflarestorage\.com\/pics\/(photos\/sera-alice_[0-9a-z]{10}\.png)$/.exec(url)![1];
			// The room, the date and the rest aren't in the name, but travel with the file, under the same photo name.
			const meta = JSON.parse(decodeURIComponent(new Headers(init?.headers).get("x-amz-meta-lscg")!));
			expect(meta).toMatchObject({ v: 1, t: "Selfie with Alice", s: ["Sera", "Alice"], y: "selfie", r: "Cozy Room", d: labels.date });
			expect(key).toContain(`_${meta.g}.png`);
			expect(new Headers(init?.headers).get("Authorization")).toContain("SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-meta-lscg,");
			expect(init?.method).toBe("PUT");
			const headers = new Headers(init?.headers);
			expect(headers.get("Authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID1234\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-meta-lscg, Signature=[0-9a-f]{64}$/);
			expect(headers.get("x-amz-content-sha256")).toBe("UNSIGNED-PAYLOAD");
			expect(headers.get("Content-Type")).toBe("image/png");
			expect(link).toBe(`https://pics.example.com/${key}`);
		});

		it("takes a file back out of the bucket by its link, signed, and says when it can't", async () => {
			bucket();
			fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
			expect(await removeUpload("https://pics.example.com/photos/a%20b.png", shareConfig())).toBe(true);
			const [url, init] = lastCall();
			expect(url).toBe("https://acct123.r2.cloudflarestorage.com/pics/photos/a%20b.png");
			expect(init?.method).toBe("DELETE");
			expect(new Headers(init?.headers).get("Authorization")).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID1234\//);
			// Not one of this bucket's files, or not allowed: an error without the keys in it.
			await expect(removeUpload("https://elsewhere.example.com/x.png", shareConfig())).rejects.toThrow("isn't under this bucket");
			// Under its address, but pointing out of the folder it's in, or at nothing: refused before anything is sent.
			fetchMock.mockClear();
			for (const odd of ["https://pics.example.com/../other/x.png", "https://pics.example.com/photos/%2E%2E/x.png", "https://pics.example.com/a/./b.png", "https://pics.example.com/%E0%A4%A", "https://pics.example.com/"])
				await expect(removeUpload(odd, shareConfig()), odd).rejects.toThrow("isn't a file in this bucket");
			expect(fetchMock).not.toHaveBeenCalled();
			fetchMock.mockResolvedValue(new Response("<Error><Code>AccessDenied</Code><Message>nope s3cr3tvalue</Message></Error>", { status: 403 }));
			const failure = await removeUpload("https://pics.example.com/x.png", shareConfig()).catch((e: Error) => e);
			expect((failure as Error).message).toContain("AccessDenied");
			expect((failure as Error).message).not.toContain("s3cr3tvalue");
			// A host of your own has no way to be asked.
			setShareValue("host", "custom");
			expect(await removeUpload("https://pics.example.com/x.png", shareConfig())).toBe(false);
		});

		it("names the file with nothing but a random name where labels are off", async () => {
			expect(objectName("abc", "jpg")).toBe("abc.jpg");
			expect(objectName("abc", "jpg", { ...labels, subjects: [], room: "" })).toBe("photo_abc.jpg");
			expect(objectName("abc", "jpg", labels)).toBe("sera-alice_abc.jpg");
			// A picture made from a photo has the photo's name and its own number.
			expect(objectName("abc", "jpg", { ...labels, n: 2 })).toBe("sera-alice_abc-2.jpg");
			expect(objectName("abc", "jpg", { ...labels, type: "foot pic" })).toBe("sera-alice_abc.jpg"); // the kind of photo is only kept with the file
			expect(objectName("abc", "jpg", { ...labels, subjects: ["A very long name ".repeat(5)] }).length).toBeLessThan(60);
		});

		it("reads a file's labels back out of its name", () => {
			const item = itemFromKey("photos/2026-12-10__cozy-room__sera~alice__selfie__abc.jpg", "https://pics.example.com/x.jpg");
			expect(item).toMatchObject({ subjects: ["Sera", "Alice"], type: "Selfie", room: "Cozy Room" });
			expect(item.date).toBe(Date.parse("2026-12-10T12:00:00Z"));
			expect(itemFromKey("photos/random.jpg", "https://pics.example.com/r.jpg", 5)).toEqual({ url: "https://pics.example.com/r.jpg", subjects: [], date: 5 });
			const none = itemFromKey("2026-12-10____selfie__abc.jpg", "https://pics.example.com/n.jpg");
			expect(none.room).toBeUndefined();
			// The short names say what they can, and which photo it is, and which picture made from it.
			expect(itemFromKey("photos/sera-alice_k3f9a2xq7m.jpg", "u", 5)).toEqual({ url: "u", title: "Sera Alice", subjects: [], date: 5, ref: "k3f9a2xq7m", n: undefined });
			expect(itemFromKey("sera-alice_k3f9a2xq7m-2.jpg", "u")).toMatchObject({ ref: "k3f9a2xq7m", n: 2 });
		});

		it("lists the bucket's photos, newest first, as links on the public address", async () => {
			bucket();
			fetchMock.mockResolvedValue(new Response(`<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
				<Contents><Key>photos/2026-12-01__dungeon__bea__foot-pic__aaa.jpg</Key><LastModified>2026-12-01T10:00:00.000Z</LastModified></Contents>
				<Contents><Key>photos/notes.txt</Key><LastModified>2026-12-09T10:00:00.000Z</LastModified></Contents>
				<Contents><Key>photos/2026-12-10__cozy-room__sera~alice__selfie__bbb.jpg</Key><LastModified>2026-12-10T10:00:00.000Z</LastModified></Contents>
			</ListBucketResult>`));
			const items = await fetchHistory(shareConfig());
			const [url, init] = fetchMock.mock.calls[0];
			expect(url).toBe("https://acct123.r2.cloudflarestorage.com/pics?list-type=2&max-keys=1000&prefix=photos%2F");
			expect(init?.method).toBe("GET");
			expect(items.map(i => i.url)).toEqual([
				"https://pics.example.com/photos/2026-12-10__cozy-room__sera~alice__selfie__bbb.jpg",
				"https://pics.example.com/photos/2026-12-01__dungeon__bea__foot-pic__aaa.jpg",
			]);
			expect(items[0].subjects).toEqual(["Sera", "Alice"]);
			expect(items[1].type).toBe("Foot Pic");
		});

		it("reads the labels kept with the newest files, and groups what came from one photo", async () => {
			bucket();
			const meta = (body: object) => encodeURIComponent(JSON.stringify({ v: 1, ...body }));
			fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
				if (init?.method === "HEAD") {
					if (url.includes("sera_k3f9a2xq7m.jpg")) return new Response(null, { headers: { "x-amz-meta-lscg": meta({ t: "Foot pic", s: ["Sera"], y: "foot pic", r: "Cozy Room", d: Date.UTC(2026, 11, 1, 10), g: "k3f9a2xq7m" }) } });
					if (url.includes("sera_k3f9a2xq7m-1.jpg")) return new Response(null, { headers: { "x-amz-meta-lscg": meta({ t: "Foot pic", s: ["Sera"], y: "foot pic", r: "Cozy Room", d: Date.UTC(2026, 11, 1, 10, 5), g: "k3f9a2xq7m", n: 1 }) } });
					return new Response(null); // one with no details, or a bucket that doesn't expose them
				}
				return new Response(`<ListBucketResult>
					<Contents><Key>photos/sera_k3f9a2xq7m.jpg</Key><LastModified>2026-12-01T10:00:00.000Z</LastModified></Contents>
					<Contents><Key>photos/sera_k3f9a2xq7m-1.jpg</Key><LastModified>2026-12-01T10:05:00.000Z</LastModified></Contents>
					<Contents><Key>photos/bea_zzzzzz1234.jpg</Key><LastModified>2026-11-01T10:00:00.000Z</LastModified></Contents>
				</ListBucketResult>`);
			});
			const items = await fetchHistory(shareConfig());
			const head = fetchMock.mock.calls.filter(([, init]) => init?.method === "HEAD");
			expect(head).toHaveLength(3);
			expect(new Headers(head[0][1]?.headers).get("Authorization")).toMatch(/^AWS4-HMAC-SHA256 /);
			const same = items.filter(item => item.ref === "k3f9a2xq7m");
			expect(same.map(item => item.n)).toEqual([1, undefined]);
			expect(same[0]).toMatchObject({ room: "Cozy Room", subjects: ["Sera"], type: "foot pic", date: Date.UTC(2026, 11, 1, 10, 5) });
			// What has no details still shows what its name says.
			expect(items.at(-1)).toMatchObject({ title: "Bea", ref: "zzzzzz1234", subjects: [] });
			expect(filterHistory(items, "k3f9a2xq7m")).toHaveLength(2);
			expect(filterHistory(items, "cozy")).toHaveLength(2);
			expect(captionOf(same[0])).toContain("rendering 1");
		});

		it("stacks what the bucket lists, using the labels kept with each file where it has them", async () => {
			bucket();
			const meta = (body: object) => encodeURIComponent(JSON.stringify({ v: 1, ...body }));
			fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
				if (init?.method === "HEAD") {
					// Only a picture's labels could be read: the photo's file says what its name does.
					if (url.includes("sera_k3f9a2xq7m-2.jpg")) return new Response(null, { headers: { "x-amz-meta-lscg": meta({ t: "Foot Pic", s: ["Sera", "Alice"], y: "foot pic", r: "Cozy Room", d: Date.UTC(2026, 11, 1, 10, 9), g: "k3f9a2xq7m", n: 2 }) } });
					return new Response(null);
				}
				return new Response(`<ListBucketResult>
					<Contents><Key>photos/sera_k3f9a2xq7m-2.jpg</Key><LastModified>2026-12-01T10:09:00.000Z</LastModified></Contents>
					<Contents><Key>photos/sera_k3f9a2xq7m.jpg</Key><LastModified>2026-12-01T10:00:00.000Z</LastModified></Contents>
					<Contents><Key>photos/sera_k3f9a2xq7m-1.jpg</Key><LastModified>2026-12-01T10:05:00.000Z</LastModified></Contents>
					<Contents><Key>photos/2026-11-01__dungeon__bea__foot-pic__aaa.jpg</Key><LastModified>2026-11-01T10:00:00.000Z</LastModified></Contents>
				</ListBucketResult>`);
			});
			const stacks = stacksFromHistory(await fetchHistory(shareConfig()));
			expect(stacks).toHaveLength(2);
			expect(stacks[0].items.map(i => [i.label, i.url.split("/").pop()])).toEqual([["Photo", "sera_k3f9a2xq7m.jpg"], ["Rendering 1", "sera_k3f9a2xq7m-1.jpg"], ["Rendering 2", "sera_k3f9a2xq7m-2.jpg"]]);
			// What one file knows is the stack's, and when the stack was taken is when its photo was.
			expect(stacks[0]).toMatchObject({ title: "Foot Pic", subjects: ["Sera", "Alice"], type: "foot pic", room: "Cozy Room", date: Date.parse("2026-12-01T10:00:00.000Z") });
			expect(stacks[1]).toMatchObject({ subjects: ["Bea"], room: "Dungeon", items: [{ label: "Photo" }] }); // an older name, with no number, is a stack of one
			expect(filterStacks(stacks, "cozy", "Alice")).toHaveLength(1);
			expect(filterStacks(stacks, "", "Bea")).toHaveLength(1);
		});

		it("says what the bucket answered, without the keys", async () => {
			bucket();
			fetchMock.mockResolvedValue(new Response("<Error><Code>SignatureDoesNotMatch</Code><Message>Check AKID1234 and s3cr3tvalue</Message></Error>", { status: 403 }));
			const error = await uploadPhoto(photo(), shareConfig(), labels).catch((e: Error) => e);
			expect((error as Error).message).toContain("403");
			expect((error as Error).message).toContain("SignatureDoesNotMatch");
			expect((error as Error).message).not.toMatch(/AKID1234|s3cr3tvalue/);
			setShareValue("account", "not an id/");
			await expect(uploadPhoto(photo(), shareConfig(), labels)).rejects.toThrow("account ID");
		});
	});

	describe("in the flyout", () => {
		const panel = () => document.querySelector<HTMLElement>('[aria-label="Photos"]')!;
		const button = (label: string) => Array.from(panel().querySelectorAll("button")).find(b => b.textContent === label || b.getAttribute("aria-label") === label)!;
		const check = { level: ContentLevel.Clothed, who: [1] };
		const sharer = (over: Partial<PhotoSharer> = {}): PhotoSharer => ({
			ready: () => true, locked: () => false, unlock: vi.fn(async () => undefined), blocked: () => null, upload: vi.fn(async () => LINK), hasHistory: () => false,
			history: vi.fn(async () => []), people: () => [{ id: 2, name: "Alice" }], toRoom: vi.fn(), toPerson: vi.fn(() => null), ...over,
		});
		const take = () => photoPanel.add(photo(), "Your photo", undefined, { check, labels });
		afterEach(() => { photoPanel.sharer = null; });

		it("offers nothing until there is somewhere to upload to", () => {
			photoPanel.sharer = null;
			take();
			expect(button("Share")).toBeUndefined();
			photoPanel.sharer = sharer({ ready: () => false });
			photoPanel.update(photoPanel.current!, { note: "" });
			expect(button("Share")).toBeUndefined();
		});

		it("uploads once, as the photo comes, and then only shares it", async () => {
			const s = photoPanel.sharer = sharer();
			const entry = take();
			await vi.waitFor(() => expect(entry.link).toBe(LINK));
			expect(entry.note).toBe(""); // nothing said about an upload that went to plan
			openMenu("Share");
			inMenu("The room").click();
			await vi.waitFor(() => expect(s.toRoom).toHaveBeenCalledWith(LINK));
			expect(s.upload).toHaveBeenCalledOnce();
			expect(vi.mocked(s.upload).mock.calls[0][1]).toMatchObject({ ...labels, n: undefined });
			expect(vi.mocked(s.upload).mock.calls[0][1]?.ref).toMatch(/^[0-9a-z]{10}$/);
			expect(entry.link).toBe(LINK);
			expect(entry.note).toBe("Shared with the room.");
			expect(button("Upload")).toBeUndefined();
			expect(button("Copy link")).toBeTruthy();
			expect(menuOf()).toBeNull(); // it closed once it was used
			openMenu("Share");
			inMenu("The room").click();
			await vi.waitFor(() => expect(s.toRoom).toHaveBeenCalledTimes(2));
			expect(s.upload).toHaveBeenCalledOnce();
		});

		it("gives a photo and the pictures made from it one name, and each picture its number", async () => {
			const s = photoPanel.sharer = sharer();
			const entry = take();
			await vi.waitFor(() => expect(entry.link).toBe(LINK));
			photoPanel.add(new Blob(["made one"], { type: "image/png" }), "Your photo", entry);
			photoPanel.add(new Blob(["made two"], { type: "image/png" }), "Your photo", entry);
			await vi.waitFor(() => expect(s.upload).toHaveBeenCalledTimes(3));
			const sent = vi.mocked(s.upload).mock.calls.map(([, sentLabels]) => sentLabels);
			expect(sent.map(l => l?.n)).toEqual([undefined, 1, 2]);
			expect(new Set(sent.map(l => l?.ref)).size).toBe(1);
			// Kept as it was taken, so the next time it's the same.
			expect(entry.labels!.n).toBeUndefined();
		});

		it("brings the flyout up for a new photo, and not again for a rendering landing in it", () => {
			const animate = vi.fn();
			const original = HTMLElement.prototype.animate;
			HTMLElement.prototype.animate = animate as never;
			try {
				const entry = take();
				expect(animate).toHaveBeenCalledTimes(1);
				photoPanel.add(photo(), "A rendering", entry, undefined, "prompt", "OpenAI", undefined, 0);
				photoPanel.add(photo(), "Another", entry, undefined, "prompt", "Gemini", undefined, 1);
				expect(animate).toHaveBeenCalledTimes(1);
				expect(panel().isConnected).toBe(true);
				// Closed meanwhile, it does come up again to show it.
				photoPanel.close();
				photoPanel.add(photo(), "A late one", entry, undefined, "prompt", "OpenAI", undefined, 0);
				expect(animate).toHaveBeenCalledTimes(2);
			} finally {
				HTMLElement.prototype.animate = original;
			}
		});

		it("keeps renderings in the order the backends are set to, however they come back, with their numbers staying their own", () => {
			const entry = take();
			const stripOf = () => Array.from(panel().querySelectorAll(".lscg-photo-strip > *")).map(el => el.classList.contains("lscg-photo-pending") ? el.getAttribute("aria-label") : el.getAttribute("aria-label"))
				.filter(label => label !== "Make another rendering");
			const stopFirst = photoPanel.pending(entry, "First", 0);
			const stopSecond = photoPanel.pending(entry, "Second", 1);
			const stopThird = photoPanel.pending(entry, "Third", 2);
			expect(stripOf()).toEqual(["Photo", "Waiting for First", "Waiting for Second", "Waiting for Third"]);
			// The last listed answers first: it waits at the end, and the ones before it still wait ahead of it.
			stopThird();
			photoPanel.add(photo(), "t", entry, undefined, "p", "Third", undefined, 2);
			expect(stripOf()).toEqual(["Photo", "Waiting for First", "Waiting for Second", "Rendering"]);
			stopFirst();
			photoPanel.add(photo(), "f", entry, undefined, "p", "First", undefined, 0);
			expect(entry.renders.map(r => r.from)).toEqual(["First", "Third"]);
			expect(stripOf()).toEqual(["Photo", "Rendering 1", "Waiting for Second", "Rendering 2"]);
			stopSecond();
			photoPanel.add(photo(), "s", entry, undefined, "p", "Second", undefined, 1);
			expect(entry.renders.map(r => r.from)).toEqual(["First", "Second", "Third"]);
			// What each is called when it's uploaded stays with it, in the order they came back, so a name is never used twice.
			expect(entry.renders.map(r => r.n)).toEqual([2, 3, 1]);
			expect(entry.renders[entry.shown].from).toBe("Second"); // the one that just came in is the one showing
			// Another from the same backend goes after the one it already has.
			photoPanel.add(photo(), "again", entry, undefined, "p", "First", undefined, 0);
			expect(entry.renders.map(r => r.from)).toEqual(["First", "First", "Second", "Third"]);
			expect(new Set(entry.renders.map(r => r.n)).size).toBe(4);
		});

		it("sends the link to the person chosen", async () => {
			const s = photoPanel.sharer = sharer();
			const entry = take();
			expect(button("Upload")).toBeUndefined();
			expect((button("Uploading…") as HTMLButtonElement).disabled).toBe(true); // the first upload is on its way, and sharing waits for it
			await vi.waitFor(() => expect(button("Share")).toBeTruthy());
			openMenu("Share");
			inMenu("Alice").click();
			await vi.waitFor(() => expect(s.toPerson).toHaveBeenCalledWith(2, LINK));
			expect(s.upload).toHaveBeenCalledOnce();
			expect(entry.note).toBe("Sent to Alice.");
			vi.mocked(s.toPerson).mockReturnValue("They've left the room.");
			openMenu("Share");
			inMenu("Alice").click();
			await vi.waitFor(() => expect(entry.note).toBe("They've left the room."));
		});

		it("uploads nothing, and says why, where the photo may not be shared", async () => {
			const s = photoPanel.sharer = sharer({ blocked: () => "Alice doesn't allow photos of them to be sent outside the game." });
			const entry = take();
			expect(entry.note).toBe(""); // not uploaded by itself, and not nagging about it
			openMenu("Share");
			inMenu("The room").click();
			await vi.waitFor(() => expect(entry.note).toContain("Alice doesn't allow"));
			button("Upload").click();
			expect(s.upload).not.toHaveBeenCalled();
			expect(s.toRoom).not.toHaveBeenCalled();
		});

		it("uploads each photo and each picture made from it as it comes", async () => {
			const s = photoPanel.sharer = sharer();
			const entry = take();
			await vi.waitFor(() => expect(entry.link).toBe(LINK));
			vi.mocked(s.upload).mockResolvedValue("https://cdn.example.com/render.jpg");
			photoPanel.add(photo(), "Your picture", entry);
			await vi.waitFor(() => expect(entry.renders[0].link).toBe("https://cdn.example.com/render.jpg"));
			expect(s.upload).toHaveBeenCalledTimes(2);
			expect(entry.link).toBe(LINK); // the photo keeps its own
		});

		it("says what went wrong with an upload, and can be tried again", async () => {
			const upload = vi.fn<PhotoSharer["upload"]>().mockRejectedValueOnce(new Error("host.example.com answered 500")).mockResolvedValue(LINK);
			photoPanel.sharer = sharer({ upload });
			const entry = take();
			await vi.waitFor(() => expect(entry.note).toBe("Couldn't upload it: host.example.com answered 500"));
			button("Upload").click();
			await vi.waitFor(() => expect(entry.link).toBe(LINK));
		});

		it("keeps the link and what the photo shows with it in storage", async () => {
			const rows = new Map<number, SavedPhoto>();
			const store: PhotoStore = { load: async () => [...rows.values()], put: async p => { rows.set(p.id, p); }, remove: async id => { rows.delete(id); }, clear: async () => { rows.clear(); } };
			await photoPanel.keep(store);
			photoPanel.sharer = sharer();
			const entry = take();
			await vi.waitFor(() => expect(rows.get(entry.id)?.link).toBe(LINK));
			expect(rows.get(entry.id)?.check).toEqual(check);
			expect(rows.get(entry.id)?.labels).toEqual({ ...labels, ref: entry.labels!.ref });
			expect(entry.labels!.ref).toMatch(/^[0-9a-z]{10}$/);
			photoPanel.close();
			await photoPanel.keep(store);
			expect(photoPanel.current?.link).toBe(LINK);
			expect(photoPanel.current?.labels?.room).toBe("Cozy Room");
			await photoPanel.keep(null);
		});

		it("asks for the passphrase to unlock keys saved with the account, and then offers sharing", async () => {
			const unlock = vi.fn<PhotoSharer["unlock"]>().mockRejectedValueOnce(new Error("That passphrase doesn't open the saved keys.")).mockResolvedValue(undefined);
			let locked = true;
			photoPanel.sharer = sharer({ ready: () => !locked, locked: () => locked, unlock: async p => { await unlock(p); locked = false; } });
			take();
			expect(button("Share")).toBeUndefined();
			HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
			button("Unlock sharing").click();
			const dialog = document.querySelector<HTMLElement>('dialog[aria-label="Unlock sharing"]')!;
			const input = dialog.querySelector<HTMLInputElement>("input")!;
			const go = Array.from(dialog.querySelectorAll("button")).find(b => b.textContent === "Unlock")!;
			input.value = "wrong one";
			go.click();
			await vi.waitFor(() => expect(dialog.textContent).toContain("doesn't open the saved keys"));
			expect(button("Unlock sharing")).toBeTruthy();
			input.value = "correct horse battery";
			go.click();
			await vi.waitFor(() => expect(button("Share")).toBeTruthy());
			expect(unlock).toHaveBeenLastCalledWith("correct horse battery");
			expect(button("Unlock sharing")).toBeUndefined();
			expect(document.querySelector('dialog[aria-label="Unlock sharing"]')).toBeNull();
		});

		describe("deleting", () => {
			let n = 0;
			const removable = (over: Partial<PhotoSharer> = {}) => sharer({
				upload: vi.fn(async () => `https://pics.example.com/${++n}.jpg`), canRemove: () => true, remove: vi.fn(async () => true), ...over,
			});
			/** A photo with two pictures, all uploaded. */
			const stackOfThree = async () => {
				const entry = take();
				photoPanel.add(photo(), "Your picture", entry, undefined, "one", "OpenAI");
				photoPanel.add(photo(), "Your picture", entry, undefined, "two", "NovelAI");
				await vi.waitFor(() => expect([entry, ...entry.renders].every(p => p.link)).toBe(true));
				return entry;
			};
			const askToDelete = (label: string) => { openMenu("More"); inMenu(label).click(); };
			beforeEach(() => { photoPanel.close(); });

			it("asks first, and keeps it if told to", async () => {
				photoPanel.sharer = removable();
				const entry = await stackOfThree();
				askToDelete("Delete this rendering");
				expect(menuOf()!.textContent).toContain("Delete this rendering?");
				expect(menuOf()!.textContent).toContain("taken off your host");
				inMenu("Keep").click();
				expect(entry.renders).toHaveLength(2);
				expect(photoPanel.sharer!.remove).not.toHaveBeenCalled();
				// A choice that's waiting doesn't follow to another picture.
				askToDelete("Delete this rendering");
				button("Rendering 1").click();
				expect(menuOf()?.textContent ?? "").not.toContain("Delete this rendering?");
			});

			it("deletes the picture showing, here and on the host, and shows the one before it", async () => {
				const s = photoPanel.sharer = removable();
				const entry = await stackOfThree();
				const [first, second] = entry.renders;
				const gone = second.link!;
				askToDelete("Delete this rendering");
				inMenu("Delete").click();
				await vi.waitFor(() => expect(s.remove).toHaveBeenCalledWith(gone));
				expect(entry.renders).toEqual([first]);
				expect(entry.shown).toBe(0);
				expect(s.remove).toHaveBeenCalledOnce();
				expect(menuOf()).toBeNull();
				expect(panel().querySelector(".lscg-photo-picture")!.getAttribute("src")).toBe(first.url);
				expect(entry.note).toBe(""); // nothing to say about a delete that went to plan
			});

			it("deletes a photo with everything made from it, and the flyout goes if it was the last", async () => {
				const s = photoPanel.sharer = removable();
				const entry = await stackOfThree();
				const links = [entry, ...entry.renders].map(p => p.link);
				button("Photo").click();
				askToDelete("Delete the photo and its renderings");
				expect(menuOf()!.textContent).toContain("this photo and its 2 renderings");
				inMenu("Delete").click();
				await vi.waitFor(() => expect(s.remove).toHaveBeenCalledTimes(3));
				expect(vi.mocked(s.remove!).mock.calls.map(c => c[0]).sort()).toEqual([...links].sort());
				expect(photoPanel.count).toBe(0);
				expect(document.querySelector('[aria-label="Photos"]')).toBeNull();
			});

			it("stays on another photo when one of several is deleted", async () => {
				photoPanel.sharer = removable();
				const first = take();
				const second = take();
				await vi.waitFor(() => expect(first.link && second.link).toBeTruthy());
				expect(photoPanel.current).toBe(second);
				askToDelete("Delete this photo");
				inMenu("Delete").click();
				await vi.waitFor(() => expect(photoPanel.count).toBe(1));
				expect(photoPanel.current).toBe(first);
				expect(panel()).toBeTruthy();
			});

			it("says when the host wouldn't, and when it can't", async () => {
				photoPanel.sharer = removable({ remove: vi.fn(async () => { throw new Error("host.example.com answered 403"); }) });
				let entry = await stackOfThree();
				askToDelete("Delete this rendering");
				inMenu("Delete").click();
				await vi.waitFor(() => expect(photoPanel.current!.note).toContain("Deleted here, but one couldn't be taken off your host: host.example.com answered 403"));
				expect(entry.renders).toHaveLength(1); // it's gone here all the same
				photoPanel.close();
				photoPanel.sharer = removable({ canRemove: () => false });
				entry = await stackOfThree();
				askToDelete("Delete this rendering");
				expect(menuOf()!.textContent).toContain("Your host can't remove files");
				inMenu("Delete").click();
				await vi.waitFor(() => expect(photoPanel.current!.note).toContain("Your host can't remove files"));
				expect(photoPanel.sharer!.remove).not.toHaveBeenCalled();
				expect(entry.renders).toHaveLength(1);
			});

			it("deletes what was never uploaded without a word about the host", async () => {
				photoPanel.sharer = null;
				const entry = take();
				photoPanel.add(photo(), "Your picture", entry);
				askToDelete("Delete this rendering");
				expect(menuOf()!.textContent).not.toContain("host");
				inMenu("Delete").click();
				await vi.waitFor(() => expect(entry.renders).toHaveLength(0));
				expect(entry.shown).toBe(-1);
			});

			describe("from the camera roll", () => {
				const roll = () => document.querySelector<HTMLElement>('[aria-label="Camera roll"]')!;
				const cards = () => Array.from(roll().querySelectorAll<HTMLElement>(".lscg-photo-stack"));
				const inRoll = (label: string) => Array.from(roll().querySelectorAll<HTMLElement>("button")).find(b => b.textContent === label || b.getAttribute("aria-label") === label)!;
				beforeEach(() => {
					HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
					HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
				});
				afterEach(() => { document.querySelectorAll("dialog").forEach(d => d.remove()); });

				it("deletes one picture of this browser's stack, or all of it", async () => {
					const s = photoPanel.sharer = removable();
					const entry = await stackOfThree();
					const [first, second] = entry.renders;
					photoPanel.showStacks();
					cards()[0].click();
					const menu = () => roll().querySelector<HTMLElement>(".lscg-photo-delete-menu")!;
					expect(inRoll("Delete rendering")).toBeUndefined(); // both are behind one button
					inRoll("Delete…").click();
					expect(Array.from(menu().querySelectorAll("button"), x => x.textContent)).toEqual(["Delete rendering", "Delete stack"]); // the cover is a picture
					// Esc and a click elsewhere shut the menu, not the roll.
					expect(roll().dispatchEvent(new Event("cancel", { cancelable: true }))).toBe(false);
					expect(menu().hidden).toBe(true);
					inRoll("Delete…").click();
					roll().querySelector<HTMLElement>(".lscg-photo-stack-info")!.click();
					expect(menu().hidden).toBe(true);
					inRoll("Photo").click();
					expect(inRoll("Delete…")).toBeUndefined(); // the photo goes with its stack
					expect(inRoll("Delete stack")).toBeTruthy();
					inRoll("Rendering 1").click();
					inRoll("Delete…").click();
					inRoll("Delete rendering").click();
					expect(roll().textContent).toContain("Delete this rendering?");
					inRoll("Keep").click();
					expect(entry.renders).toHaveLength(2);
					inRoll("Delete…").click();
					inRoll("Delete rendering").click();
					inRoll("Delete").click();
					await vi.waitFor(() => expect(entry.renders).toEqual([second]));
					await vi.waitFor(() => expect(s.remove).toHaveBeenCalledWith(first.link));
					await vi.waitFor(() => expect(roll().textContent).toContain("Deleted."));
					expect(cards()).toHaveLength(1);
					inRoll("Delete…").click();
					inRoll("Delete stack").click();
					expect(roll().textContent).toContain("this photo and its renderings");
					inRoll("Delete").click();
					await vi.waitFor(() => expect(photoPanel.count).toBe(0));
					await vi.waitFor(() => expect(cards()).toHaveLength(0));
					await vi.waitFor(() => expect(s.remove).toHaveBeenCalledTimes(3));
				});

				it("deletes a stack from the host, where it can, and takes it off the page", async () => {
					const items = [
						{ url: "https://cdn.example.com/a.jpg", subjects: ["Sera"], ref: "aaa", date: Date.now() },
						{ url: "https://cdn.example.com/a-1.jpg", subjects: ["Sera"], ref: "aaa", n: 1, date: Date.now() },
						{ url: "https://cdn.example.com/b.jpg", subjects: ["Alice"], ref: "bbb", date: Date.now() - 1000 },
					];
					const s = photoPanel.sharer = sharer({ hasHistory: () => true, history: vi.fn(async () => items), canRemove: () => true, remove: vi.fn(async () => true) });
					photoPanel.showStacks();
					await vi.waitFor(() => expect(cards()).toHaveLength(2));
					cards()[0].click();
					inRoll("Delete…").click();
					inRoll("Delete stack").click();
					expect(roll().textContent).toContain("taken off your host");
					inRoll("Delete").click();
					await vi.waitFor(() => expect(cards()).toHaveLength(1));
					expect(vi.mocked(s.remove!).mock.calls.map(c => c[0]).sort()).toEqual(["https://cdn.example.com/a-1.jpg", "https://cdn.example.com/a.jpg"]);
					// A single photo has just "Delete photo".
					cards()[0].click();
					expect(inRoll("Delete stack")).toBeUndefined();
					expect(inRoll("Delete rendering")).toBeUndefined();
					expect(inRoll("Delete photo")).toBeTruthy();
				});

				it("keeps a stack on the page if the host wouldn't delete it, and says so", async () => {
					const items = [{ url: "https://cdn.example.com/a.jpg", subjects: ["Sera"], ref: "aaa", date: Date.now() }];
					photoPanel.sharer = sharer({ hasHistory: () => true, history: vi.fn(async () => items), canRemove: () => true, remove: vi.fn(async () => { throw new Error("it answered 403"); }) });
					photoPanel.showStacks();
					await vi.waitFor(() => expect(cards()).toHaveLength(1));
					cards()[0].click();
					inRoll("Delete photo").click();
					inRoll("Delete").click();
					await vi.waitFor(() => expect(roll().textContent).toContain("Couldn't delete one from your host: it answered 403"));
					expect(cards()).toHaveLength(1);
				});

				it("offers no delete for a host that can't remove files", async () => {
					const items = [{ url: "https://cdn.example.com/a.jpg", subjects: ["Sera"], ref: "aaa", date: Date.now() }];
					photoPanel.sharer = sharer({ hasHistory: () => true, history: vi.fn(async () => items) });
					photoPanel.showStacks();
					await vi.waitFor(() => expect(cards()).toHaveLength(1));
					cards()[0].click();
					expect(inRoll("Delete photo")).toBeUndefined();
				});
			});
		});

		describe("the camera roll", () => {
			const roll = () => document.querySelector<HTMLElement>('[aria-label="Camera roll"]')!;
			const cards = () => Array.from(roll().querySelectorAll<HTMLElement>(".lscg-photo-stack"));
			const inRoll = (label: string) => Array.from(roll().querySelectorAll<HTMLElement>("button")).find(b => b.textContent === label || b.getAttribute("aria-label") === label)!;
			beforeEach(() => {
				HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
				HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
			});
			afterEach(() => { document.querySelectorAll("dialog").forEach(d => d.remove()); });

			it("opens only where there is something to look through", () => {
				photoPanel.sharer = sharer();
				expect(photoPanel.showStacks()).toBe(false);
				take();
				expect(tool("Camera roll: past photos")).toBeTruthy();
				expect(photoPanel.showStacks()).toBe(true);
				expect(cards()).toHaveLength(1);
				expect(roll().textContent).not.toContain("Loading your host"); // no host to read from
			});

			it("stacks this browser's photos with their pictures, and brings one back to the flyout", () => {
				photoPanel.sharer = sharer();
				const first = take();
				photoPanel.add(photo(), "Your picture", first);
				photoPanel.add(photo(), "Your picture", first);
				take();
				photoPanel.show();
				tool("Camera roll: past photos").click();
				expect(cards()).toHaveLength(2);
				const stack = cards().find(c => c.querySelector(".lscg-photo-count"))!;
				expect(stack.querySelector(".lscg-photo-count")!.textContent).toBe("2"); // pictures made from the photo
				expect(stack.querySelector(".lscg-photo-pile")!.getAttribute("data-layers")).toBe("2");
				// The first rendering, in the backends' order, is the cover, with the photo it was made from small in the corner.
				const covers = stack.querySelectorAll<HTMLImageElement>(".lscg-photo-pile > img");
				expect(covers).toHaveLength(1);
				expect(stack.querySelector(".lscg-photo-inset img")).toBeTruthy();
				const alone = cards().find(c => c !== stack)!;
				expect(alone.querySelector(".lscg-photo-inset")).toBeNull(); // a photo with nothing made from it is just itself
				expect(alone.querySelector(".lscg-photo-count")).toBeNull();
				stack.click();
				expect(roll().querySelector('.lscg-photo-thumb[aria-pressed="true"]')!.getAttribute("aria-label")).toBe("Rendering 1");
				inRoll("Rendering 2").click();
				inRoll("Open").click();
				expect(document.querySelector('[aria-label="Camera roll"]')).toBeNull();
				expect(photoPanel.current).toBe(first);
				expect(first.shown).toBe(1);
			});

			it("makes another rendering from a stack, in a sidebar, and leaves the flyout alone when it comes back", () => {
				photoPanel.sharer = sharer();
				const entry = take();
				const onMake = vi.fn();
				photoPanel.update(entry, { makes: [{ id: "openai", label: "OpenAI", checked: true }], onMake });
				photoPanel.minimize();
				photoPanel.showStacks();
				cards()[0].click();
				expect(roll().querySelector<HTMLElement>(".lscg-photo-stack-side")!.hidden).toBe(true);
				inRoll("Make a rendering").click();
				expect(roll().querySelector<HTMLElement>(".lscg-photo-stack-side")!.hidden).toBe(false);
				inRoll("Send to OpenAI").click();
				expect(onMake).toHaveBeenCalledWith(["openai"]);
				// What comes back lands in the roll's stack, not in the flyout.
				photoPanel.add(photo(), "Your picture", entry);
				expect(document.querySelector(".lscg-photo-panel .lscg-photo-picture")).toBeNull();
				expect(roll().querySelector(".lscg-photo-stack")!.getAttribute("aria-label")).toContain("1 rendering");
				// The sidebar closes from its own ✕, as well as from the button that opened it.
				const side = roll().querySelector<HTMLElement>(".lscg-photo-stack-side")!;
				expect(side.hidden).toBe(false);
				side.querySelector<HTMLButtonElement>("button[aria-label='Close']")!.click();
				expect(roll().querySelector<HTMLElement>(".lscg-photo-stack-side")!.hidden).toBe(true);
				expect((roll() as HTMLDialogElement).open).toBe(true); // only the sidebar, not the camera roll
			});

			it("reads what's on the host as stacks, finds them by who's in them, and shares from them", async () => {
				const history = [
					{ url: "https://cdn.example.com/a.jpg", title: "Foot pic", subjects: ["Sera"], type: "foot pic", room: "Cozy Room", date: Date.now(), ref: "aaa" },
					{ url: "https://cdn.example.com/a-1.jpg", title: "Foot pic", subjects: ["Sera"], date: Date.now(), ref: "aaa", n: 1 },
					{ url: "https://cdn.example.com/b.jpg", title: "Selfie", subjects: ["Alice"], type: "selfie", date: Date.now() - 86_400_000 * 3, ref: "bbb" },
				];
				const s = photoPanel.sharer = sharer({ hasHistory: () => true, history: vi.fn(async () => history) });
				expect(photoPanel.showStacks()).toBe(true); // nothing kept here, so it opens on the host
				await vi.waitFor(() => expect(cards()).toHaveLength(2));
				expect(cards()[0].textContent).toContain("Sera");
				// The picture made from the photo is the cover, and the photo it came from is small in the corner.
				expect(cards()[0].querySelector(".lscg-photo-pile > img")!.getAttribute("src")).toBe("https://cdn.example.com/a-1.jpg");
				expect(cards()[0].querySelector(".lscg-photo-inset img")!.getAttribute("src")).toBe("https://cdn.example.com/a.jpg");
				expect(cards()[1].querySelector(".lscg-photo-inset")).toBeNull();
				expect(cards()[0].textContent).toContain("1 rendering");
				expect(roll().textContent).toContain("Today");
				// Narrowed to one person, and then by a search.
				inRoll("Alice").click();
				expect(cards()).toHaveLength(1);
				inRoll("Everyone").click();
				const search = roll().querySelector<HTMLInputElement>('input[type="search"]')!;
				search.value = "cozy";
				search.dispatchEvent(new Event("input"));
				expect(cards()).toHaveLength(1);
				cards()[0].click();
				inRoll("Rendering 1").click();
				// Sending is one menu beside the other buttons, "Send to…", with the room first as in the flyout: no button of its own,
				// and not a separate picker up by the search.
				expect(roll().querySelector(".lscg-photo-stack-detail")!.textContent).not.toContain("Share to room");
				expect(roll().querySelector(".lscg-photo-row select")?.closest(".lscg-photo-row")?.querySelector("input[type=search]")).toBeNull();
				const sendTo = roll().querySelector<HTMLSelectElement>("select.lscg-photo-send-to")!;
				expect([...sendTo.options].slice(0, 2).map(o => o.textContent)).toEqual(["Send to…", "The room"]);
				sendTo.value = "room";
				sendTo.dispatchEvent(new Event("change"));
				await vi.waitFor(() => expect(s.toRoom).toHaveBeenCalledWith("https://cdn.example.com/a-1.jpg"));
				expect(sendTo.value).toBe("");
				sendTo.value = "2";
				sendTo.dispatchEvent(new Event("change"));
				await vi.waitFor(() => expect(s.toPerson).toHaveBeenCalledWith(2, "https://cdn.example.com/a-1.jpg"));
				expect(roll().querySelector<HTMLSelectElement>("select.lscg-photo-send-to")!.value).toBe("");
			});

			it("draws only the rows in view of a long roll, and the ones that scroll into view", async () => {
				const day = 86_400_000;
				const items = Array.from({ length: 120 }, (_, i) => ({
					url: `https://cdn.example.com/${i}.jpg`, title: `P${i}`, subjects: ["Sera"], ref: `r${i}`, date: Date.now() - Math.floor(i / 6) * day - i, // six to a day
				}));
				photoPanel.sharer = sharer({ hasHistory: () => true, history: vi.fn(async () => items) });
				photoPanel.showStacks();
				const grid = roll().querySelector<HTMLElement>(".lscg-photo-stack-grid")!;
				// A window of about 26em by 56em, as a browser would lay it out.
				Object.defineProperty(grid, "clientHeight", { value: 420, configurable: true });
				Object.defineProperty(grid, "clientWidth", { value: 900, configurable: true });
				const titles = () => cards().map(c => c.getAttribute("aria-label"));
				await vi.waitFor(() => expect(cards().length).toBeGreaterThan(0));
				expect(cards().length).toBeLessThanOrEqual(20);
				expect(titles()).toContain("P0");
				expect(titles()).not.toContain("P60");
				expect(roll().textContent).toContain("Today");
				expect(roll().querySelector<HTMLElement>(".lscg-photo-stack-canvas")!.style.height).not.toBe("0em"); // it's as tall as the whole of it
				// Scrolled a long way down, other ones are drawn and the first have gone.
				grid.scrollTop = 16 * 150;
				grid.dispatchEvent(new Event("scroll"));
				expect(cards().length).toBeGreaterThan(0);
				expect(cards().length).toBeLessThanOrEqual(20);
				expect(titles()).not.toContain("P0");
				// And back again.
				grid.scrollTop = 0;
				grid.dispatchEvent(new Event("scroll"));
				expect(titles()).toContain("P0");
				// A picked one stays picked as it leaves and comes back into view.
				cards()[0].click();
				expect(cards()[0].getAttribute("aria-pressed")).toBe("true");
				grid.scrollTop = 16 * 150;
				grid.dispatchEvent(new Event("scroll"));
				grid.scrollTop = 0;
				grid.dispatchEvent(new Event("scroll"));
				expect(cards()[0].getAttribute("aria-pressed")).toBe("true");
			});

			it("lays rows out under a heading for each day, as many cards to a row as fit", () => {
				const now = Date.UTC(2026, 11, 10, 12);
				const stack = (id: string, date: number) => ({ id, title: id, subjects: [], date, items: [{ url: id, label: "Photo" }] });
				const stacks = [...Array.from({ length: 7 }, (_, i) => stack(`a${i}`, now - i)), stack("b", now - 86_400_000), stack("c", now - 5 * 86_400_000)];
				const { rows, height } = layoutStacks(stacks, 3, now);
				expect(rows.map(r => [r.kind, r.kind === "day" ? r.day : r.stacks!.length])).toEqual([
					["day", "Today"], ["cards", 3], ["cards", 3], ["cards", 1], ["day", "Yesterday"], ["cards", 1], ["day", dayOf(now - 5 * 86_400_000, now)], ["cards", 1],
				]);
				// Each starts where the last ends, so nothing needs measuring to know where it goes.
				rows.forEach((row, i) => { if (i) expect(row.top).toBeCloseTo(rows[i - 1].top + rows[i - 1].height); });
				expect(height).toBeCloseTo(rows.at(-1)!.top + rows.at(-1)!.height);
				expect(layoutStacks([], 3).rows).toEqual([]);
			});

			it("is one roll: what this browser kept, with what the host has, a stack shown once", async () => {
				// A photo with two renderings, kept here and uploaded; the host also has a third rendering from before, and another photo.
				let n = 0;
				const s = photoPanel.sharer = sharer({
					upload: vi.fn(async () => `https://cdn.example.com/${++n}.jpg`), hasHistory: () => true, canRemove: () => true, remove: vi.fn(async () => true),
				});
				const entry = take();
				photoPanel.add(photo(), "Your rendering", entry, undefined, "one", "OpenAI");
				photoPanel.add(photo(), "Your rendering", entry, undefined, "two", "NovelAI");
				await vi.waitFor(() => expect([entry, ...entry.renders].every(p => p.link)).toBe(true));
				const [photoLink, one, two] = [entry.link!, entry.renders[0].link!, entry.renders[1].link!];
				const ref = entry.labels!.ref!;
				let reply!: (items: object[]) => void;
				vi.mocked(s.history).mockImplementation(() => new Promise(resolve => { reply = resolve as never; }));
				photoPanel.showStacks();
				// This browser's is there at once, while the host is still being asked.
				expect(cards()).toHaveLength(1);
				expect(roll().textContent).toContain("Loading your host");
				expect(roll().querySelector(".lscg-photo-tab")).toBeNull();
				reply([
					{ url: photoLink, title: "Your photo", subjects: ["Sera"], ref, date: entry.id },
					{ url: one, title: "Your photo", subjects: ["Sera"], ref, n: 1, date: entry.id },
					{ url: two, title: "Your photo", subjects: ["Sera"], ref, n: 2, date: entry.id },
					{ url: "https://cdn.example.com/old-3.jpg", title: "Your photo", subjects: ["Sera"], ref, n: 3, date: entry.id },
					{ url: "https://cdn.example.com/other.jpg", title: "Other", subjects: ["Alice"], ref: "zzz", date: entry.id - 5000 },
				]);
				await vi.waitFor(() => expect(cards()).toHaveLength(2));
				const mine = cards().find(c => c.getAttribute("aria-label")!.startsWith("Your photo"))!;
				expect(mine.getAttribute("aria-label")).toBe("Your photo, 3 renderings"); // this browser's two and the host's third
				expect(roll().textContent).toContain("2 of 2");
				// This browser's are opened in the flyout; the one only on the host is viewed.
				mine.click();
				inRoll("Rendering 3").click();
				expect(inRoll("Open")).toBeUndefined();
				expect(inRoll("View")).toBeTruthy();
				inRoll("Rendering 2").click();
				expect(inRoll("Open")).toBeTruthy();
				// Deleting the stack takes this browser's and the host's, whether or not this browser has them.
				inRoll("Delete…").click();
				inRoll("Delete stack").click();
				expect(roll().textContent).toContain("also taken off your host");
				inRoll("Delete").click();
				await vi.waitFor(() => expect(photoPanel.count).toBe(0));
				await vi.waitFor(() => expect(vi.mocked(s.remove!).mock.calls.map(c => c[0]).sort())
					.toEqual([photoLink, one, two, "https://cdn.example.com/old-3.jpg"].sort()));
				await vi.waitFor(() => expect(cards()).toHaveLength(1));
				expect(cards()[0].getAttribute("aria-label")).toBe("Other");
			});

			it("keeps what this browser has when the host can't be read, and a photo that isn't uploaded has no cloud", async () => {
				photoPanel.sharer = sharer({ ready: () => false, hasHistory: () => true, history: vi.fn(async () => { throw new Error("it answered 403"); }) });
				take();
				photoPanel.showStacks();
				await vi.waitFor(() => expect(roll().textContent).toContain("Couldn't read your host: it answered 403"));
				expect(cards()).toHaveLength(1);
				expect(cards()[0].querySelector(".lscg-photo-uploaded")).toBeNull();
			});

			it("joins stacks by the ref they were uploaded under, or by link", () => {
				const stack = (id: string, over: object = {}) => ({ id, title: id, subjects: [], items: [{ url: `blob:${id}`, label: "Photo", local: true }], ...over });
				const remote = (id: string, ref: string | undefined, urls: string[]) => ({ id, ref, title: id, subjects: ["Sera"], room: "Cozy Room", items: urls.map((url, i) => ({ url, link: url, label: i ? `Rendering ${i}` : "Photo" })) });
				const merged = mergeStacks(
					[stack("1", { ref: "aaa", date: 3, items: [{ url: "blob:1", label: "Photo", local: true }, { url: "blob:1a", label: "Rendering 1", local: true, link: "https://x/a-1.jpg" }] }),
						stack("2", { date: 2, items: [{ url: "blob:2", label: "Photo", local: true, link: "https://x/b.jpg" }] }), stack("3", { ref: "ccc", date: 1 })],
					[remote("aaa", "aaa", ["https://x/a.jpg", "https://x/a-1.jpg", "https://x/a-2.jpg"]), remote("https://x/b.jpg", undefined, ["https://x/b.jpg"]), remote("ddd", "ddd", ["https://x/d.jpg"])]);
				expect(merged.map(s => s.id)).toEqual(["1", "2", "3", "ddd"]);
				// By ref: this browser's two, and the host's third; the host's photo is the one here, not another picture.
				expect(merged[0].items.map(i => [i.label, i.local ?? false, i.url])).toEqual([["Photo", true, "blob:1"], ["Rendering 1", true, "blob:1a"], ["Rendering 2", false, "https://x/a-2.jpg"]]);
				expect(merged[0]).toMatchObject({ subjects: ["Sera"], room: "Cozy Room" }); // what this browser doesn't know, the host does
				// By link, with no ref.
				expect(merged[1].items).toHaveLength(1);
				expect(merged[1].subjects).toEqual(["Sera"]);
				// What's only in one stays as it is.
				expect(merged[2].items).toHaveLength(1);
				expect(merged[3].items.map(i => i.local ?? false)).toEqual([false]);
			});

			it("says when the host can't be read", async () => {
				photoPanel.sharer = sharer({ hasHistory: () => true, history: vi.fn(async () => { throw new Error("host.example.com answered 403"); }) });
				photoPanel.showStacks();
				await vi.waitFor(() => expect(roll().textContent).toContain("Couldn't read your host: host.example.com answered 403"));
			});

			it("groups what's uploaded by the name its pictures share, and says when each was taken", () => {
				const now = Date.UTC(2026, 11, 10, 12);
				const stacks = stacksFromHistory([
					{ url: "https://x.example/1-2.jpg", subjects: ["Sera"], ref: "k", n: 2, date: now },
					{ url: "https://x.example/1.jpg", title: "Selfie", subjects: ["Sera"], ref: "k", date: now - 5 },
					{ url: "https://x.example/old.jpg", subjects: [] },
				]);
				expect(stacks).toHaveLength(2);
				expect(stacks[0].items.map(i => i.label)).toEqual(["Photo", "Rendering 2"]);
				expect(stacks[0].title).toBe("Selfie");
				expect(stackCaption(stacks[0])).toBe("1 rendering");
				expect(dayOf(now, now)).toBe("Today");
				expect(dayOf(now - 86_400_000, now)).toBe("Yesterday");
				expect(dayOf(undefined)).toBe("Earlier");
				expect(filterStacks(stacks, "selfie", "Sera")).toHaveLength(1);
				expect(filterStacks(stacks, "", "Alice")).toHaveLength(0);
			});
		});
	});

	describe("as the game decides it", () => {
		const sharer = () => { photos.load(); return photoPanel.sharer!; };
		const check = (extra: Record<string, unknown> = {}) => ({ level: ContentLevel.Clothed, who: [1], ...extra });
		afterEach(() => { photoPanel.sharer = null; });

		it("is ready only once an address is set", () => {
			localStorage.clear();
			setShareValue("host", "custom");
			expect(sharer().ready()).toBe(false);
			setShareValue("url", "https://up.example.com/upload");
			expect(sharer().ready()).toBe(true);
			expect(sharer().hasHistory()).toBe(false);
			setShareValue("historyUrl", "https://up.example.com/list");
			expect(sharer().hasHistory()).toBe(true);
		});

		it("refuses a photo it knows nothing about, one over the upload limit, and one that's barred", () => {
			expect(sharer().blocked(check())).toBeNull();
			expect(sharer().blocked(undefined)).toContain("doesn't know what's in this photo");
			expect(sharer().blocked(check({ level: ContentLevel.Restrained }))).toBeNull(); // the default limit
			expect(sharer().blocked(check({ level: ContentLevel.Exposed, why: "bare chest" }))).toMatch(/"exposed" \(bare chest\), over the upload limit of "restrained"/);
			setShareValue("limit", ContentLevel.Exposed);
			expect(sharer().blocked(check({ level: ContentLevel.Exposed }))).toBeNull();
			expect(sharer().blocked(check({ barred: "school uniform" }))).toContain("school uniform");
		});

		it("asks whoever else is in it, and the room", () => {
			const alice = addToRoom(makeCharacter({ MemberNumber: 2, Nickname: "Alice", LSCG: { PhotoArtModule: { enabled: false, allowance: "Nobody" } } } as never));
			expect(sharer().blocked(check({ who: [1, 2] }))).toContain("Alice doesn't allow");
			alice.LSCG.PhotoArtModule.allowance = "Public";
			expect(sharer().blocked(check({ who: [1, 2] }))).toBeNull();
			expect(sharer().blocked(check({ who: [9] }))).toContain("left the room");
			vi.stubGlobal("DialogCanTakePhotos", () => false);
			expect(sharer().blocked(check())).toBe("This room doesn't allow photos.");
		});

		it("posts the link as an ordinary chat line for the room, and whispers it to one person", () => {
			const s = sharer();
			s.toRoom(LINK);
			expect(sent.chats()).toContain(LINK);
			expect(s.people().map(p => p.id)).not.toContain(1); // never yourself
			const whisper = vi.fn<(id: number, text: string) => boolean | string>(() => true);
			vi.stubGlobal("ChatRoomSendWhisper", whisper);
			expect(s.toPerson(2, LINK)).toBeNull();
			expect(whisper).toHaveBeenCalledWith(2, LINK);
			whisper.mockReturnValue("target-gone");
			expect(s.toPerson(2, LINK)).toBe("They've left the room.");
			whisper.mockReturnValue(false);
			expect(s.toPerson(2, LINK)).toBe("Couldn't send it.");
		});

		it("keeps its address and key apart from the account's settings", () => {
			expect(JSON.stringify(photos.settings)).not.toContain("sekret");
			expect(localStorage.getItem("LSCG_1_PhotoShare")).toContain("up.example.com");
		});
	});
});

describe("picture links in chat", () => {
	const link = (n: number) => `https://pics.example.com/fake-sera-${n}.jpg`;
	const from = { Type: "Chat", Sender: 2 };

	/** A line of chat as the game makes it, at the end of the log. */
	const line = (message: string) => {
		const div = document.createElement("div");
		const content = document.createElement("span");
		content.className = "chat-room-message-content";
		content.textContent = message;
		div.append(content);
		document.getElementById("log")!.append(div);
		return div;
	};
	const post = (message: string, sender = from, single = false) => {
		const div = line(message);
		attachGallery(div, message, sender, single);
		return div;
	};
	const press = (within: Element, text: string) =>
		Array.from(within.querySelectorAll("button")).find(b => b.textContent === text || b.getAttribute("aria-label") === text)!.click();
	const shownIn = (within: Element) => Array.from(within.querySelectorAll("img"), img => img.getAttribute("src"));

	beforeEach(() => { document.body.innerHTML = '<div id="log"></div>'; });

	it("takes https pictures on a domain name, and nothing on localhost or a bare IP", () => {
		expect(galleryLink(link(1))).toBe(link(1));
		expect(galleryLink("https://pub-1.r2.dev/a.webp?v=2")).not.toBeNull();
		for (const refused of [
			"http://pics.example.com/a.jpg", "https://localhost/a.jpg", "https://cam.localhost./a.jpg", "https://127.0.0.1/a.jpg",
			"https://127.1/a.jpg", "https://2130706433/a.jpg", "https://[::1]/a.jpg", "https://203.0.113.5:8080/a.jpg",
			"https://pics.example.com/page.html", "not a link",
		]) expect(galleryLink(refused), refused).toBeNull();
	});

	it("finds the links in a message, and whether there's anything else", () => {
		expect(galleryLinks(`( ${link(1)} )\n${link(2)}, ${link(1)}`)).toEqual({ links: [link(1), link(2)], only: true });
		expect(galleryLinks(`look: ${link(1)}`)).toEqual({ links: [link(1)], only: false });
		expect(galleryLinks("hello")).toEqual({ links: [], only: false });
	});

	it("loads nothing until Show, then one picture at a time", () => {
		const message = post(`${link(1)}\n${link(2)}`);
		expect(message.textContent).toContain("2 photos from pics.example.com");
		expect(message.querySelector("img")).toBeNull();
		expect(message.querySelector<HTMLElement>(".chat-room-message-content")!.hidden).toBe(true);
		press(message, "Show");
		expect(shownIn(message)).toEqual([link(1)]);
		press(message, "Next photo");
		expect(shownIn(message)).toEqual([link(2)]);
		press(message, "Next photo");
		expect(shownIn(message)).toEqual([link(1)]);
		press(message, "Hide");
		expect(message.querySelector("img")).toBeNull();
		press(message, "Links");
		expect(message.querySelector<HTMLElement>(".chat-room-message-content")!.hidden).toBe(false);
	});

	it("asks for a picture without saying where the game is being played, and the viewer does the same", () => {
		HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); }; // jsdom has none
		const message = post(`${link(1)}\n${link(2)}`);
		press(message, "Show");
		expect(message.querySelector("img")!.getAttribute("referrerpolicy")).toBe("no-referrer");
		message.querySelector<HTMLElement>(".lscg-chat-gallery-slide")!.click();
		expect(document.querySelector(".lscg-photo-viewer img")!.getAttribute("referrerpolicy")).toBe("no-referrer");
		document.querySelector(".lscg-photo-viewer")!.remove();
	});

	it("leaves a link on its own to something else, unless asked for those too", () => {
		for (const message of [link(1), `look at this ${link(2)}`, `${link(3)} ${link(3)}`]) {
			const left = post(message);
			expect(left.querySelector(".lscg-chat-gallery")).toBeNull();
			expect(left.querySelector<HTMLElement>(".chat-room-message-content")!.hidden).toBe(false);
		}
		expect(post(link(4), from, true).querySelector(".lscg-chat-gallery")).not.toBeNull();
	});

	it("takes a link on its own into the gallery it follows, as the end of a long run", () => {
		const first = post(`${link(1)}\n${link(2)}`);
		const last = post(link(3));
		expect(first.textContent).toContain("3 photos");
		expect(last.hidden || last.querySelector<HTMLElement>(".chat-room-message-content")!.hidden).toBe(true);
	});

	it("leaves a message with words in it as it is", () => {
		const message = post(`look at this ${link(1)}`, from, true);
		expect(message.querySelector<HTMLElement>(".chat-room-message-content")!.hidden).toBe(false);
		expect(message.querySelector(".lscg-chat-gallery")).not.toBeNull();
	});

	it("joins one sender's messages of links that follow each other, and no one else's", () => {
		const first = post(link(1), from, true);
		const second = post(link(2), from, true);
		expect(first.textContent).toContain("2 photos");
		expect(second.hidden).toBe(true);
		expect(second.querySelector(".lscg-chat-gallery")).toBeNull();
		const third = post(link(3), from, true);
		expect(first.textContent).toContain("3 photos");
		press(first, "Links");
		expect([second.hidden, third.hidden]).toEqual([false, false]);

		expect(post(link(4), { Type: "Chat", Sender: 3 }, true).querySelector(".lscg-chat-gallery")).not.toBeNull();
		line("something said in between");
		expect(post(link(5), from, true).querySelector(".lscg-chat-gallery")).not.toBeNull();
	});

	it("is added to chat by the module with Photolab off, and not with LSCG off", () => {
		const two = `${link(1)}\n${link(2)}`;
		const show = (message = two) => (globalThis as any).ChatRoomMessageDisplay({ Type: "Chat", Content: message, Sender: 2 }, message, player(), {}) as HTMLElement;
		expect(photos.settings.enabled).toBe(false);
		expect(show(link(1)).querySelector(".lscg-chat-gallery")).toBeNull();
		player().LSCG.GlobalModule.gallerySingle = true;
		expect(show(link(1)).querySelector(".lscg-chat-gallery")).not.toBeNull();
		expect(show().querySelector(".lscg-chat-gallery")).not.toBeNull();
		player().LSCG.GlobalModule.enabled = false;
		expect(show().querySelector(".lscg-chat-gallery")).toBeNull();
	});

	it("whispers a link whole through a gag, and gags what's said after", () => {
		const said: string[] = [];
		const speak = (text: string) => (globalThis as any).SpeechTransformProcess(player(), text, ["gagGarble"]).text as string;
		vi.stubGlobal("ChatRoomSendWhisper", (_id: number, text: string) => { said.push(speak(text)); return true; });
		photos.load();
		expect(photoPanel.sharer!.toPerson(2, link(1))).toBeNull();
		expect(said).toEqual([link(1)]);
		expect(speak("hello")).toBe("mmph");
	});

	it("says why a link can't be sent before trying", () => {
		photos.load();
		const why = (to: number | "room") => photoPanel.sharer!.cannotSend!(to);
		addToRoom(makeCharacter({ MemberNumber: 2 }));
		expect([why("room"), why(2)]).toEqual([null, null]);
		expect(why(3)).toBe("They've left the room.");
		vi.stubGlobal("ServerPlayerIsInChatRoom", () => false);
		expect(why("room")).toBe("You're not in a room.");
	});

	it("uploads nothing for a room that can't be posted in", async () => {
		const toRoom = vi.fn();
		const ensure = vi.fn(async () => link(1));
		const host: StackHost = {
			local: () => [{ id: "a", title: "A", subjects: [], items: [{ url: "blob:1", label: "Photo", local: true, ensure }] }],
			hostRemoves: () => false, people: () => [], toRoom, toPerson: () => null,
			cannotSend: to => to === "room" ? "You can't speak right now." : null,
			canDelete: () => false, remove: async () => "", open: () => undefined, view: () => undefined,
		};
		HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
		openStacks(host);
		const roll = document.querySelector(".lscg-photo-stacks")!;
		roll.querySelector<HTMLButtonElement>(".lscg-photo-stack")!.click();
		roll.querySelector<HTMLInputElement>(`input[aria-label="Photo in the gallery"]`)!.click();
		for (const label of ["Send to…", "Send gallery to…"]) {
			const send = roll.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
			expect(send.querySelector<HTMLOptionElement>('option[value="room"]')!.disabled).toBe(true);
			send.value = "room";
			send.dispatchEvent(new Event("change"));
			expect(roll.querySelector(".lscg-photo-note")!.textContent).toBe("You can't speak right now.");
		}
		await Promise.resolve();
		expect(ensure).not.toHaveBeenCalled();
		expect(toRoom).not.toHaveBeenCalled();
	});

	it("picks in the flyout with the box on each picture, and sends what's picked", async () => {
		const toRoom = vi.fn();
		photoPanel.sharer = { ready: () => true, blocked: () => null, locked: () => false, hasHistory: () => false, people: () => [], toRoom, toPerson: () => null,
			upload: async () => link(9), unlock: async () => undefined, history: async () => [] } as PhotoSharer;
		onTestFinished(() => photoPanel.close());
		// Picks are told apart by address, as a browser gives each picture its own.
		let urls = 0;
		vi.mocked(URL.createObjectURL).mockImplementation(() => `blob:picked-${++urls}`);
		onTestFinished(() => { vi.mocked(URL.createObjectURL).mockImplementation(() => "blob:photo"); });
		const entry = photoPanel.add(dataUrlToBlob(PNG), "Photo of Sera");
		entry.link = link(1);
		for (const n of [2, 3]) photoPanel.add(dataUrlToBlob(PNG), "Rendering", entry);
		entry.renders.forEach((render, i) => { render.link = link(i + 2); });
		entry.shown = -1;
		photoPanel.refresh();
		const box = (label: string) => flyout().querySelector<HTMLInputElement>(`input[aria-label="${label} in the gallery"]`)!;
		const picked = () => ["Photo", "Rendering 1", "Rendering 2"].filter(label => box(label).checked);

		box("Photo").click();
		box("Rendering 1").click();
		box("Rendering 2").click();
		box("Rendering 1").click();
		expect(picked()).toEqual(["Photo", "Rendering 2"]);
		expect(box("This picture").checked).toBe(true); // the photo, which is showing
		expect(entry.shown).toBe(-1);

		const send = flyout().querySelector<HTMLSelectElement>('select[aria-label="Send gallery to…"]')!;
		send.value = "room";
		send.dispatchEvent(new Event("change"));
		await vi.waitFor(() => expect(toRoom).toHaveBeenCalledWith(`${link(1)}\n${link(3)}`));
		await vi.waitFor(() => expect(picked()).toEqual([]));
		expect(flyout().querySelector(".lscg-photo-gallery-tray")).toBeNull();
	});

	it("splits a long run of links over as many messages as it takes", () => {
		const links = [1, 2, 3, 4, 5].map(link);
		const messages = linkMessages(links, link(1).length * 2 + 1);
		expect(messages).toEqual([`${link(1)}\n${link(2)}`, `${link(3)}\n${link(4)}`, link(5)]);
	});

	it("sends the pictures picked in the camera roll as links", async () => {
		const toRoom = vi.fn();
		const host: StackHost = {
			local: () => [{ id: "a", title: "A", subjects: [], items: [
				{ url: "blob:1", label: "Photo", link: link(1), local: true },
				{ url: "blob:2", label: "Rendering 1", local: true, ensure: async () => link(2) },
			] }],
			hostRemoves: () => false, people: () => [], toRoom, toPerson: () => null,
			canDelete: () => false, remove: async () => "", open: () => undefined, view: () => undefined,
		};
		HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
		openStacks(host);
		const roll = document.querySelector(".lscg-photo-stacks")!;
		roll.querySelector<HTMLButtonElement>(".lscg-photo-stack")!.click();
		// The cover is the rendering, and it's picked first. Ticking a box doesn't change which picture is showing.
		roll.querySelector<HTMLInputElement>(`input[aria-label="Rendering 1 in the gallery"]`)!.click();
		roll.querySelector<HTMLInputElement>(`input[aria-label="Photo in the gallery"]`)!.click();
		expect(roll.querySelector('.lscg-photo-thumb[aria-pressed="true"]')!.getAttribute("aria-label")).toBe("Rendering 1");
		const send = roll.querySelector<HTMLSelectElement>('select[aria-label="Send gallery to…"]')!;
		send.value = "room";
		send.dispatchEvent(new Event("change"));
		await vi.waitFor(() => expect(toRoom).toHaveBeenCalledWith(`${link(2)}\n${link(1)}`));
		expect(toRoom).toHaveBeenCalledTimes(1);
		expect(roll.querySelector<HTMLElement>(".lscg-photo-gallery-tray")!.hidden).toBe(true);
	});
});

describe("a tongue stuck out", () => {
	// A backend is never sent the game's own names for these, however the shot is aimed.
	it.each(["body", ...PHOTO_ZONES] as const)("names none of them in a %s shot", zone => {
		const C = put(put(dressed(makeCharacter()), "Mouth", "Regular", { Property: { TypeRecord: { l: 4, t: 1 }, Expression: "Ahegao" } }),
			"Eyes", "Eyes1", { Property: { Expression: "VeryLewd" } });
		const values = promptValues(C as unknown as Character, true, zone);
		expect(JSON.stringify(values)).not.toMatch(/ahegao|\bmoan|lewd/i);
		C.Appearance.find(item => item.Asset.Group.Name === "Mouth")!.Property = { Expression: "Moan" } as ItemProperties;
		expect(JSON.stringify(promptValues(C as unknown as Character, true, zone))).not.toMatch(/ahegao|\bmoan|lewd/i);
	});

	it("is said as only that, whatever the game calls it", () => {
		const face = faceOf([{ Asset: { Group: { Name: "Mouth" } }, Property: { Expression: "Ahegao" } } as unknown as Item]);
		expect(faceWords(face)).toBe("sticking their tongue out, down over the lower lip");
	});

	it("is left out of a mouth that's only wide open", () => {
		const face = faceOf([{ Asset: { Group: { Name: "Mouth" } }, Property: { Expression: "Moan" } } as unknown as Item]);
		expect(faceWords(face)).toBe("mouth wide open");
	});
});

describe("rolled eyes", () => {
	const pulling = (slots: Record<string, string>) => faceOf(Object.entries(slots).map(([Name, Expression]) => ({ Asset: { Group: { Name } }, Property: { Expression } }) as unknown as Item));
	const words = (slots: Record<string, string>) => faceWords(faceShown(pulling(slots), "face", {}));

	it("are said as what's drawn", () => {
		expect(words({ Eyes: "Lewd", Mouth: "Frown" })).toBe("eyes rolled upward; a frown");
		expect(words({ Eyes: "VeryLewd" })).toContain("rolled far back");
	});

	it("are left out where the rest of the face makes it a sexual one", () => {
		for (const [slot, name] of [["Mouth", "Ahegao"], ["Mouth", "Moan"], ["Fluids", "DroolLow"], ["Blush", "Extreme"]])
			expect(words({ Eyes: "Lewd", [slot]: name }), name).not.toContain("rolled");
		expect(faceWords(faceShown(pulling({ Eyes: "Lewd", Mouth: "Ahegao" }), "eyes", {}))).toContain("rolled");
	});
});

describe("tears and drool", () => {
	const face = (name: string) => faceOf([{ Asset: { Group: { Name: "Fluids" } }, Property: { Expression: name } } as unknown as Item]);

	it("says both for the names the game gives both together", () => {
		expect(faceWords(face("DroolTearsHigh"))).toBe("crying hard, tears streaming down both cheeks; heavy strings of drool dripping from the chin");
		expect(faceWords(face("TearsLow"))).toContain("teardrop");
		expect(faceWords(face("DroolSides"))).not.toContain("tear");
	});

	it("keeps drool where the mouth is gagged, and drops tears from covered eyes", () => {
		const shown = faceShown(face("DroolTearsMedium"), "face", { eyes: true, mouth: true });
		expect([shown.tears, !!shown.drool]).toEqual([undefined, true]);
		expect(faceWords(faceShown(face("DroolTearsMedium"), "face", { mask: true }))).toBe("");
	});

	it("shows each only in a shot of where it is", () => {
		const both = face("DroolTearsLow");
		expect(faceShown(both, "eyes", {}).drool).toBeUndefined();
		expect(faceShown(both, "mouth", {}).tears).toBeUndefined();
		expect(faceWords(faceShown(both, "feet", {}))).toBe("");
	});
});

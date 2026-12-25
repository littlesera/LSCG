// Photolab's content check against real BC clothing, since what covers what comes from BC's asset data.
import { describe, expect, it } from "vitest";
import { colorName, contentCheck, ContentLevel, frameSelfie, promptValues } from "PhotoArt/describe";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any;
// Drawing code the harness doesn't load; nothing here is layered over anything it would hide.
g.CharacterAppearanceVisible = () => true;
g.CharacterAppearanceItemIsHidden = () => false;

function dressed(...items: [group: string, name: string][]): Character {
	const C = g.CharacterCreate("Female3DCG", g.CharacterType.ONLINE, 2);
	C.Appearance = items.map(([group, name]) => {
		const asset = (g.Asset as Asset[]).find(a => a.Group.Name === group && a.Name === name);
		if (!asset) throw new Error(`Expected real BC asset "${group}:${name}"`);
		return { Asset: asset, Property: {} };
	});
	C.DrawAppearance = C.Appearance;
	return C;
}
// By group, not by position: newer BC's Appearance setter pads in the mandatory items (hair, eyes, ...), so index 0 is not the first item given.
const worn = (C: Character, group: string) => C.Appearance.find(i => i.Asset.Group.Name === group)!;
const level = (...items: [string, string][]) => contentCheck(dressed(...items)).level;

describe("photo content level (real BC data)", () => {
	it("a top and skirt, with or without shoes, is clothed", () => {
		expect(level(["Cloth", "OffTheShoulderTop"], ["ClothLower", "Skirt1"], ["Shoes", "Shoes1"])).toBe(ContentLevel.Clothed);
	});

	it("underwear alone covers", () => {
		expect(level(["Bra", "Bra1"], ["Panties", "Panties1"])).toBe(ContentLevel.Clothed);
	});

	it("a top alone, or a skirt alone, is exposed", () => {
		expect(level(["Cloth", "OffTheShoulderTop"])).toBe(ContentLevel.Exposed);
		expect(level(["ClothLower", "Skirt1"])).toBe(ContentLevel.Exposed);
		expect(level(["Shoes", "Shoes1"])).toBe(ContentLevel.Exposed);
	});

	it("only BC's restraints make it restrained: a gag does, a suitcase or collar doesn't", () => {
		const clothes: [string, string][] = [["Bra", "Bra1"], ["Panties", "Panties1"]];
		expect(level(...clothes, ["ItemMisc", "BountySuitcase"])).toBe(ContentLevel.Clothed);
		expect(level(...clothes, ["ItemNeck", "SlaveCollar"])).toBe(ContentLevel.Clothed);
		expect(level(...clothes, ["ItemMouth", "BallGag"])).toBe(ContentLevel.Restrained);
		expect(level(...clothes, ["ItemArms", "HempRope"])).toBe(ContentLevel.Restrained);
	});

	it("names a rope's tie from BC's own item data", () => {
		const C = dressed(["ItemArms", "HempRope"]);
		worn(C, "ItemArms").Property = { TypeRecord: { typed: 1 } };
		g.ChatRoomData = null;
		expect(promptValues(C).description).toContain("box tie");
	});

	it("puts the pose and restraints into tags a tag-trained model knows, first", () => {
		g.ChatRoomData = null;
		const C = dressed(["Bra", "Bra1"], ["Panties", "Panties1"], ["ItemArms", "HempRope"], ["ItemMouth", "BallGag"],
			["ItemHead", "LeatherBlindfold"], ["ItemFeet", "SpreaderMetal"], ["ItemNeck", "SlaveCollar"]);
		worn(C, "ItemArms").Property = { TypeRecord: { typed: 1 } };
		C.DrawPose = ["BackBoxTie", "Kneel"];
		const values = promptValues(C);
		for (const tag of ["bondage", "kneeling", "arms behind back", "box tie", "rope", "gagged", "ball gag", "blindfold", "spreader bar", "collar"])
			expect(values.tags, tag).toContain(tag);
		expect(values.tags.indexOf("kneeling")).toBeLessThan(values.tags.indexOf("bra"));
		expect(values.tags).not.toMatch(/hemp|natural pose|standing/);
		expect(values.avoid).toContain("standing");
		expect(values.avoid).toContain("arms at sides");
	});

	it("poses a pet suit's wearer as a pet, not as the kneeling, arms-back pose the game builds it from", () => {
		g.ChatRoomData = null;
		const C = dressed(["ItemArms", "BitchSuit"], ["HairAccessory1", "PuppyEars1"], ["TailStraps", "PuppyTailStrap"]);
		C.DrawPose = ["BackElbowTouch", "Kneel"];
		const sitting = promptValues(C);
		for (const tag of ["pet play", "petsuit", "kneeling", "dog ears", "dog tail"]) expect(sitting.tags, tag).toContain(tag);
		expect(sitting.tags).not.toMatch(/arms behind back|elbows together|puppy/);
		// The sleeves close over the hands, so nothing may ask for them.
		expect(sitting.tags).not.toContain("paw pose");
		expect(sitting.avoid).toContain("fists");
		expect(sitting.pose).not.toMatch(/hand|paw/);
		expect(sitting.avoid).toContain("furry");
		expect(sitting.avoid).toContain("arms behind back");
		expect(sitting.body).toContain("pet dog");
		expect(sitting.body).toContain("not an animal");
		expect(sitting.pose).not.toContain("arms behind back");
		C.DrawPose = ["AllFours"];
		expect(promptValues(C).tags).toContain("all fours, crawling");
		// Cat ears make it a cat.
		const cat = dressed(["ItemArms", "PetCrawler"], ["HairAccessory1", "KittenEars1"]);
		cat.DrawPose = ["AllFours"];
		expect(promptValues(cat).body).toContain("pet cat");
		expect(promptValues(cat).tags).toContain("cat ears");
	});

	it("says in a sentence what is where, and marks how they're held", () => {
		g.ChatRoomData = { Background: "Bedroom" };
		const C = dressed(["ItemArms", "HempRope"], ["ItemMouth", "BallGag"]);
		C.DrawPose = ["BackBoxTie", "Kneel"];
		const values = promptValues(C);
		expect(values.scene).toBe("An adult woman, arms behind back, kneeling, with brown rope on the arms and ball gag in the mouth. The setting is the bedroom.");
		expect(values.tags).toContain(values.held);
		expect(values.held).toContain("ball gag");
		expect(values.mood).not.toMatch(/smile|smirk/);
		expect(promptValues(dressed(["Bra", "Bra1"])).held).toBe("");
		g.ChatRoomData = null;
	});

	it("only asks for a natural pose when nothing holds them", () => {
		const free = promptValues(dressed(["Bra", "Bra1"], ["ItemNeck", "SlaveCollar"]));
		expect(free.tags).toContain("standing, natural pose");
		expect(free.tags).not.toContain("bondage");
	});

	it("leaves out what's been made invisible, and doesn't count it as covering", () => {
		g.ChatRoomData = null;
		const C = dressed(["Cloth", "OffTheShoulderTop"], ["ClothLower", "Skirt1"], ["Shoes", "Shoes1"]);
		worn(C, "Shoes").Property = { Opacity: 0 };
		expect(promptValues(C).description).not.toContain("Shoes1");
		expect(contentCheck(C).level).toBe(ContentLevel.Clothed);
		// Invisible clothes leave the picture exposed, whatever is "worn".
		for (const item of C.Appearance) item.Property = { Opacity: item.Asset.Layer.map(() => 0) };
		expect(contentCheck(C).level).toBe(ContentLevel.Exposed);
	});

	it("names eyeshadow as makeup, so its \"Wings\" style isn't drawn as wings", () => {
		g.ChatRoomData = null;
		const C = dressed(["EyeShadow", "Wings"]);
		worn(C, "EyeShadow").Color = ["#4D1D70", "#131313"];
		expect(promptValues(C).description).toContain("Winged eyeshadow");
		expect(promptValues(C).description).not.toMatch(/; Wings|^Wings/);
		expect(promptValues(C).tags).toContain("winged eyeshadow");
	});

	it("says what kind of thing each name is, unless the name already does", () => {
		g.ChatRoomData = null;
		const { description } = promptValues(dressed(["Hat", "Bandana"], ["ClothLower", "Skirt1"], ["Shoes", "Shoes1"]));
		expect(description).toContain("Hat: Bandana");
		expect(description).toMatch(/Lower Clothing: Skirt1|ClothLower: Skirt1/);
		expect(description).not.toMatch(/Shoes: Shoes1/);
	});

	it("calls a deep red red, and near-black black", () => {
		expect(["#450202", "#222222", "#131313", "#150a0a"].map(c => colorName(c))).toEqual(["dark red", "black", "black", "black"]);
	});

	it("says which garment a decal is printed on, without its name", () => {
		g.ChatRoomData = null;
		const values = promptValues(dressed(["Cloth", "OffTheShoulderTop"], ["ClothLower", "Skirt1"], ["Decals", "Hogtied"]));
		expect(values.description).toContain("Printed logo on the chest of the OffTheShoulderTop");
		expect(values.description).not.toContain("Hogtied");
		expect(values.tags).toContain("print shirt");
		expect(values.tags).not.toContain("hogtied");
	});

	it("asks for a selfie of yourself, unless your arms were tied", () => {
		g.ChatRoomData = null;
		const mine = (...items: [string, string][]) => Object.assign(dressed(...items), { IsPlayer: () => true });
		expect(promptValues(mine(["Bra", "Bra1"], ["ItemMouth", "BallGag"])).selfie).toContain("selfie");
		expect(promptValues(mine(["ItemArms", "HempRope"])).selfie).toBe("");
		expect(promptValues(dressed(["Bra", "Bra1"])).selfie).toBe("");
	});

	it("only takes a mirror selfie where there'd be a mirror", () => {
		const random = Math.random;
		Math.random = () => 0; // the mirror, wherever there is one
		const selfieIn = (Background: string) => {
			g.ChatRoomData = { Background };
			frameSelfie();
			return promptValues(Object.assign(dressed(["Bra", "Bra1"]), { IsPlayer: () => true })).selfie;
		};
		for (const room of ["FancyBathroom1", "Bedroom3", "DressingRoom1", "BoutiqueMain", "LockerRoom"]) expect(selfieIn(room), room).toContain("mirror selfie");
		for (const room of ["Office1", "Beach", "Dungeon", "AsylumBedroom", "MainHall"]) expect(selfieIn(room), room).toContain("No mirror");
		Math.random = random;
		g.ChatRoomData = null;
	});

	it("leaves out what clothing is drawn over, such as a piercing under a skirt", () => {
		g.ChatRoomData = null;
		const under: [string, string][] = [["Bra", "Bra1"], ["Panties", "Panties1"], ["ItemVulvaPiercings", "RoundClitPiercing"], ["ItemNipplesPiercings", "RoundPiercing"]];
		const covered = dressed(["Cloth", "OffTheShoulderTop"], ["ClothLower", "Skirt1"], ...under);
		expect(contentCheck(covered)).toEqual({ level: ContentLevel.Clothed });
		expect(promptValues(covered).description).not.toMatch(/Bra1|Panties1|Piercing/);
		expect(promptValues(covered).description).toContain("Skirt1");
		// With nothing over them they're in the picture.
		const bare = dressed(...under);
		expect(promptValues(bare).description).toContain("RoundPiercing");
		expect(contentCheck(bare).level).toBe(ContentLevel.Exposed);
		// A tail hangs out from under the skirt.
		expect(promptValues(dressed(["ClothLower", "Skirt1"], ["ItemButt", "TailButtPlug"])).description).toContain("TailButtPlug");
	});

	it("a one-piece covers both, though BC's data doesn't say so", () => {
		expect(level(["Cloth", "EveningGown"])).toBe(ContentLevel.Clothed);
		expect(level(["Cloth", "Swimsuit1"])).toBe(ContentLevel.Clothed);
	});

	it("bars age-play assets, but not a babydoll nightie or a puffy dress", () => {
		for (const [group, name] of [["ItemTorso", "AdultBabyHarness"], ["Panties", "Diapers1"], ["ItemMouth", "PacifierGag"],
			["ItemMouth", "PaciGag"], ["ItemMouth", "RegressedMilk"], ["ItemMouth", "MilkBottle"], ["ItemHandheld", "Rattle"], ["ItemDevices", "Crib"],
			["ItemDevices", "Stroller"], ["ItemDevices", "Highchair"], ["ItemDevices", "Potty"]] as const)
			expect(contentCheck(dressed([group, name])).barred, name).toBeTruthy();
		expect(contentCheck(dressed(["Cloth", "BabydollDress1"])).barred).toBeUndefined();
		// BC's code names for its puffy dresses say "AdultBaby"; the dresses themselves are for anyone.
		for (const dress of ["AdultBabyDress1", "AdultBabyDress2", "AdultBabyDress3", "AdultBabyDress4"])
			expect(contentCheck(dressed(["Cloth", dress])).barred, dress).toBeUndefined();
	});

	it("allows school and Lolita cosplay, except in an exposed photo", () => {
		const covered = dressed(["Cloth", "StudentOutfit1"], ["ClothLower", "Skirt1"]);
		expect(contentCheck(covered)).toEqual({ level: ContentLevel.Clothed });
		expect(contentCheck(dressed(["Cloth", "LolitaShortDress"])).barred).toBeUndefined();
		expect(contentCheck(dressed(["Cloth", "StudentOutfit1"])).barred).toContain("exposed");
	});

	it("bars nursery and school rooms, but not the college", () => {
		const barredIn = (Background: string) => {
			g.ChatRoomData = { Background };
			return contentCheck(dressed(["Bra", "Bra1"], ["Panties", "Panties1"])).barred;
		};
		for (const room of ["Nursery", "SchoolHallway", "MiddletownSchool", "SlipperyClassroom"]) expect(barredIn(room), room).toBeTruthy();
		for (const room of ["CollegeClass1", "StudentBedroom1", "MainHall"]) expect(barredIn(room), room).toBeUndefined();
		g.ChatRoomData = null;
	});
});

// The outfit of an astral projection's ghost as it travels to the room (Modules/States/ghostBundle.ts): slimmed to what draws it, compressed,
// and, coming from another player, unpacked only within limits and only if it is shaped like an outfit.
import { describe, expect, it } from "vitest";
import { GHOST_MAX_ITEMS, GHOST_MAX_PACKED, packGhostBundle, slimBundle, unpackGhostBundle } from "Modules/States/ghostBundle";

const item = (extra: Record<string, unknown> = {}) => ({ Group: "ItemArms", Name: "HempRope", Color: "#7a5b2d", ...extra }) as unknown as AppearanceBundle[number];

describe("the ghost's outfit", () => {
	describe("slimBundle", () => {
		it("keeps what draws an item", () => {
			const drawn = item({ Color: ["#fff", "#000"], Property: { TypeRecord: { typed: 2 }, Opacity: 0.5, LockedBy: "ExclusivePadlock" } });
			expect(slimBundle([drawn])).toEqual([drawn]);
		});

		it("drops the crafting and difficulty of an item", () => {
			const slim = slimBundle([item({ Difficulty: 4, Craft: { Name: "Soulbind Rope", Description: "a long, long description", Lock: "x" } })]);
			expect(slim).toEqual([{ Group: "ItemArms", Name: "HempRope", Color: "#7a5b2d" }]);
		});

		it("keeps a lock's password and timers out of what the room is sent", () => {
			const slim = slimBundle([item({ Property: { LockedBy: "CombinationPadlock", CombinationNumber: "1234", Password: "hunter2", Hint: "pet", LockMemberNumber: 7, RemoveTimer: 99, Opacity: 1 } })]);
			expect(slim[0].Property).toEqual({ LockedBy: "CombinationPadlock", Opacity: 1 });
		});

		it("leaves no empty properties behind, and does not change the outfit it was given", () => {
			const original = [item({ Property: { Password: "x" }, Difficulty: 2 })];
			const slim = slimBundle(original);
			expect(slim[0]).not.toHaveProperty("Property");
			expect(original[0]).toMatchObject({ Property: { Password: "x" }, Difficulty: 2 });
		});
	});

	describe("pack and unpack", () => {
		it("hands back the slimmed outfit", () => {
			const outfit = [item(), item({ Group: "Cloth", Name: "Dress", Difficulty: 1 })];
			expect(unpackGhostBundle(packGhostBundle(outfit))).toEqual(slimBundle(outfit));
		});

		it("is much smaller than the outfit as plain text", () => {
			const outfit = Array.from({ length: 40 }, (_, i) => item({ Group: `Group${i}`, Name: `Item${i}`, Color: ["#7a5b2d", "#ffffff"], Property: { TypeRecord: { a: 1 }, Opacity: 1 } }));
			expect(packGhostBundle(outfit)!.length).toBeLessThan(JSON.stringify(outfit).length / 2);
		});

		it("sends no outfit rather than one too big for a packet", () => {
			const noise = () => Math.random().toString(36).slice(2);
			const huge = Array.from({ length: 200 }, (_, i) => item({ Group: `G${i}`, Name: noise() + noise() + noise(), Color: Array.from({ length: 30 }, noise) }));
			expect(packGhostBundle(huge)).toBeUndefined();
		});
	});

	describe("unpacking what another player sent", () => {
		const pack = (value: unknown) => LZString.compressToBase64(JSON.stringify(value));

		it("takes nothing that is not a string", () => {
			for (const value of [undefined, null, 5, {}, [], ["x"]]) expect(unpackGhostBundle(value)).toBeUndefined();
		});

		it("takes nothing that does not unpack", () => {
			expect(unpackGhostBundle("not compressed at all")).toBeUndefined();
			expect(unpackGhostBundle(LZString.compressToBase64("{ broken"))).toBeUndefined();
		});

		it("takes only an outfit: a list of items with a group and a name", () => {
			expect(unpackGhostBundle(pack({ Group: "Cloth", Name: "Dress" }))).toBeUndefined();
			expect(unpackGhostBundle(pack([{ Group: "Cloth" }]))).toBeUndefined();
			expect(unpackGhostBundle(pack([null]))).toBeUndefined();
			expect(unpackGhostBundle(pack([{ Group: "Cloth", Name: "Dress" }]))).toEqual([{ Group: "Cloth", Name: "Dress" }]);
		});

		it("takes no more items than an outfit has", () => {
			const many = Array.from({ length: GHOST_MAX_ITEMS + 1 }, (_, i) => ({ Group: `G${i}`, Name: "x" }));
			expect(unpackGhostBundle(pack(many))).toBeUndefined();
		});

		it("keeps unpacking correctly after it has seen more outfits than it remembers", () => {
			const outfits = Array.from({ length: 40 }, (_, i) => [{ Group: "Cloth", Name: `Dress${i}` }]);
			for (const outfit of outfits) expect(unpackGhostBundle(pack(outfit))).toEqual(outfit);
			expect(unpackGhostBundle(pack(outfits[0]))).toEqual(outfits[0]); // the first, long since forgotten
			expect(unpackGhostBundle(pack(outfits[39]))).toEqual(outfits[39]); // the last, still remembered
		});

		it("takes nothing bigger than a packet carries, before trying to unpack it", () => {
			expect(unpackGhostBundle("A".repeat(GHOST_MAX_PACKED + 1))).toBeUndefined();
		});

		it("takes nothing that unpacks into far more than an outfit", () => {
			expect(unpackGhostBundle(pack([{ Group: "Cloth", Name: "x".repeat(200_000) }]))).toBeUndefined();
		});
	});
});

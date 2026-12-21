// The pieces of how public settings travel (Modules/publicSync.ts): the text each part is compared by, the hash two copies are told apart by,
// the compressed form in a packet, and what is taken from a packet another player sent.
import { describe, expect, it } from "vitest";
import { JSON_MAX, PACKED_MAX, PARTS_MAX, PublicSyncSession, hashOf, pack, partsOf, unpack } from "Modules/publicSync";

describe("public settings on the wire", () => {
	describe("partsOf", () => {
		it("is the text of each part, and null for a part with nothing", () => {
			expect(partsOf({ A: { x: 1 }, B: undefined, C: "c" })).toEqual({ A: '{"x":1}', B: "null", C: '"c"' });
		});
	});

	describe("hashOf", () => {
		it("is the same for the same settings whichever order they were built in", () => {
			expect(hashOf({ A: "1", B: "2" })).toBe(hashOf({ B: "2", A: "1" }));
		});

		it("tells settings apart that differ by one part, by a character, or by which part holds it", () => {
			const base = { A: '{"x":1}', B: '{"y":2}' };
			expect(hashOf({ ...base, A: '{"x":2}' })).not.toBe(hashOf(base));
			expect(hashOf({ ...base, B: '{"y":2} ' })).not.toBe(hashOf(base));
			expect(hashOf({ A: '{"x":1}{"y":2}', B: "" })).not.toBe(hashOf({ A: '{"x":1}', B: '{"y":2}' }));
			expect(hashOf({ AB: "x" })).not.toBe(hashOf({ A: "Bx" }));
		});

		it("is short", () => {
			expect(hashOf(partsOf({ Version: "v1", Module: { settings: Array.from({ length: 200 }, (_, i) => i) } })).length).toBeLessThanOrEqual(11);
		});
	});

	describe("pack and unpack", () => {
		it("hand back what was packed, all of it or only the named parts", () => {
			const settings = { Version: "v1", HypnoModule: { overrideWords: "obey", list: [1, 2] }, CollarModule: { tight: true } };
			const parts = partsOf(settings);
			expect(unpack(pack(parts))).toEqual(settings);
			expect(unpack(pack(parts, ["CollarModule"]))).toEqual({ CollarModule: { tight: true } });
		});

		it("is smaller than the text it holds", () => {
			const parts = partsOf({ Module: { words: Array.from({ length: 80 }, (_, i) => `a word number ${i % 7}`) } });
			expect(pack(parts)!.length).toBeLessThan(parts.Module.length / 2);
		});

		it("sends nothing rather than something too big for a packet", () => {
			const noise = () => Math.random().toString(36).slice(2);
			expect(pack(partsOf({ Big: Array.from({ length: 4000 }, noise) }))).toBeUndefined();
		});
	});

	describe("unpacking what another player sent", () => {
		const packed = (value: unknown) => LZString.compressToBase64(JSON.stringify(value));

		it("takes nothing that is not a string, or that does not unpack", () => {
			for (const value of [undefined, null, 5, {}, [], ""]) expect(unpack(value)).toBeUndefined();
			expect(unpack("not compressed at all")).toBeUndefined();
			expect(unpack(LZString.compressToBase64("{ broken"))).toBeUndefined();
		});

		it("takes only an object of settings", () => {
			for (const value of [[], [{ a: 1 }], "text", 5, null]) expect(unpack(packed(value))).toBeUndefined();
			expect(unpack(packed({ A: 1 }))).toEqual({ A: 1 });
		});

		it("takes no more parts than the settings have, and no oddly named ones", () => {
			expect(unpack(packed(Object.fromEntries(Array.from({ length: PARTS_MAX + 1 }, (_, i) => [`Part${i}`, 1]))))).toBeUndefined();
			expect(unpack(LZString.compressToBase64('{"__proto__":{"polluted":true}}'))).toBeUndefined();
			expect(unpack(LZString.compressToBase64('{"constructor":{}}'))).toBeUndefined();
			expect(unpack(packed({ ["x".repeat(65)]: 1 }))).toBeUndefined();
		});

		it("takes nothing bigger than a packet carries, before trying to unpack it", () => {
			expect(unpack("A".repeat(PACKED_MAX + 1))).toBeUndefined();
		});

		it("takes nothing that unpacks into far more than settings", () => {
			expect(unpack(packed({ Big: "x".repeat(JSON_MAX) }))).toBeUndefined();
		});

		it("does not pollute anything with a part named like an object's own", () => {
			unpack(LZString.compressToBase64('{"__proto__":{"polluted":true}}'));
			expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		});
	});

	describe("a session", () => {
		const copy = (hash: string) => ({ hash, parts: {}, at: {} });

		it("keeps what it holds of a player across rooms, and forgets the room itself", () => {
			const session = new PublicSyncSession();
			session.keep(5, copy("h"));
			session.roomHas = { A: "1" };
			session.legacy.add(6);
			session.askedAt.set(5, 1);
			session.forgetRoom();
			expect(session.copyOf(5)?.hash).toBe("h");
			expect(session.roomHas).toBeNull();
			expect(session.legacy.size).toBe(0);
			expect(session.askedAt.size).toBe(0);
		});

		it("holds the most recent players, and lets the longest unseen go", () => {
			const session = new PublicSyncSession();
			for (let id = 1; id <= 256; id++) session.keep(id, copy(`h${id}`));
			session.copyOf(1); // seen again
			session.keep(1000, copy("new"));
			expect(session.copyOf(1)).toBeDefined();
			expect(session.copyOf(2)).toBeUndefined();
			expect(session.copyOf(1000)).toBeDefined();
		});
	});
});

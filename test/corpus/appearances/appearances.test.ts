// Runs the appearance corpus: captured characters, layered as BC drew them, through the prompt's description. Must-pass cases
// fail the run on regression; `gap` cases fail it once they pass, so they get graduated.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreModule } from "Modules/core";
import { PhotoArtModule } from "Modules/photo-art";
import { promptValues } from "PhotoArt/describe";
import { boot, player, resetWorld } from "../../harness/world";
import { CAPTURES, readCapture, wearCapture } from "./load";
import { AppearanceCase, CASES } from "./cases";

const run = (c: AppearanceCase) => {
	const C = wearCapture(player(), readCapture(c.capture));
	const v = promptValues(C as unknown as Character, { skipAdjusted: c.skipAdjusted ?? false }, c.zone ?? "body");
	return c.in === "tags" ? v.tags : v.description;
};
const misses = (c: AppearanceCase, text: string) => [
	...(c.says ?? []).filter(pattern => !pattern.test(text)).map(pattern => `doesn't say ${pattern}`),
	...(c.never ?? []).filter(pattern => pattern.test(text)).map(pattern => `says ${pattern}`),
];

describe("appearance corpus", () => {
	beforeAll(() => { boot(new CoreModule(), new PhotoArtModule()); });
	beforeEach(() => {
		resetWorld({ MemberNumber: 1, Nickname: "Sera", LSCG: { GlobalModule: { enabled: true } } });
		vi.stubGlobal("ChatRoomData", { Background: "Castle" });
	});

	it("has a case for every capture", () => {
		for (const capture of CAPTURES) expect(CASES.some(c => c.capture === capture), capture).toBe(true);
	});

	for (const c of CASES) {
		it(`${c.capture}: ${c.name}${c.gap ? " (gap)" : ""}`, () => {
			const text = run(c);
			const missed = misses(c, text);
			if (c.gap) expect(missed, `passes now: graduate it (${c.gap})`).not.toEqual([]);
			else expect(missed, text).toEqual([]);
		});
	}
});

// What the conditions code does with a player whose settings we only hold in part. Their first change can reach us before the rest of them
// has come back (we ask for it, and it takes a round trip), and a player on a version from before conditions never has the part. Either way
// they have no `StateModule` to read, and nothing of theirs is in effect: drawing them, and every question about their conditions, must go on.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CoreModule } from "Modules/core";
import { StateModule } from "Modules/states";
import { IsIncapacitated, stateOf, statesOf } from "utils";
import { addToRoom, boot, resetWorld } from "../harness/world";
import { receive } from "../harness/room";
import { makeCharacter } from "../harness/fixtures";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any;
const wire = (fields: Record<string, unknown>) => ({ IsLSCG: true, reply: false, target: null, version: "v0", settings: null, ...fields }) as unknown as LSCGMessageModel;

describe("a player whose conditions we do not hold", () => {
	let states: StateModule;

	beforeAll(() => {
		[, states] = boot(new CoreModule(), new StateModule());
	});

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true }, StateModule: { states: [] } } });
		states.init();
	});


	/** Someone whose first change reached us as only the part that changed: all that we hold of them. */
	const partial = () => {
		const from = addToRoom(makeCharacter({ MemberNumber: 7 }));
		receive.hidden(from, wire({ type: "sync", proto: 2, settings: { HypnoModule: { overrideWords: "x" } } }));
		expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "x" } });
		expect(from.LSCG?.StateModule).toBeUndefined();
		return from;
	};

	it("reads as having no conditions", () => {
		const from = partial();
		expect(statesOf(from)).toEqual([]);
		expect(stateOf(from, "astral-projection")).toBeUndefined();
		expect(IsIncapacitated(from as never)).toBe(false);
	});

	it("reads as having none when there is nothing of theirs at all, or a conditions part with no list", () => {
		for (const C of [undefined, null, makeCharacter({ MemberNumber: 8 }), Object.assign(makeCharacter({ MemberNumber: 9 }), { LSCG: { StateModule: {} } })])
			expect(statesOf(C as never)).toEqual([]);
	});

	it("finds a condition that is held", () => {
		const from = addToRoom(makeCharacter({ MemberNumber: 7, LSCG: { StateModule: { states: [{ type: "asleep", active: true, extensions: {} }] } } }));
		expect(stateOf(from, "asleep")?.active).toBe(true);
		expect(stateOf(from, "frozen")).toBeUndefined();
		expect(IsIncapacitated(from as never)).toBe(true);
	});

	it("is drawn without the astral projection hook failing", () => {
		const from = partial();
		expect(() => g.CharacterLoadCanvas(from)).not.toThrow();
	});

	it.each(["DialogLoad", "DialogLeave"])("is spoken to without %s failing", name => {
		const from = partial();
		g.CurrentCharacter = from;
		expect(() => g[name]()).not.toThrow();
	});

	it("is not hurt by the pose and size hooks either", () => {
		const from = partial();
		expect(() => g.PoseSetActive(from, "Kneel")).not.toThrow();
		expect(() => states.AstralProjectionState.GetCachedChar(from as never, "k")).not.toThrow();
	});
});

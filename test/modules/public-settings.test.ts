// The settings packet every LSCG player sends to the room (CoreModule.publicSettings), and so what each of the room's clients receives on
// every join and every change. It is only worth sending what another client reads: this pins down what is left out, and what stays in.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ActivityModule } from "Modules/activities";
import { ConsentModule } from "Modules/consent";
import { CoreModule } from "Modules/core";
import { CollarModule } from "Modules/collar";
import { CursedItemModule } from "Modules/cursed-item";
import { HypnoModule } from "Modules/hypno";
import { OutfitCollectionModule } from "Modules/outfitCollection";
import { SplatterModule } from "Modules/splatter";
import { StateModule } from "Modules/states";
import { boot, resetWorld } from "../harness/world";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Packet = Record<string, any>;

describe("the public settings packet", () => {
	let core: CoreModule;
	let collar: CollarModule;
	let cursed: CursedItemModule;
	let hypno: HypnoModule;
	let splatter: SplatterModule;
	let states: StateModule;

	beforeAll(() => {
		[core, , , hypno, collar, cursed, , splatter, states] = boot(
			new CoreModule(), new ConsentModule(), new ActivityModule(), new HypnoModule(), new CollarModule(), new CursedItemModule(), new OutfitCollectionModule(), new SplatterModule(), new StateModule(),
		);
	});

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true } } });
	});

	const packet = () => core.publicSettings as unknown as Packet;

	describe("what only the player's own client reads", () => {
		it("leaves the cursed-item module out, whatever is set in it", () => {
			cursed.settings.CursedItems = [{ Name: "A cursed collar", Enabled: true }] as typeof cursed.settings.CursedItems;
			cursed.settings.Vulnerable = true;
			expect(packet()).not.toHaveProperty("CursedItemModule");
		});

		it("leaves the collar's knockout and reminder settings out", () => {
			Object.assign(collar.settings, { knockout: true, knockoutMinutes: 7, publicReminders: true });
			expect(packet().CollarModule).not.toHaveProperty("knockout");
			expect(packet().CollarModule).not.toHaveProperty("knockoutMinutes");
			expect(packet().CollarModule).not.toHaveProperty("publicReminders");
		});

		it("leaves the hypnosis settings of the player's own trance out", () => {
			Object.assign(hypno.settings, { randomTrigger: true, enableArousal: true, immersive: true });
			for (const key of ["randomTrigger", "enableArousal", "immersive"])
				expect(packet().HypnoModule).not.toHaveProperty(key);
		});

		it("leaves the splatter settings that only decide the player's own splats out", () => {
			Object.assign(splatter.settings, { autoSplat: false, uncontrollableWhenBound: false, minArousal: 10 });
			for (const key of ["autoSplat", "uncontrollableWhenBound", "minArousal"])
				expect(packet().SplatterModule).not.toHaveProperty(key);
		});
	});

	describe("what other clients read", () => {
		it("still carries what another player checks before a splat", () => {
			Object.assign(splatter.settings, { giver: true, taker: true, whitelist: [5], blacklist: [6], requireLover: true, colorOverride: "#ff0000" });
			expect(packet().SplatterModule).toMatchObject({ giver: true, taker: true, whitelist: [5], blacklist: [6], requireLover: true, colorOverride: "#ff0000" });
		});

		it("still carries what another player's breath bar and choke collar need", () => {
			Object.assign(collar.settings, { breathplayEnabled: true, showBreathBar: false, allowButtons: true, maskChokeLevel: 2 });
			expect(packet().CollarModule).toMatchObject({ breathplayEnabled: true, showBreathBar: false, allowButtons: true, maskChokeLevel: 2 });
		});

		it("still carries what the remote screens show and edit", () => {
			Object.assign(hypno.settings, { overrideWords: "obey", awakeners: "wake", cycleTime: 12 });
			Object.assign(collar.settings, { tightTrigger: "tight", breathHoldSeconds: 45 });
			expect(packet().HypnoModule).toMatchObject({ overrideWords: "obey", awakeners: "wake", cycleTime: 12 });
			expect(packet().CollarModule).toMatchObject({ tightTrigger: "tight", breathHoldSeconds: 45 });
		});

		it("never carries more than the model defines", () => {
			// A module's settings are copied key by key, and only the keys the packet's model has
			collar.settings.stats.collarPassoutCount = 99;
			expect(packet().CollarModule).not.toHaveProperty("stats");
		});
	});

	describe("the states", () => {
		type PublishedState = { type: string; active: boolean; extensions?: Record<string, unknown> };
		const setStates = (list: Partial<PublishedState & { activatedBy: number; activatedAt: number; recoveredAt: number; activationCount: number; duration: number }>[]) => { states.settings.states = list as typeof states.settings.states; };
		const published = () => (packet().StateModule.states as PublishedState[]);
		const publishedTypes = () => published().map(s => s.type);

		it("publishes only the states that are in effect", () => {
			setStates([
				{ type: "ghost", active: true, extensions: {} },
				{ type: "negative", active: false, extensions: {} },
				{ type: "enlarged", active: true, extensions: {} },
				{ type: "pairings", active: false, extensions: {} },
			]);
			expect(publishedTypes()).toEqual(["ghost", "enlarged"]);
		});

		it("keeps the hypnotized state when the trance is over, as the remote screen still reads who hypnotized the wearer", () => {
			setStates([{ type: "hypnotized", active: false, activatedBy: 7, extensions: {} }, { type: "ghost", active: false, extensions: {} }]);
			expect(published()).toEqual([expect.objectContaining({ type: "hypnotized", active: false, activatedBy: 7 })]);
		});

		it("leaves out the eyes a trance restores afterwards", () => {
			setStates([{
				type: "hypnotized", active: true, extensions: {
					existingEye1Name: "Eyes", existingEye1Color: "#fff", existingEye2Name: "Eyes2", existingEye2Color: "#eee", existingEyeExpression: "Closed",
				},
			}]);
			expect(published()[0].extensions).toEqual({});
		});

		it("still leaves the outfit snapshots out", () => {
			setStates([{ type: "polymorphed", active: true, extensions: { stored: "abc", outfits: "def", "slot-snapshot": "ghi", "stored-outfit": "jkl" } }]);
			expect(published()[0].extensions).toEqual({});
		});

		it("carries only the extensions other players read, by state", () => {
			const pairings = [{ id: 5, since: 1 }];
			setStates([
				{ type: "buffed", active: true, extensions: { negative: true, note: "mine" } },
				{ type: "resized", active: true, extensions: { enlarged: true, originalHeightRatio: 0.9 } },
				{ type: "orgasm-siphoned", active: true, extensions: { pairings, other: 1 } },
				{ type: "arousal-paired", active: true, extensions: { pairings } },
				{ type: "spell-effects", active: true, extensions: { "active-effects": [{ id: "a", effect: "web" }], "spell-effects": "gone" } },
				{ type: "ghost", active: true, extensions: { negative: true } },
			]);
			expect(published().map(s => s.extensions)).toEqual([
				{ negative: true }, { enlarged: true }, { pairings }, { pairings }, { "active-effects": [{ id: "a", effect: "web" }] }, {},
			]);
		});

		it("carries a ghost as its packed outfit, pose and current expressions", () => {
			setStates([{ type: "astral-projection", active: true, extensions: { ghost: { z: "packed", p: { BodyLower: "Kneel" }, ge: "Dazed", gm: "Smirk", e: "Angry", m: "Grin" } } }]);
			expect(published()[0].extensions).toEqual({ ghost: { z: "packed", p: { BodyLower: "Kneel" }, ge: "Dazed", gm: "Smirk" } });
		});

		it("does not carry an outfit a ghost still holds whole from before it was packed", () => {
			setStates([{ type: "astral-projection", active: true, extensions: { ghost: { a: [{ Group: "Cloth", Name: "Robe" }], p: {} } } }]);
			expect(published()[0].extensions?.ghost).not.toHaveProperty("a");
		});

		it("does not carry what a state keeps for its own bookkeeping", () => {
			setStates([{ type: "buffed", active: true, activatedBy: 9, activatedAt: 1766230000123, recoveredAt: 1766220000456, activationCount: 14, duration: 600000, extensions: { negative: false } }]);
			expect(published()).toEqual([{ type: "buffed", active: true, extensions: { negative: false } }]);
		});

		it("keeps who hypnotized the wearer, and only for the trance", () => {
			setStates([
				{ type: "hypnotized", active: true, activatedBy: 7, activatedAt: 5, extensions: {} },
				{ type: "frozen", active: true, activatedBy: 8, extensions: {} },
			]);
			expect(published()).toEqual([
				{ type: "hypnotized", active: true, activatedBy: 7, extensions: {} },
				{ type: "frozen", active: true, extensions: {} },
			]);
		});

		it("does not change the wearer's own states while publishing", () => {
			setStates([{ type: "ghost", active: false, extensions: { existingEye1Name: "Eyes" } }]);
			published();
			expect(states.settings.states).toHaveLength(1);
			expect(states.settings.states[0].extensions).toEqual({ existingEye1Name: "Eyes" });
		});
	});

});

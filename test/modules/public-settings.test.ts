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

	beforeAll(() => {
		[core, , , hypno, collar, cursed, , splatter] = boot(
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
			collar.settings.stats.chokeCount = 99;
			expect(packet().CollarModule).not.toHaveProperty("stats");
		});
	});

});

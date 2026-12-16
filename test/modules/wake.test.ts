// Waking a sleeper: a drink splashed in the face, a lover's kiss (opt-in) and electric shocks.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreModule } from "Modules/core";
import { ConsentModule } from "Modules/consent";
import { ActivityModule } from "Modules/activities";
import { CollarModule } from "Modules/collar";
import { InjectorModule } from "Modules/injector";
import { LeashingModule } from "Modules/leashing";
import { StateModule } from "Modules/states";
import { boot, resetWorld, player, addToRoom } from "../harness/world";
import { makeCharacter, type FixtureCharacter } from "../harness/fixtures";
import { receive } from "../harness/room";

describe("waking up", () => {
	let activities: ActivityModule;
	let injector: InjectorModule;
	let states: StateModule;
	let alice: FixtureCharacter;

	beforeAll(() => {
		[, , activities, , , injector, states] = boot(
			new CoreModule(), new ConsentModule(), new ActivityModule(), new LeashingModule(),
			new CollarModule(), new InjectorModule(), new StateModule(),
		);
	});

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, Nickname: "Sera", LSCG: { GlobalModule: { enabled: true } } });
		activities.init();
		injector.init();
		states.init();
		alice = addToRoom(makeCharacter({ MemberNumber: 2, Nickname: "Alice" }));
		states.SleepState.Activate();
	});

	const asleep = () => states.SleepState.Active;
	const does = (group: string, activity: string, target = player() as never) => receive.activity(alice, group, activity, target);
	const shock = (content = "TriggerShock1", target = 1) =>
		g.ChatRoomMessage({ Type: "Action", Content: content, Sender: 2, Dictionary: [{ Tag: "DestinationCharacter", MemberNumber: target }] });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const g = globalThis as any;

	describe("cold water", () => {
		it("wakes by default", () => {
			does("ItemHead", "LSCG_SplashFace");
			expect(asleep()).toBe(false);
		});

		it("can be turned off, and needs permission", () => {
			vi.mocked(g.ServerChatRoomGetAllowItem).mockReturnValueOnce(false);
			does("ItemMouth", "LSCG_SplashFace");
			expect(asleep()).toBe(true);
			activities.settings.wakeOnSplash = false;
			does("ItemMouth", "LSCG_SplashFace");
			expect(asleep()).toBe(true);
		});

		it("empties the glass it was thrown from, even with drugs off", () => {
			const drink = vi.spyOn(injector, "ConsumeSip");
			injector.settings.enabled = false;
			g.ActivityDictionaryText = vi.fn(() => "");
			g.CommonStringSubstitute = vi.fn((s: string) => s);
			g.ServerSend("ChatRoomChat", {
				Type: "Activity", Content: "ChatOther-ItemHead-LSCG_SplashFace",
				Dictionary: [{ Tag: "ActivityName", text: "LSCG_SplashFace" }, { Tag: "DestinationCharacter", MemberNumber: 2 }],
			});
			expect(drink).toHaveBeenCalledWith(true, false);
			drink.mockRestore();
		});

		it("only wakes whoever it was thrown at", () => {
			does("ItemMouth", "LSCG_SplashFace", addToRoom(makeCharacter({ MemberNumber: 3 })) as never);
			expect(asleep()).toBe(true);
		});
	});

	describe("true love's kiss", () => {
		it("does nothing until turned on", () => {
			player().LoverMemberNumber = [2];
			does("ItemMouth", "Kiss");
			expect(asleep()).toBe(true);
		});

		it("needs a lover, and the lips", () => {
			activities.settings.wakeOnLoversKiss = true;
			does("ItemMouth", "Kiss");
			player().LoverMemberNumber = [2];
			does("ItemHands", "Kiss");
			expect(asleep()).toBe(true);
			does("ItemMouth", "PoliteKiss"); // a friendly peck isn't it
			expect(asleep()).toBe(true);
			does("ItemMouth", "FrenchKiss");
			expect(asleep()).toBe(false);
		});

		it.each(["Kiss", "GaggedKiss", "GagKiss"])("counts %s", kiss => {
			activities.settings.wakeOnLoversKiss = true;
			player().LoverMemberNumber = [2];
			does("ItemMouth", kiss);
			expect(asleep()).toBe(false);
		});
	});

	describe("shocks", () => {
		it("wake by default, from a shock item or a handheld", () => {
			shock();
			expect(asleep()).toBe(false);
			states.SleepState.Activate();
			does("ItemButt", "ShockItem");
			expect(asleep()).toBe(false);
		});

		it("can be turned off, and only count when they hit you", () => {
			shock("TriggerShock2", 3);
			expect(asleep()).toBe(true);
			activities.settings.wakeOnShock = false;
			shock();
			does("ItemButt", "ShockItem");
			expect(asleep()).toBe(true);
		});
	});
});

// The breath model, and what CollarModule does with it: partial recovery between chokes, sources not cancelling each
// other, safeword, the face colour coming back down, knockout leaving other sleep alone, and the published bar.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { advanceBreath, breathFlow, breathImpairment, breathlessStutter, breathStage, estimateBreath, breathWobble } from "Modules/breath";
import { CoreModule } from "Modules/core";
import { ConsentModule } from "Modules/consent";
import { ActivityModule } from "Modules/activities";
import { CollarModule } from "Modules/collar";
import { InjectorModule } from "Modules/injector";
import { LeashingModule } from "Modules/leashing";
import { StateModule } from "Modules/states";
import { boot, resetWorld, player, addToRoom } from "../harness/world";
import { makeGroup, makeAsset, makeCharacter, wear, makeItem, type FixtureCharacter } from "../harness/fixtures";
import { receive, sent } from "../harness/room";
import { rawStub } from "../harness/bc-lite";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any;

describe("breath math", () => {
	it("settles at a floor for a partial choke and only empties at level 4", () => {
		expect([0, 1, 2, 3, 4].map(choke => breathFlow(choke, 100, {}).target)).toEqual([100, 100, 75, 40, 0]);
		expect(advanceBreath(100, breathFlow(3, 100, {}), 10 * 60000)).toBe(40);
	});

	it("empties in the holding time", () => {
		expect(advanceBreath(100, breathFlow(4, 100, {}), 60000)).toBe(0);
		expect(advanceBreath(100, breathFlow(4, 100, { breathHoldSeconds: 120 }), 60000)).toBe(50);
	});

	it("recovers in the recovery time, and ignores settings out of range", () => {
		expect(advanceBreath(0, breathFlow(0, 0, {}), 15000)).toBe(50);
		expect(advanceBreath(0, breathFlow(0, 0, { breathRecoverySeconds: 60 }), 15000)).toBe(25);
		expect(breathFlow(0, 0, { breathRecoverySeconds: 0 }).ratePerSec).toBe(20);
		expect(breathFlow(4, 100, { breathHoldSeconds: NaN }).ratePerSec).toBeCloseTo(100 / 60);
	});

	it("lands on each stage on time when ticked a second at a time", () => {
		const flow = breathFlow(4, 100, { breathHoldSeconds: 30 });
		let level = 100;
		const at: number[] = [];
		for (let t = 1; t <= 30; t++) {
			const before = breathStage(level);
			level = advanceBreath(level, flow, 1000);
			if (breathStage(level) > before) at.push(t);
		}
		expect(at).toEqual([15, 24, 30]);
	});

	it("names the stages", () => {
		expect([100, 51, 50, 20, 0].map(breathStage)).toEqual([0, 0, 1, 2, 3]);
	});

	it("carries someone else's breath forward, either way, and rejects junk", () => {
		expect(estimateBreath({ level: 100, target: 0, ratePerSec: 2, choke: 4 }, 1000, 11000)).toBe(80);
		expect(estimateBreath({ level: 10, target: 100, ratePerSec: 2, choke: 0 }, 1000, 11000)).toBe(30);
		expect(estimateBreath(undefined, 1000)).toBeUndefined();
		expect(estimateBreath({ level: "x" } as never, 1000)).toBeUndefined();
	});

	it("stutters words, leaving anything out of character alone", () => {
		expect(breathlessStutter("please don't stop (brb a sec)", () => 0)).toBe("p-please d-don't s-stop (brb a sec)");
		expect(breathlessStutter("é ok", () => 0.9)).toBe("é... ok...");
		expect(breathlessStutter("hello (unclosed aside", () => 0.5)).toBe("hello (unclosed aside");
	});

	it("counts being short of breath like a choke level", () => {
		expect(breathImpairment(0, 100)).toBe(0);
		expect(breathImpairment(0, 10)).toBe(3);
		expect(breathImpairment(4, 100)).toBe(4);
	});
});

describe("CollarModule breath", () => {
	let collar: CollarModule;
	let injector: InjectorModule;
	let states: StateModule;
	let activities: ActivityModule;
	let alice: FixtureCharacter;

	beforeAll(() => {
		[, , activities, , collar, injector, states] = boot(
			new CoreModule(), new ConsentModule(), new ActivityModule(), new LeashingModule(),
			new CollarModule(), new InjectorModule(), new StateModule(),
		);
	});

	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("CharacterSetFacialExpression", vi.fn());
		resetWorld({
			MemberNumber: 1, Nickname: "Sera",
			LSCG: { GlobalModule: { enabled: true }, MiscModule: { chokeChainEnabled: true, gagChokeEnabled: true, handChokeEnabled: true } },
		});
		activities.init();
		injector.init();
		states.init();
		collar.init();
		collar.settings.enabled = true;
		collar.settings.breathplayEnabled = true;
		collar.settings.collar = {} as never;
		collar.handChokeModifier = 0;
		collar.chainChokeModifier = 0;
		collar.isPluggedUp = false;
		collar.plugSuppressed = false;
		collar.ResetBreath();
		alice = addToRoom(makeCharacter({ MemberNumber: 2, Nickname: "Alice" }));
		wear(player(), makeItem(makeAsset(makeGroup({ Name: "ItemNeck" }), { Name: "PlainCollar" })));
	});

	afterEach(() => {
		collar.ResetBreath();
		g.SpeechGetTotalGagLevel.mockReturnValue(0);
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	const handChoke = (steps = 2) => { for (let i = 0; i < steps; i++) collar.HandChoke(alice as never); };
	const seconds = (s: number) => vi.advanceTimersByTime(s * 1000);

	it("a hand on the neck costs no air, and a second choke cuts it off entirely", () => {
		handChoke(1);
		seconds(120);
		expect([collar.totalChokeLevel, collar.breath]).toEqual([1, 100]);
		handChoke(1);
		expect([collar.totalChokeLevel, collar.isPassingOut]).toEqual([4, true]);
	});

	it("letting go only gives back the air there has been time for", () => {
		handChoke();
		seconds(30);
		collar.ReleaseHandChoke(null, false);
		expect(collar.breath).toBe(50);
		seconds(3);
		expect(collar.breath).toBe(60);
		handChoke();
		seconds(36);
		expect(collar.isPassingOut).toBe(false); // out already, well short of a fresh 60 seconds
		expect(collar.settings.stats.handPassoutCount).toBe(1);
	});

	it("releasing a hand neither stops the collar easing off nor its choke", () => {
		for (let i = 0; i < 3; i++) collar.IncreaseCollarChoke();
		handChoke(1);
		expect(collar.isPassingOut).toBe(true);
		collar.ReleaseHandChoke(null, false);
		expect(collar.isPassingOut).toBe(false);
		seconds(121);
		expect(collar.settings.chokeLevel).toBe(2);
	});

	it("passing out leaves nothing else still blocking the airway", () => {
		collar.chainChokeModifier = 4;
		handChoke(1);
		seconds(61);
		expect(collar.totalChokeLevel).toBe(0);
		expect(collar.isPassingOut).toBe(false);
	});

	it("the safeword clears every source and the breath, and a gag still on doesn't start again", () => {
		wear(player(), makeItem(makeAsset(makeGroup({ Name: "ItemNose" }), { Name: "NosePlugs" })));
		g.SpeechGetTotalGagLevel.mockReturnValue(8);
		collar.chainChokeModifier = 2;
		collar.CheckGagSuffocate("", null);
		seconds(20);
		collar.safeword();
		collar.CheckGagSuffocate("TimerProcess", null);
		expect([collar.totalChokeLevel, collar.breath, collar.isPassingOut]).toEqual([0, 100, false]);

		g.SpeechGetTotalGagLevel.mockReturnValue(0);
		collar.CheckGagSuffocate("", null);
		g.SpeechGetTotalGagLevel.mockReturnValue(8);
		collar.CheckGagSuffocate("", null);
		expect(collar.isPassingOut).toBe(true);
	});

	it("a full pump gag keeps choking through later checks, until it is let down", () => {
		g.SpeechGetTotalGagLevel.mockReturnValue(7);
		collar.CheckGagSuffocate("PumpGagpumpsTo", null);
		collar.CheckGagSuffocate("TimerProcess", null);
		expect(collar.isPluggedUp).toBe(true);
		expect(collar.isPassingOut).toBe(true);
		g.SpeechGetTotalGagLevel.mockReturnValue(5);
		collar.CheckGagSuffocate("PumpGagdeflatesTo", null);
		expect(collar.isPluggedUp).toBe(false);
	});

	it("gag and chain choking work without the control collar", () => {
		collar.settings.enabled = false;
		expect([collar.gagChokeEnabled, collar.chokeChainEnabled]).toEqual([true, true]);
		player().LSCG.GlobalModule.enabled = false;
		expect([collar.gagChokeEnabled, collar.chokeChainEnabled]).toEqual([false, false]);
	});

	it("the face comes back down as the air returns", () => {
		const blush = () => g.CharacterSetFacialExpression.mock.calls.filter((c: unknown[]) => c[1] === "Blush").at(-1)?.[2];
		handChoke();
		seconds(52);
		expect(blush()).toBe("VeryHigh");
		collar.ReleaseHandChoke(null, false);
		seconds(18);
		expect(blush()).toBe("Low");
		seconds(15);
		expect(blush()).toBeNull(); // BC's default face
	});

	it("keeps a sleeper from standing back up", () => {
		vi.unstubAllGlobals();
		g.PoseAllStanding = ["BaseLower"];
		g.PoseAllKneeling = ["Kneel"];
		g.PoseChangeStatus = { NEVER: 0, ALWAYS: 3 };
		const status = rawStub("PoseCanChangeUnaidedStatus")!.mockReturnValue(3);
		const ask = (pose: string) => (window as any).PoseCanChangeUnaidedStatus(player(), pose);
		expect(ask("BaseLower")).toBe(3);
		states.SleepState.Activate();
		expect(ask("BaseLower")).toBe(0);
		expect(ask("Kneel")).toBe(3);
		expect(player().CanWalk()).toBe(false);
		const move = rawStub("ChatRoomMapViewMove")!;
		move.mockClear();
		(window as any).ChatRoomMapViewMove("North");
		expect(move).not.toHaveBeenCalled();
		(window as any).ChatRoomMapViewMove("North", true); // dragged
		expect(move).toHaveBeenCalledTimes(1);
		status.mockReset();
	});

	it("keeps a sleeper's eyes shut, and lets them open on waking", () => {
		vi.unstubAllGlobals(); // back to the hooked function, which the plain stub stands in front of
		const eyes = rawStub("CharacterSetFacialExpression")!;
		const set = (expression: string | null) => (window as any).CharacterSetFacialExpression(player(), "Eyes", expression);
		states.SleepState.Activate();
		eyes.mockClear();
		set(null);
		set("Lewd");
		expect(eyes).not.toHaveBeenCalled();
		states.SleepState.Recover();
		expect(eyes.mock.calls.map(c => c[2])).toContain("Dazed");
	});

	it("a knockout leaves an unrelated sleep alone", () => {
		states.SleepState.Activate(undefined, 60 * 60000);
		collar.settings.knockoutMinutes = 1;
		collar.Knockout();
		seconds(120);
		expect(states.SleepState.Active).toBe(true);
	});

	it("a knockout of 0 minutes lasts until someone wakes them, even with drugs off", () => {
		collar.settings.knockoutMinutes = 0;
		injector.settings.enabled = false;
		collar.Knockout();
		seconds(24 * 60 * 60);
		expect(states.SleepState.Active).toBe(true);
		expect(states.SleepState.config.duration).toBeUndefined();

		receive.activity(alice, "ItemNose", "Pet", player() as never);
		expect(states.SleepState.Active).toBe(false);
	});

	it("publishes the breath and total choke, and reads another player's", () => {
		handChoke();
		seconds(30);
		expect(collar.PublicBreath()).toMatchObject({ level: 50, target: 0, choke: 4 });

		alice.LSCG = { CollarModule: { showBreathBar: true, breath: { level: 60, target: 0, ratePerSec: 1, choke: 4 }, breathReceivedAt: Date.now() } } as never;
		seconds(10);
		expect(collar.VisibleBreath(alice as never)).toBe(50);
		alice.LSCG.CollarModule.showBreathBar = false;
		expect(collar.VisibleBreath(alice as never)).toBeUndefined();
		expect(collar.VisibleBreath(player() as never)).toBe(collar.breath);
	});

	describe("gas masks", () => {
		const group = (name: string) => makeGroup({ Name: name as never });
		const wearMask = (asset = "GasMask", slot = "ItemHood", extra = {}) => wear(player(), makeItem(makeAsset(group(slot), { Name: asset }), extra));
		const close = (steps = 4) => { for (let i = 0; i < steps; i++) collar.AdjustMask(alice as never, true); };

		beforeEach(() => {
			player().LSCG.MiscModule.maskChokeEnabled = true;
			collar.settings.maskChokeLevel = 0;
		});

		it("knows which items cover the airway, and that breathable crafts don't", () => {
			expect(collar.AirMask(player() as never)).toBeNull();
			wearMask("Snorkel", "ItemHead");
			expect(collar.AirMask(player() as never)?.Asset.Name).toBe("Snorkel");
			player().Appearance = [];
			wearMask("GasMask", "ItemHood", { Craft: { Name: "Mask", Description: "breathable" } });
			expect(collar.AirMask(player() as never)).toBeNull();
		});

		it("needs the opt-in, a mask, permission and free hands", () => {
			close(1);
			wearMask();
			player().LSCG.MiscModule.maskChokeEnabled = false;
			close(1);
			player().LSCG.MiscModule.maskChokeEnabled = true;
			vi.mocked(g.ServerChatRoomGetAllowItem).mockReturnValueOnce(false);
			close(1);
			alice.flags.canInteract = false;
			close(1);
			expect(collar.settings.maskChokeLevel).toBe(0);
			expect(lastAction()).toContain("unable to reach");
		});

		it("closes a step at a time, and empties a breath like any other choke", () => {
			wearMask();
			close();
			expect(collar.totalChokeLevel).toBe(4);
			seconds(59);
			expect(collar.isPassingOut).toBe(true);
			seconds(1);
			expect(collar.settings.maskChokeLevel).toBe(0);
			expect(collar.settings.stats.maskPassoutCount).toBe(1);
			expect(lastAction()).toContain("slumps into unconsciousness");
		});

		it("eases off by itself when nearly closed", () => {
			wearMask();
			close(3);
			seconds(120);
			expect(collar.settings.maskChokeLevel).toBe(2);
		});

		it("opens when the mask comes off, and on the safeword", () => {
			wearMask();
			close(2);
			player().Appearance = [];
			collar.CheckMaskRemoved();
			expect(collar.settings.maskChokeLevel).toBe(0);
			wearMask();
			close(4);
			collar.safeword();
			expect([collar.settings.maskChokeLevel, collar.isPassingOut]).toEqual([0, false]);
		});
	});

	const lastAction = () => sent.actions().at(-1) ?? "";

	it("the screen starts to sway before the rest sets in, and gets stronger", () => {
		expect([80, 70, 40, 10, 0].map(breathWobble)).toEqual([0, 0, 0.5, 1, 1]);
	});

	it("pushes face changes to the room together, and never close behind one another", () => {
		Object.assign(collar, { faceSync: 0, faceSharedAt: 0 }); // left over from an earlier test's timers
		handChoke(1);
		g.ChatRoomCharacterUpdate.mockClear();
		seconds(1);
		expect(g.ChatRoomCharacterUpdate).toHaveBeenCalledTimes(1);
		handChoke(1);
		seconds(1);
		expect(g.ChatRoomCharacterUpdate).toHaveBeenCalledTimes(1);
		seconds(4);
		expect(g.ChatRoomCharacterUpdate).toHaveBeenCalledTimes(2);
	});

	describe("erratic behaviour", () => {
		const struggles = () => sent.local().filter(a => /dart around|head swimming|fighting for air|chest heaving|keep track/.test(a));

		it("needs opting in", () => {
			handChoke();
			seconds(58);
			expect(collar.erratic).toBe(false);
			expect(struggles()).toHaveLength(0);
		});

		it("starts below 40% air, and not again until some time has passed", () => {
			collar.settings.breathErratic = true;
			handChoke();
			seconds(36);
			expect(struggles()).toHaveLength(0);
			seconds(10);
			expect(collar.erratic).toBe(true);
			expect(struggles()).toHaveLength(1);
		});

		it("stops once they pass out", () => {
			collar.settings.breathErratic = true;
			handChoke();
			seconds(60);
			const before = struggles().length;
			seconds(5);
			expect(collar.erratic).toBe(false);
			expect(struggles()).toHaveLength(before);
		});
	});

	it("says nothing once breathing normally again", () => {
		handChoke();
		collar.ReleaseHandChoke(null, false);
		sent.raw().length = 0;
		seconds(120);
		expect(sent.actions()).toEqual([]);
		expect(vi.getTimerCount()).toBeLessThanOrEqual(1);
	});
});

describe("sedative sleep length", () => {
	it("falls in the player's range, whichever way round they set it", () => {
		const injector = new InjectorModule();
		resetWorld({ MemberNumber: 1 });
		injector.init();
		const pick = (min: number, max: number) => {
			Object.assign(injector.settings, { sleepMinMinutes: min, sleepMaxMinutes: max });
			return injector.SedativeSleepMinutes();
		};
		expect([pick(5, 5), pick(45, 10)]).toEqual([5, 45]);
		for (let i = 0; i < 20; i++) expect(pick(10, 12)).toBeGreaterThanOrEqual(10);
		for (let i = 0; i < 20; i++) expect(pick(10, 12)).toBeLessThanOrEqual(12);
	});
});

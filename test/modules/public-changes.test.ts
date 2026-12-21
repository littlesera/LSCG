// What a player tells the room when their public settings change (CoreModule.SendPublicChanges): everything the first time, then only the
// parts that changed, and nothing when none did or nobody is there to hear. A receiver merges part by part, so the room's copy of a player
// stays equal to the player's own public settings, and the joiner a later reply is composed for is sent everything.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ActivityModule } from "Modules/activities";
import { CollarModule } from "Modules/collar";
import { ConsentModule } from "Modules/consent";
import { CoreModule } from "Modules/core";
import { HypnoModule } from "Modules/hypno";
import { addToRoom, boot, resetWorld } from "../harness/world";
import { receive, sent } from "../harness/room";
import { makeCharacter, type FixtureCharacter } from "../harness/fixtures";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Packet = Record<string, any>;

describe("telling the room what changed", () => {
	let core: CoreModule;
	let hypno: HypnoModule;
	let collar: CollarModule;

	beforeAll(() => {
		[core, , , hypno, collar] = boot(new CoreModule(), new ConsentModule(), new ActivityModule(), new HypnoModule(), new CollarModule());
	});

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true }, StateModule: { states: [] } } });
		core.ForgetRoom();
		hypno.init();
		collar.init();
	});

	const syncs = () => sent.hidden().filter(m => m.type === "sync").map(m => m.settings as unknown as Packet);
	const join = (member = 2) => addToRoom(makeCharacter({ MemberNumber: member }));

	it("tells a room it has not heard from us before everything", () => {
		join();
		core.SendPublicChanges();
		expect(Object.keys(syncs()[0])).toEqual(expect.arrayContaining(["HypnoModule", "CollarModule", "Version"]));
	});

	it("says nothing when nothing changed", () => {
		join();
		core.SendPublicChanges();
		core.SendPublicChanges();
		expect(syncs()).toHaveLength(1);
	});

	it("says only the part that changed", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges();
		expect(syncs()).toHaveLength(2);
		expect(Object.keys(syncs()[1])).toEqual(["HypnoModule"]);
		expect(syncs()[1].HypnoModule.overrideWords).toBe("obey");
	});

	it("says every part that changed", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		collar.settings.tightTrigger = "snug";
		core.SendPublicChanges();
		expect(Object.keys(syncs()[1]).sort()).toEqual(["CollarModule", "HypnoModule"]);
	});

	it("is far smaller than sending everything again", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges();
		const [all, change] = syncs().map(s => JSON.stringify(s).length);
		expect(change).toBeLessThan(all / 3);
	});

	it("has nobody to tell when it is alone, and sends only changes once someone has the rest", () => {
		core.SendPublicChanges(); // alone
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges(); // alone
		expect(syncs()).toEqual([]);
		join();
		core.SendPublicChanges(); // nothing new since: whoever came in asked for everything when they did
		expect(syncs()).toEqual([]);
	});

	describe("what the room has", () => {
		it("is everything after a full broadcast", () => {
			join();
			core.SendPublicPacket(true);
			core.SendPublicChanges();
			expect(syncs()).toEqual([]);
		});

		it("is not moved by an answer to one player, who is the only one that got it", () => {
			join();
			core.SendPublicChanges();
			hypno.settings.overrideWords = "obey";
			core.SendPublicPacket(false, "init", 2);
			core.SendPublicChanges();
			expect(syncs()).toHaveLength(2);
			expect(Object.keys(syncs()[1])).toEqual(["HypnoModule"]);
		});

		it("is nothing once we leave the room, so the next one is sent everything", () => {
			join();
			core.SendPublicChanges();
			core.ForgetRoom();
			core.SendPublicChanges();
			expect(Object.keys(syncs()[1]).length).toBe(Object.keys(syncs()[0]).length);
		});
	});

	describe("on the receiving side", () => {
		const message = (settings: Packet) => ({ IsLSCG: true, type: "sync", reply: false, target: null, version: "v0", settings }) as unknown as LSCGMessageModel;
		let from: FixtureCharacter;

		beforeEach(() => {
			from = join(7);
		});

		it("keeps the parts it was not told about", () => {
			receive.hidden(from, message({ HypnoModule: { overrideWords: "one" }, CollarModule: { tightTrigger: "snug" } }));
			receive.hidden(from, message({ HypnoModule: { overrideWords: "two" } }));
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "two" }, CollarModule: { tightTrigger: "snug" } });
		});

		it("does not take their drug levels or breath for new when it was not told them", () => {
			receive.hidden(from, message({ InjectorModule: { enabled: true }, CollarModule: { enabled: true } }));
			const injector = from.LSCG.InjectorModule as { receivedAt: number };
			const collarSettings = from.LSCG.CollarModule as { breathReceivedAt: number };
			injector.receivedAt = 5;
			collarSettings.breathReceivedAt = 6;
			receive.hidden(from, message({ HypnoModule: { overrideWords: "two" } }));
			expect(injector.receivedAt).toBe(5);
			expect(collarSettings.breathReceivedAt).toBe(6);
		});

		it("takes them for new when it was told them", () => {
			receive.hidden(from, message({ InjectorModule: { enabled: true }, CollarModule: { enabled: true } }));
			(from.LSCG.InjectorModule as { receivedAt: number }).receivedAt = 5;
			receive.hidden(from, message({ InjectorModule: { enabled: true } }));
			expect((from.LSCG.InjectorModule as { receivedAt: number }).receivedAt).toBeGreaterThan(5);
		});
	});

	describe("the room's copy of a player", () => {
		it("stays equal to their public settings through any run of changes", () => {
			join(2);
			core.SendPublicPacket(true);
			const changes: (() => void)[] = [
				() => { hypno.settings.overrideWords = "obey"; },
				() => { collar.settings.tightTrigger = "snug"; collar.settings.breathHoldSeconds = 30; },
				() => { hypno.settings.cycleTime = 12; },
				() => { Object.assign(hypno.settings, { overrideWords: "obey", cycleTime: 12 }); }, // no change
				() => { collar.settings.tightTrigger = ""; },
			];
			for (const change of changes) {
				change();
				core.SendPublicChanges();
			}
			const mine = JSON.parse(JSON.stringify(core.publicSettings));
			const messages = sent.hidden().filter(m => m.type === "init" || m.type === "sync");

			// What another player's client makes of what we sent
			resetWorld({ MemberNumber: 2, LSCG: { GlobalModule: { enabled: true } } });
			const us = addToRoom(makeCharacter({ MemberNumber: 1 }));
			for (const msg of messages) receive.hidden(us, msg);
			const theirs = JSON.parse(JSON.stringify(us.LSCG));
			for (const key of ["InjectorModule", "CollarModule"]) {
				delete theirs[key]?.receivedAt;
				delete theirs[key]?.breathReceivedAt;
			}
			expect(theirs).toEqual(mine);
		});
	});
});

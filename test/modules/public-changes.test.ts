// What a player tells the room when their public settings change (CoreModule.SendPublicChanges, in the form of Modules/publicSync.ts):
// everything the first time, then only the parts that changed, and nothing when none did or nobody is there to hear. A receiver merges
// part by part and checks the hash of the whole it ends up with against the sender's, and asks for all of it when they differ, so what the
// room holds of a player is the player's own public settings, or it notices it is not. A client from before this speaks the original
// form (the whole settings object, no hash): that is read, and answered, as it always was.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityModule } from "Modules/activities";
import { CollarModule } from "Modules/collar";
import { ConsentModule } from "Modules/consent";
import { CoreModule } from "Modules/core";
import { HypnoModule } from "Modules/hypno";
import { ASK_AGAIN_MS, PublicSyncSession, hashOf, pack, partsOf, unpack } from "Modules/publicSync";
import { addToRoom, boot, resetWorld } from "../harness/world";
import { receive, sent } from "../harness/room";
import { makeCharacter, type FixtureCharacter } from "../harness/fixtures";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Packet = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any;

describe("telling the room what changed", () => {
	let core: CoreModule;
	let hypno: HypnoModule;
	let collar: CollarModule;

	beforeAll(() => {
		[core, , , hypno, collar] = boot(new CoreModule(), new ConsentModule(), new ActivityModule(), new HypnoModule(), new CollarModule());
	});

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true }, StateModule: { states: [] } } });
		core.session = new PublicSyncSession(); // what a client holds of the others lasts a session, so each test is one
		hypno.init();
		collar.init();
	});

	/** What we sent as a change, unpacked. */
	const changes = () => sent.hidden().filter(m => m.type === "psync").map(m => unpack(m.packed) as Packet);
	const join = (member = 2) => addToRoom(makeCharacter({ MemberNumber: member }));
	const wireTo = (member: number) => sent.raw().map(([, data]) => data).filter(data => data.Content === "LSCGMsg" && data.Target === member);
	const messagesTo = (member: number) => wireTo(member).map(data => data.Dictionary[0].message as LSCGMessageModel);

	it("tells a room it has not heard from us before everything", () => {
		join();
		core.SendPublicChanges();
		expect(Object.keys(changes()[0])).toEqual(expect.arrayContaining(["HypnoModule", "CollarModule", "Version"]));
	});

	it("says nothing when nothing changed", () => {
		join();
		core.SendPublicChanges();
		core.SendPublicChanges();
		expect(changes()).toHaveLength(1);
	});

	it("says only the part that changed", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges();
		expect(changes()).toHaveLength(2);
		expect(Object.keys(changes()[1])).toEqual(["HypnoModule"]);
		expect(changes()[1].HypnoModule.overrideWords).toBe("obey");
	});

	it("says every part that changed", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		collar.settings.tightTrigger = "snug";
		core.SendPublicChanges();
		expect(Object.keys(changes()[1]).sort()).toEqual(["CollarModule", "HypnoModule"]);
	});

	it("is far smaller than sending everything again", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges();
		const [all, change] = sent.hidden().filter(m => m.type === "psync").map(m => JSON.stringify(m).length);
		expect(change).toBeLessThan(all);
	});

	it("carries the hash of everything they add up to", () => {
		join();
		core.SendPublicChanges();
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges();
		const last = sent.hidden().filter(m => m.type === "psync")[1];
		expect(last.hash).toBe(hashOf(partsOf(core.publicSettings)));
	});

	it("has nobody to tell when it is alone, and sends only changes once someone has the rest", () => {
		core.SendPublicChanges(); // alone
		hypno.settings.overrideWords = "obey";
		core.SendPublicChanges(); // alone
		expect(changes()).toEqual([]);
		join();
		core.SendPublicChanges(); // nothing new since: whoever came in asked for everything when they did
		expect(changes()).toEqual([]);
	});

	describe("what the room has", () => {
		it("is everything after we say who we are to it", () => {
			join();
			core.Announce(true);
			core.SendPublicChanges();
			expect(changes()).toEqual([]);
		});

		it("is not moved by what we send to one player, who is the only one that got it", () => {
			join();
			core.SendPublicChanges();
			hypno.settings.overrideWords = "obey";
			core.SendAll(2);
			core.SendPublicChanges();
			expect(changes()).toHaveLength(3); // everything, what we sent them, and the change for everyone else
			expect(Object.keys(changes()[2])).toEqual(["HypnoModule"]);
		});

		it("is nothing once we leave the room, so the next one is sent everything", () => {
			join();
			core.SendPublicChanges();
			core.ForgetRoom();
			core.SendPublicChanges();
			expect(Object.keys(changes()[1]).length).toBe(Object.keys(changes()[0]).length);
		});
	});

	describe("saying who we are, and being asked for more", () => {
		it("a joining player says a hash and no settings", () => {
			join();
			core.Announce(true);
			const [hello] = sent.hidden();
			expect(hello).toMatchObject({ type: "hello", reply: true, proto: 2, hash: hashOf(partsOf(core.publicSettings)) });
			expect(hello.settings).toBeNull();
			expect(hello.packed).toBeUndefined();
		});

		it("is answered with all of it, to the player who wants it", () => {
			const asker = join(9);
			receive.hidden(asker, { IsLSCG: true, type: "want", proto: 2, reply: false, target: null, version: "v0", settings: null } as unknown as LSCGMessageModel);
			const [answer] = messagesTo(9);
			expect(answer).toMatchObject({ type: "psync", hash: hashOf(partsOf(core.publicSettings)) });
			expect(Object.keys(unpack(answer.packed)!)).toEqual(expect.arrayContaining(["Version", "HypnoModule"]));
		});

		it("is not made to answer the same player over and over", () => {
			const asker = join(9);
			const want = { IsLSCG: true, type: "want", proto: 2, reply: false, target: null, version: "v0", settings: null } as unknown as LSCGMessageModel;
			for (let i = 0; i < 5; i++) receive.hidden(asker, want);
			expect(messagesTo(9)).toHaveLength(1);
		});
	});

	describe("when what we send does not fit the new form", () => {
		const tooBig = () => {
			const noise = () => Math.random().toString(36).slice(2);
			vi.spyOn(core, "publicSettings", "get").mockReturnValue({ Version: "v0", Big: Array.from({ length: 4000 }, noise) } as never);
		};
		afterEach(() => vi.restoreAllMocks());

		it("sends all of it to a player of the original form in the original form", () => {
			join(9);
			core.session.legacy.add(9);
			core.SendAll(9);
			const [only] = messagesTo(9);
			expect(only.type).toBe("sync");
			expect(only.settings).toHaveProperty("Version");
			expect(only.packed).toBeUndefined();
		});

		it("sends all of it in the original form when it is too big to pack", () => {
			join(9);
			tooBig();
			core.SendAll(9);
			expect(messagesTo(9).map(m => m.type)).toEqual(["sync"]);
		});

		it("tells the room of a change in the original form when it is too big to pack", () => {
			join(9);
			tooBig();
			core.SendPublicChanges();
			expect(sent.hidden().map(m => m.type)).toEqual(["sync"]);
		});
	});

	describe("messages that are not usable", () => {
		const stranger = () => makeCharacter({ MemberNumber: 77 }); // not in the room, so there is no one to take them from
		const wire = (fields: Packet) => ({ IsLSCG: true, reply: false, target: null, version: "v0", settings: null, ...fields }) as unknown as LSCGMessageModel;

		it.each(["hello", "psync", "want", "sync", "init"])("takes nothing from a %s from a player who is not in the room, and sends nothing", type => {
			join();
			expect(() => receive.hidden(stranger(), wire({ type, proto: 2, hash: "h", packed: pack({ A: "1" }), reply: true, settings: { A: 1 } }))).not.toThrow();
			expect(sent.hidden()).toEqual([]);
		});

		it("takes a hello with a hash that is not a short string for nothing", () => {
			const from = join(7);
			for (const hash of [undefined, 5, "x".repeat(33)]) receive.hidden(from, wire({ type: "hello", proto: 2, hash, reply: true }));
			expect(sent.hidden()).toEqual([]);
		});

		it("takes a settings message with no settings as saying nothing", () => {
			const from = join(7);
			receive.hidden(from, wire({ type: "sync", settings: null, proto: undefined }));
			expect(from.LSCG).toEqual({});
		});

		it("does not let a part named __proto__ change what it holds of a player", () => {
			const from = join(7);
			receive.hidden(from, wire({ type: "sync", proto: 2, settings: JSON.parse('{"__proto__":{"polluted":true},"HypnoModule":{"overrideWords":"x"}}') }));
			expect((from.LSCG as Packet).polluted).toBeUndefined();
			expect(Object.getPrototypeOf(from.LSCG)).toBe(Object.prototype);
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "x" } });
		});

		it("asks a player of the new form for all of it when they use the original form for a change we hold nothing else of", () => {
			const from = join(7);
			receive.hidden(from, wire({ type: "sync", proto: 2, settings: { HypnoModule: { overrideWords: "x" } } }));
			expect(messagesTo(7).map(m => m.type)).toEqual(["want"]);
			expect(core.session.legacy.has(7)).toBe(false);
		});
	});

	describe("on the receiving side", () => {
		const hello = (hash: string, reply = false) => ({ IsLSCG: true, type: "hello", proto: 2, reply, target: null, version: "v0", settings: null, hash }) as unknown as LSCGMessageModel;
		/** What a player of these settings sends, as they would: all of it, or only some parts, with the hash of the whole. */
		const psync = (parts: Record<string, string>, whole: Record<string, string>, keys = Object.keys(parts)) =>
			({ IsLSCG: true, type: "psync", proto: 2, reply: false, target: null, version: "v0", settings: null, packed: pack(parts, keys), hash: hashOf(whole) }) as unknown as LSCGMessageModel;
		const everything = { Version: '"v0"', HypnoModule: '{"overrideWords":"one"}', CollarModule: '{"tightTrigger":"snug"}', InjectorModule: '{"enabled":true}' };
		const wants = () => messagesTo(7).filter(m => m.type === "want");
		let from: FixtureCharacter;

		beforeEach(() => {
			from = join(7);
		});

		it("takes everything it is sent, and does not ask for more when it adds up", () => {
			receive.hidden(from, psync(everything, everything));
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "one" }, CollarModule: { tightTrigger: "snug" } });
			expect(wants()).toEqual([]);
		});

		it("keeps the parts it was not told about, and does not ask when what it holds adds up", () => {
			receive.hidden(from, psync(everything, everything));
			const now = { ...everything, HypnoModule: '{"overrideWords":"two"}' };
			receive.hidden(from, psync({ HypnoModule: now.HypnoModule }, now));
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "two" }, CollarModule: { tightTrigger: "snug" } });
			expect(wants()).toEqual([]);
		});

		it("asks for all of it when what it holds does not add up to what they hold", () => {
			receive.hidden(from, psync(everything, everything));
			const now = { ...everything, HypnoModule: '{"overrideWords":"two"}', CollarModule: '{"tightTrigger":"missed"}' };
			receive.hidden(from, psync({ HypnoModule: now.HypnoModule }, now)); // told of one change, and not of the other
			expect(wants()).toHaveLength(1);
			expect(wireTo(7)[0].Target).toBe(7);
		});

		it("asks for all of it when it is told of a change and holds nothing else of them", () => {
			const now = { ...everything, HypnoModule: '{"overrideWords":"two"}' };
			receive.hidden(from, psync({ HypnoModule: now.HypnoModule }, now));
			expect(wants()).toHaveLength(1);
		});

		it("asks once for as long as it is not answered, and again later", () => {
			const now = { ...everything, HypnoModule: '{"overrideWords":"two"}' };
			const change = psync({ HypnoModule: now.HypnoModule }, now);
			receive.hidden(from, change);
			receive.hidden(from, change);
			expect(wants()).toHaveLength(1);
			const real = Date.now;
			try {
				Date.now = () => real() + ASK_AGAIN_MS + 1;
				receive.hidden(from, change);
			} finally { Date.now = real; }
			expect(wants()).toHaveLength(2);
		});

		it("is left with all of it by their answer", () => {
			const now = { ...everything, HypnoModule: '{"overrideWords":"two"}' };
			receive.hidden(from, psync({ HypnoModule: now.HypnoModule }, now));
			receive.hidden(from, psync(now, now));
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "two" }, CollarModule: { tightTrigger: "snug" } });
			receive.hidden(from, psync({ HypnoModule: '{"overrideWords":"three"}' }, { ...now, HypnoModule: '{"overrideWords":"three"}' }));
			expect(wants()).toHaveLength(1);
		});

		it("takes nothing odd as settings", () => {
			receive.hidden(from, { IsLSCG: true, type: "psync", proto: 2, reply: false, target: null, version: "v0", settings: null, packed: "not a packet", hash: "x" } as unknown as LSCGMessageModel);
			receive.hidden(from, { IsLSCG: true, type: "psync", proto: 2, reply: false, target: null, version: "v0", settings: null, packed: pack({ a: "1" }), hash: 5 } as unknown as LSCGMessageModel);
			expect(from.LSCG).toBeUndefined();
		});

		it("does not take their drug levels or breath for new when it was not told them", () => {
			receive.hidden(from, psync(everything, everything));
			(from.LSCG.InjectorModule as { receivedAt: number }).receivedAt = 5;
			const now = { ...everything, HypnoModule: '{"overrideWords":"two"}' };
			receive.hidden(from, psync({ HypnoModule: now.HypnoModule }, now));
			expect((from.LSCG.InjectorModule as { receivedAt: number }).receivedAt).toBe(5);
		});

		it("takes them for new when it was told them", () => {
			receive.hidden(from, psync(everything, everything));
			(from.LSCG.InjectorModule as { receivedAt: number }).receivedAt = 5;
			receive.hidden(from, psync({ InjectorModule: '{"enabled":true}' }, everything));
			expect((from.LSCG.InjectorModule as { receivedAt: number }).receivedAt).toBeGreaterThan(5);
		});

		describe("a player who says who they are", () => {
			it("asks for their settings when it holds none of them, and answers a join with who it is", () => {
				receive.hidden(from, hello(hashOf(everything), true));
				expect(wants()).toHaveLength(1);
				expect(messagesTo(7).find(m => m.type === "hello")).toMatchObject({ reply: false, hash: hashOf(partsOf(core.publicSettings)) });
			});

			it("needs nothing more when it holds exactly the copy they say, even in a character it has not seen the settings of", () => {
				receive.hidden(from, psync(everything, everything));
				const again = addToRoom(makeCharacter({ MemberNumber: 7 })); // the room was rebuilt: a character with none of it
				g.ChatRoomCharacter.splice(g.ChatRoomCharacter.indexOf(from), 1);
				receive.hidden(again, hello(hashOf(everything), true));
				expect(wants()).toEqual([]);
				expect(again.LSCG).toMatchObject({ HypnoModule: { overrideWords: "one" }, CollarModule: { tightTrigger: "snug" } });
			});

			it("leaves what a character already holds of them alone when it holds exactly the copy they say", () => {
				receive.hidden(from, psync(everything, everything));
				(from.LSCG.HypnoModule as Packet).kept = true; // something set in this client's own view of them
				receive.hidden(from, hello(hashOf(everything)));
				expect(from.LSCG.HypnoModule).toMatchObject({ overrideWords: "one", kept: true });
				expect(wants()).toEqual([]);
			});

			it("asks for them anew when they come back as something else", () => {
				receive.hidden(from, psync(everything, everything));
				receive.hidden(from, hello(hashOf({ ...everything, HypnoModule: '{"overrideWords":"changed while away"}' })));
				expect(wants()).toHaveLength(1);
			});

			it("keeps the time their drug levels came, not when they came back", () => {
				receive.hidden(from, psync(everything, everything));
				const at = (from.LSCG.InjectorModule as { receivedAt: number }).receivedAt;
				const again = addToRoom(makeCharacter({ MemberNumber: 7 }));
				g.ChatRoomCharacter.splice(g.ChatRoomCharacter.indexOf(from), 1);
				receive.hidden(again, hello(hashOf(everything)));
				expect((again.LSCG.InjectorModule as { receivedAt: number }).receivedAt).toBe(at);
			});
		});
	});

	describe("a client from before this, speaking the original form", () => {
		const message = (settings: Packet, type = "sync", reply = false) => ({ IsLSCG: true, type, reply, target: null, version: "v0", settings }) as unknown as LSCGMessageModel;
		const partial = { HypnoModule: { overrideWords: "two" } };
		const whole = { Version: "v0", HypnoModule: { overrideWords: "one" }, CollarModule: { tightTrigger: "snug" } };
		/** Questions: what we send them that asks for theirs. */
		const asks = () => wireTo(7).filter(data => data.Dictionary[0].message.reply === true);
		let from: FixtureCharacter;

		beforeEach(() => {
			from = join(7);
		});

		it("is read as it always was: the settings merged part by part", () => {
			receive.hidden(from, message({ HypnoModule: { overrideWords: "one" }, CollarModule: { tightTrigger: "snug" } }));
			receive.hidden(from, message({ HypnoModule: { overrideWords: "two" } }));
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "two" }, CollarModule: { tightTrigger: "snug" } });
		});

		it("is sent ours in the original form, once it speaks, as it can read nothing else", () => {
			receive.hidden(from, message(whole, "init"));
			const [ours] = messagesTo(7);
			expect(ours.type).toBe("sync");
			expect(ours.settings).toHaveProperty("Version");
			expect(ours.packed).toBeUndefined();
		});

		it("is answered in the original form when it joins, and with all of it", () => {
			receive.hidden(from, message(whole, "init", true));
			expect(messagesTo(7).map(m => [m.type, m.reply])).toEqual([["init", false]]);
			expect(messagesTo(7)[0].settings).toHaveProperty("Version");
		});

		it("is told of our changes in the original form for as long as it is there, and the others can read that too", () => {
			receive.hidden(from, message(whole, "init", true));
			core.Announce(true);
			sent.raw().length = 0;
			hypno.settings.overrideWords = "obey";
			core.SendPublicChanges();
			const [change] = sent.hidden();
			expect(change.type).toBe("sync");
			expect(Object.keys(change.settings ?? {})).toEqual(["HypnoModule"]);
		});

		it("asks them, and them alone, for all of it when told of a change and holding nothing else of them", () => {
			receive.hidden(from, message(partial));
			expect(asks()).toHaveLength(1);
			expect(messagesTo(7)[0].settings).toHaveProperty("Version");
		});

		it("asks once, however many changes follow", () => {
			receive.hidden(from, message(partial));
			receive.hidden(from, message({ CollarModule: { tightTrigger: "snug" } }));
			expect(asks()).toHaveLength(1);
		});

		it("is left with all of it by their answer, and does not ask again", () => {
			receive.hidden(from, message(partial));
			receive.hidden(from, message(whole));
			receive.hidden(from, message({ HypnoModule: { overrideWords: "three" } }));
			expect(asks()).toHaveLength(1);
			expect(from.LSCG).toMatchObject({ HypnoModule: { overrideWords: "three" }, CollarModule: { tightTrigger: "snug" } });
		});

		it("does not ask someone it holds all of", () => {
			receive.hidden(from, message(whole, "init"));
			receive.hidden(from, message(partial));
			expect(asks()).toEqual([]);
		});

		it("asks again in the next room", () => {
			receive.hidden(from, message(partial));
			core.ForgetRoom();
			receive.hidden(from, message(partial));
			expect(asks()).toHaveLength(2);
		});

		it("asks after someone we had blocked is unblocked, as what they changed meanwhile never reached us", () => {
			receive.hidden(from, message(whole, "init"));
			g.Player.GhostList = [7];
			receive.hidden(from, message({ HypnoModule: { overrideWords: "while blocked" } }));
			expect(from.LSCG.HypnoModule).toMatchObject({ overrideWords: "one" });
			g.Player.GhostList = [];
			receive.hidden(from, message({ CollarModule: { tightTrigger: "after" } }));
			expect(asks()).toHaveLength(1);
		});
	});

	describe("the room's copy of a player", () => {
		it("stays equal to their public settings through any run of changes", () => {
			join(2);
			core.Announce(true);
			core.SendAll(2);
			const run: (() => void)[] = [
				() => { hypno.settings.overrideWords = "obey"; },
				() => { collar.settings.tightTrigger = "snug"; collar.settings.breathHoldSeconds = 30; },
				() => { hypno.settings.cycleTime = 12; },
				() => { Object.assign(hypno.settings, { overrideWords: "obey", cycleTime: 12 }); }, // no change
				() => { collar.settings.tightTrigger = ""; },
			];
			for (const change of run) {
				change();
				core.SendPublicChanges();
			}
			const mine = JSON.parse(JSON.stringify(core.publicSettings));
			const messages = sent.hidden().filter(m => m.type === "hello" || m.type === "psync");

			// What another player's client makes of what we sent
			resetWorld({ MemberNumber: 2, LSCG: { GlobalModule: { enabled: true } } });
			const us = addToRoom(makeCharacter({ MemberNumber: 1 }));
			for (const msg of messages) receive.hidden(us, msg);
			const theirs = JSON.parse(JSON.stringify(us.LSCG)) as Packet;
			for (const key of ["InjectorModule", "CollarModule"]) {
				delete theirs[key]?.receivedAt;
				delete theirs[key]?.breathReceivedAt;
			}
			expect(theirs).toEqual(mine);
			expect(messagesOf(2).filter(m => m.type === "want")).toEqual([]);
		});

		const messagesOf = (member: number) => sent.raw().map(([, data]) => data).filter(data => data.Content === "LSCGMsg" && data.Target === member).map(data => data.Dictionary[0].message as LSCGMessageModel);
	});
});

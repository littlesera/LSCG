// A player's settings that do not all arrive. A request for the rest of them can be lost, or answered with nothing, or held back by the wait
// between asks, and until the player changed something nothing would ask again: what we held of them stayed partial. So the ones we are still
// owed are asked again, further apart each time, for a limited time, and left alone after that.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreModule } from "Modules/core";
import { HEAL_EVERY_MS, PublicSyncSession, RETRY_AFTER_MS, hashOf, pack } from "Modules/publicSync";
import { addToRoom, boot, resetWorld } from "../harness/world";
import { receive, sent } from "../harness/room";
import { makeCharacter, type FixtureCharacter } from "../harness/fixtures";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any;
const SECOND = 1000;
/** The longest a player waits to be asked again, with the check that finds them due. */
const JITTER_MS = 2 * SECOND;

describe("asking again for settings that did not come", () => {
	let core: CoreModule;

	beforeAll(() => {
		[core] = boot(new CoreModule());
	});

	beforeEach(() => {
		vi.useFakeTimers();
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true }, StateModule: { states: [] } } });
		core.session = new PublicSyncSession();
		core.ForgetRoom();
		core.session = new PublicSyncSession();
	});

	afterEach(() => {
		core.ForgetRoom();
		vi.useRealTimers();
	});

	const messagesTo = (member: number) => sent.raw().map(([, data]) => data)
		.filter(data => data.Content === "LSCGMsg" && data.Target === member)
		.map(data => data.Dictionary[0].message as LSCGMessageModel);
	const wants = (member = 7) => messagesTo(member).filter(m => m.type === "want");
	const pass = (ms: number) => vi.advanceTimersByTime(ms);

	const everything = { Version: '"v0"', HypnoModule: '{"overrideWords":"one"}', CollarModule: '{"tightTrigger":"snug"}' };
	const psync = (parts: Record<string, string>, whole: Record<string, string>) =>
		({ IsLSCG: true, type: "psync", proto: 2, reply: false, target: null, version: "v0", settings: null, packed: pack(parts, Object.keys(parts)), hash: hashOf(whole) }) as unknown as LSCGMessageModel;
	/** A player's first change reaches us, and nothing else of them does. */
	const partial = (member = 7) => {
		const from = addToRoom(makeCharacter({ MemberNumber: member }));
		receive.hidden(from, psync({ HypnoModule: '{"overrideWords":"two"}' }, { ...everything, HypnoModule: '{"overrideWords":"two"}' }));
		return from;
	};
	const answer = (from: FixtureCharacter) => receive.hidden(from, psync(everything, everything));

	it("asks once at first, and again when no answer has come", () => {
		partial();
		expect(wants()).toHaveLength(1);
		pass(RETRY_AFTER_MS[0] + JITTER_MS + HEAL_EVERY_MS);
		expect(wants()).toHaveLength(2);
	});

	it("asks later for what the wait between asks held back", () => {
		const from = addToRoom(makeCharacter({ MemberNumber: 7 }));
		core.session.askedAt.set(7, Date.now()); // we had only just asked them for it
		receive.hidden(from, psync({ HypnoModule: '{"overrideWords":"two"}' }, { ...everything, HypnoModule: '{"overrideWords":"two"}' }));
		expect(wants()).toHaveLength(0);
		pass(RETRY_AFTER_MS[0] + JITTER_MS + HEAL_EVERY_MS);
		expect(wants()).toHaveLength(1);
	});

	it("stops asking when all of them come", () => {
		const from = partial();
		pass(RETRY_AFTER_MS[0] / 2);
		answer(from);
		pass(RETRY_AFTER_MS.reduce((a, b) => a + b, 0) + 60 * SECOND);
		expect(wants()).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("asks further apart each time, and no more than five times in all", () => {
		partial();
		const at: number[] = [];
		let seen = 1;
		const start = Date.now();
		for (let t = 0; t < 30 * 60 * SECOND; t += SECOND) {
			pass(SECOND);
			if (wants().length > seen) { at.push(Date.now() - start); seen = wants().length; }
		}
		expect(wants()).toHaveLength(5);
		const gaps = at.map((t, i) => t - (at[i - 1] ?? 0));
		expect(gaps[1]).toBeGreaterThan(gaps[0]);
		expect(gaps[2]).toBeGreaterThan(gaps[1]);
		expect(gaps[3]).toBeGreaterThan(gaps[2]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("does not start over when the same disagreement is told again, after it has given up", () => {
		const from = partial();
		pass(15 * 60 * SECOND); // it gave up some twelve minutes in
		expect(wants()).toHaveLength(5);
		receive.hidden(from, psync({ HypnoModule: '{"overrideWords":"three"}' }, { ...everything, HypnoModule: '{"overrideWords":"three"}' }));
		expect(wants()).toHaveLength(6); // it is asked once, as it always was
		pass(30 * 60 * SECOND);
		expect(wants()).toHaveLength(6); // and not asked again and again
	});

	it("stops asking a player who has left the room", () => {
		partial();
		g.ChatRoomCharacter.splice(g.ChatRoomCharacter.findIndex((C: FixtureCharacter) => C.MemberNumber === 7), 1);
		pass(30 * 60 * SECOND);
		expect(wants()).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("forgets who it was waiting on when it leaves the room", () => {
		partial();
		core.ForgetRoom();
		expect(core.session.owed.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("asks each of several players for their own, and no one for another's", () => {
		partial(7);
		partial(8);
		pass(RETRY_AFTER_MS[0] + JITTER_MS + HEAL_EVERY_MS);
		expect(wants(7)).toHaveLength(2);
		expect(wants(8)).toHaveLength(2);
		expect(wants(9)).toHaveLength(0);
	});

	it("runs nothing at all while nobody is owed", () => {
		const from = addToRoom(makeCharacter({ MemberNumber: 7 }));
		receive.hidden(from, psync(everything, everything));
		expect(core.session.owed.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("asks a player of the original form again in that form, with ours", () => {
		const from = addToRoom(makeCharacter({ MemberNumber: 7 }));
		// Their change in the original form, and nothing else of them: ours goes to them with the question
		receive.hidden(from, { IsLSCG: true, type: "sync", reply: false, target: null, version: "v0", settings: { HypnoModule: { overrideWords: "x" } } } as unknown as LSCGMessageModel);
		const questions = () => messagesTo(7).filter(m => m.type === "sync" && m.reply);
		expect(questions()).toHaveLength(1);
		pass(RETRY_AFTER_MS[0] + JITTER_MS + HEAL_EVERY_MS);
		expect(questions()).toHaveLength(2);
		expect(wants()).toHaveLength(0);
		// Their whole settings, in the original form, are what it was waiting for
		receive.hidden(from, { IsLSCG: true, type: "sync", reply: false, target: null, version: "v0", settings: { Version: "v0", HypnoModule: { overrideWords: "x" } } } as unknown as LSCGMessageModel);
		pass(30 * 60 * SECOND);
		expect(questions()).toHaveLength(2);
	});
});

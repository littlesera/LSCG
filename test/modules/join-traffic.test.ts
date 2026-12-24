// What a public room costs in LSCG traffic while players join and leave: a room of simulated clients, each its own world and its own
// session (the capture-and-replay pattern of harness/wire.ts), with a relay that routes a hidden message the way the server does:
// to its Target if it has one, otherwise to everyone else in the room. Characters stay in a client's view of the room until they leave it.
//
// These are budgets, not snapshots. What a room of N LSCG players is allowed to cost per join is written down here, so a later change
// that makes every player send the whole room their settings again fails a test instead of a server. Set TRAFFIC_REPORT=1 and run
// vitest with --silent=false to see the figures behind the budgets.
import { beforeAll, describe, expect, it } from "vitest";
import { ActivityModule } from "Modules/activities";
import { CollarModule } from "Modules/collar";
import { ConsentModule } from "Modules/consent";
import { CoreModule } from "Modules/core";
import { HypnoModule } from "Modules/hypno";
import { PublicSyncSession } from "Modules/publicSync";
import { boot, resetWorld, addToRoom } from "../harness/world";
import { receive, sent } from "../harness/room";
import { makeCharacter, type FixtureCharacter } from "../harness/fixtures";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wire = Record<string, any>;

interface Delivery {
	from: number;
	to: number;
	bytes: number;
	msg: LSCGMessageModel;
	/** Addressed to one player by the sender, whether or not the relay honoured it. */
	targeted: boolean;
}

interface Pending { from: number; to: number; wire: Wire }

class Room {
	members = new Set<number>();
	deliveries: Delivery[] = [];
	/** What each client holds: its session, the characters it sees, and what it has set for itself. */
	sessions = new Map<number, PublicSyncSession>();
	views = new Map<number, Map<number, FixtureCharacter>>();
	words = new Map<number, string>();
	/** Clients that say who they are by sending their whole settings, as they did before hello: the cost this one is compared with. */
	constructor(
		readonly wholeSettings = false,
		/** Clients that answer a joiner's announcement to the whole room, as every client did before replies were addressed. */
		readonly broadcastReplies = false,
	) {}

	to(id: number) { return this.deliveries.filter(d => d.to === id); }
	of(type: string) { return this.deliveries.filter(d => d.msg.type === type); }
	get totalBytes() { return this.deliveries.reduce((n, d) => n + d.bytes, 0); }
	bytesTo(id: number) { return this.to(id).reduce((n, d) => n + d.bytes, 0); }
}

let core: CoreModule;
let hypno: HypnoModule;
let collar: CollarModule;

/** Runs `act` as this player's client and returns the LSCG messages it sent, after a trip through JSON as on the wire. */
function runAs(room: Room, id: number, act: (view: Map<number, FixtureCharacter>) => void): Wire[] {
	resetWorld({ MemberNumber: id, LSCG: { GlobalModule: { enabled: true }, StateModule: { states: [] } } });
	if (!room.sessions.has(id)) room.sessions.set(id, new PublicSyncSession());
	core.session = room.sessions.get(id)!;
	hypno.init();
	collar.init();
	hypno.settings.overrideWords = room.words.get(id) ?? "";
	const view = room.views.get(id) ?? new Map<number, FixtureCharacter>();
	room.views.set(id, view);
	for (const member of room.members) {
		if (member === id) continue;
		if (!view.has(member)) view.set(member, makeCharacter({ MemberNumber: member }));
		addToRoom(view.get(member)!);
	}
	// A client that sends its whole settings where it would say who it is
	core.Announce = room.wholeSettings ? ((reply: boolean, to?: number) => core.SendPublicPacket(reply, "init", to)) : CoreModule.prototype.Announce.bind(core);
	act(view);
	return sent.raw()
		.filter(([type, data]) => type === "ChatRoomChat" && data?.Type === "Hidden" && data?.Content === "LSCGMsg")
		.map(([, data]) => JSON.parse(JSON.stringify(data)) as Wire);
}

function route(room: Room, from: number, wires: Wire[], queue: Pending[]) {
	for (const wire of wires) {
		const target = typeof wire.Target === "number" ? wire.Target as number : undefined;
		const recipients = target !== undefined
			? [target].filter(id => room.members.has(id))
			: [...room.members].filter(id => id !== from);
		for (const to of recipients) queue.push({ from, to, wire });
	}
}

/** Delivers everything pending, and everything the recipients send back in turn. */
function drain(room: Room, queue: Pending[]) {
	while (queue.length > 0) {
		const { from, to, wire } = queue.shift() as Pending;
		const msg = wire.Dictionary[0].message as LSCGMessageModel;
		room.deliveries.push({ from, to, bytes: JSON.stringify(wire).length, msg, targeted: typeof wire.Target === "number" });
		// The original client: told who someone is with a reply asked for, it answered with its own whole settings, to everyone
		const replies = room.broadcastReplies
			? runAs(room, to, () => { if (msg.reply) core.SendPublicPacket(false, "init"); })
			: runAs(room, to, view => receive.hidden(view.get(from)!, msg));
		route(room, to, replies, queue);
	}
}

/** A player enters: their client syncs the room, and whatever LSCG sends in answer plays out. */
function join(room: Room, id: number) {
	room.members.add(id);
	for (const view of room.views.values()) view.delete(id); // everyone else sees someone new
	room.views.delete(id);
	room.sessions.get(id)?.forgetRoom(); // a new room for them, with what they hold of others kept
	const queue: Pending[] = [];
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	route(room, id, runAs(room, id, () => (globalThis as any).ChatRoomSync({ Name: "Public room" })), queue);
	drain(room, queue);
}

function leave(room: Room, id: number) {
	room.members.delete(id);
}

/** A room with `count` LSCG players already in it, numbered from 1, without counting what their arrival cost. */
function roomOf(count: number, wholeSettings = false, broadcastReplies = false): Room {
	const room = new Room(wholeSettings, broadcastReplies);
	for (let id = 1; id <= count; id++) join(room, id);
	room.deliveries = [];
	return room;
}

const JOINER = 1000;
const OBSERVER = 1;
const types = (deliveries: Delivery[]) => deliveries.map(d => d.msg.type);

describe("LSCG traffic in a public room", () => {
	beforeAll(() => {
		[core, , , hypno, collar] = boot(new CoreModule(), new ConsentModule(), new ActivityModule(), new HypnoModule(), new CollarModule());
	});

	describe("a player joins a room of LSCG players who have never met them", () => {
		it.each([3, 10, 19])("an observer in a room of %i is told who they are, asks for their settings, is sent them once, and is asked for theirs", count => {
			const room = roomOf(count);
			join(room, JOINER);
			expect(types(room.to(OBSERVER).filter(d => d.from === JOINER)).sort()).toEqual(["hello", "psync", "want"]);
		});

		it.each([3, 10, 19])("an observer is sent no more than that, and no one else's settings, in a room of %i", count => {
			const room = roomOf(count);
			join(room, JOINER);
			expect(room.to(OBSERVER).filter(d => d.from !== JOINER && d.from !== OBSERVER)).toEqual([]);
		});

		it.each([3, 10, 19])("the settings only ever go to the player who asked, in a room of %i", count => {
			const room = roomOf(count);
			join(room, JOINER);
			const whole = room.of("psync");
			expect(whole).toHaveLength(2 * count); // each way, for each pair
			expect(whole.every(d => d.targeted)).toBe(true);
		});

		it("the joiner ends up holding everyone who was there", () => {
			const room = roomOf(10);
			join(room, JOINER);
			const held = room.sessions.get(JOINER)!;
			for (let id = 1; id <= 10; id++) expect(held.copyOf(id)).toBeDefined();
		});

		it("costs an observer less than being sent the settings whole in the join, as it did", () => {
			const count = 10;
			const before = roomOf(count, true);
			join(before, JOINER);
			const after = roomOf(count);
			join(after, JOINER);
			expect(after.bytesTo(OBSERVER)).toBeLessThan(before.bytesTo(OBSERVER) * 0.85);
		});

		it("costs the room less than it did, though it sends more and smaller packets", () => {
			const count = 10;
			const before = roomOf(count, true);
			join(before, JOINER);
			const after = roomOf(count);
			join(after, JOINER);
			expect(after.totalBytes).toBeLessThan(before.totalBytes * 0.85);
		});
	});

	describe("players come and go in a busy room", () => {
		const cycle = (count: number, cycles: number) => {
			const room = roomOf(count);
			join(room, JOINER); // the first time, cold
			room.deliveries = [];
			for (let i = 0; i < cycles; i++) {
				leave(room, JOINER);
				join(room, JOINER);
			}
			return room;
		};

		it.each([5, 19])("a player coming back, in a room of %i, costs an observer one small packet and no settings", count => {
			const room = cycle(count, 1);
			expect(types(room.to(OBSERVER))).toEqual(["hello"]);
			expect(room.bytesTo(OBSERVER)).toBeLessThanOrEqual(400);
		});

		it.each([5, 19])("no one's settings travel when a player comes back to a room of %i", count => {
			const room = cycle(count, 3);
			expect(room.of("psync")).toEqual([]);
			expect(room.of("want")).toEqual([]);
		});

		it("an observer's traffic is one small packet per join, however many players are there", () => {
			const cycles = 20;
			for (const count of [5, 19]) {
				const room = cycle(count, cycles);
				expect(room.to(OBSERVER)).toHaveLength(cycles);
			}
		});

		it("a player who changed while away is sent again, and only to the players who need it", () => {
			const room = roomOf(10);
			join(room, JOINER);
			leave(room, JOINER);
			room.words.set(JOINER, "changed while away");
			room.deliveries = [];
			join(room, JOINER);
			// They hold the observer's settings already, so they ask for nothing
			expect(types(room.to(OBSERVER).filter(d => d.from === JOINER)).sort()).toEqual(["hello", "psync"]);
		});

		it("the whole room's traffic grows linearly with the number of joins", () => {
			const room = roomOf(15);
			join(room, JOINER);
			leave(room, JOINER);
			room.deliveries = [];
			join(room, JOINER);
			leave(room, JOINER);
			const one = room.totalBytes;
			for (let i = 0; i < 9; i++) {
				join(room, JOINER);
				leave(room, JOINER);
			}
			expect(room.totalBytes).toBe(10 * one);
		});

		it("leaving costs nothing", () => {
			const room = roomOf(10);
			leave(room, 5);
			expect(room.deliveries).toHaveLength(0);
		});
	});

	describe("the size of what is sent", () => {
		it("an observer's bytes for a returning player do not depend on how many players are in the room", () => {
			const perJoin = (count: number) => {
				const room = roomOf(count);
				join(room, JOINER);
				leave(room, JOINER);
				room.deliveries = [];
				join(room, JOINER);
				return room.bytesTo(OBSERVER);
			};
			expect(perJoin(19)).toBe(perJoin(5));
		});

		it("a new player costs an observer under 3 KB all told: the hello, their settings, and the question about ours", () => {
			const room = roomOf(10);
			join(room, JOINER);
			expect(room.bytesTo(OBSERVER)).toBeLessThanOrEqual(3000);
		});
	});

	describe("against the original protocol, where everyone in the room answered a joiner to everyone", () => {
		const joined = (count: number, broadcast: boolean) => {
			const room = roomOf(count, true, broadcast);
			join(room, JOINER);
			return room;
		};

		it.each([3, 10, 19])("costs an observer a whole packet from each player there, in a room of %i", count => {
			const room = joined(count, true);
			expect(room.to(OBSERVER)).toHaveLength(count); // the joiner's, and a reply from each of the others
			expect(room.of("init").every(d => !d.targeted)).toBe(true);
		});

		it("costs the room the square of the players there, where it now costs a multiple of them", () => {
			const packets = (count: number, broadcast: boolean) => joined(count, broadcast).deliveries.length;
			// count * (count + 1) deliveries: the joiner's announcement and each reply, all to every other player
			expect(packets(10, true)).toBe(10 * 11);
			expect(packets(19, true)).toBe(19 * 20);
			expect(packets(19, false) / 19).toBe(packets(10, false) / 10);
		});

		it.each([3, 10, 19])("is far more than a new player now costs an observer, in a room of %i", count => {
			const original = joined(count, true).bytesTo(OBSERVER);
			const now = roomOf(count);
			join(now, JOINER);
			expect(now.bytesTo(OBSERVER)).toBeLessThan(original);
		});
	});

	// Written out when TRAFFIC_REPORT is set: the figures behind the budgets above, for judging a change by.
	it.skipIf(!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.TRAFFIC_REPORT)("report", () => {
		const rows = [3, 5, 10, 15, 19].map(count => {
			const original = roomOf(count, true, true);
			join(original, JOINER);
			const whole = roomOf(count, true);
			join(whole, JOINER);
			const cold = roomOf(count);
			join(cold, JOINER);
			leave(cold, JOINER);
			cold.deliveries = [];
			join(cold, JOINER);
			const first = roomOf(count);
			join(first, JOINER);
			return {
				"players there": count,
				"observer bytes (original protocol)": original.bytesTo(OBSERVER),
				"observer bytes (whole settings)": whole.bytesTo(OBSERVER),
				"observer bytes (new player)": first.bytesTo(OBSERVER),
				"observer bytes (returning player)": cold.bytesTo(OBSERVER),
				"room bytes (original protocol)": original.totalBytes,
				"room bytes (whole settings)": whole.totalBytes,
				"room bytes (new player)": first.totalBytes,
				"room bytes (returning player)": cold.totalBytes,
				"room packets (original protocol)": original.deliveries.length,
				"room packets (new player)": first.deliveries.length,
				"room packets (returning player)": cold.deliveries.length,
			};
		});
		console.table(rows);
	});
});

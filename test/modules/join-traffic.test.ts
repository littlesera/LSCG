// What a public room costs in LSCG traffic while players join and leave: a room of simulated clients, each its own world
// (the capture-and-replay pattern of harness/wire.ts), with a relay that routes a hidden message the way the server does:
// to its Target if it has one, otherwise to everyone else in the room.
//
// These are budgets, not snapshots. The numbers a room of N LSCG players is allowed to cost per join are written down here,
// so a later change that makes every player answer the whole room again fails a test instead of a server.
import { beforeAll, describe, expect, it } from "vitest";
import { CoreModule } from "Modules/core";
import { boot, resetWorld, addToRoom } from "../harness/world";
import { receive, sent } from "../harness/room";
import { makeCharacter } from "../harness/fixtures";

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
	/** Routes every message to the whole room, as the server did before replies carried a Target. */
	constructor(readonly ignoreTargets = false) {}

	to(id: number) { return this.deliveries.filter(d => d.to === id); }
	get totalBytes() { return this.deliveries.reduce((n, d) => n + d.bytes, 0); }
	bytesTo(id: number) { return this.to(id).reduce((n, d) => n + d.bytes, 0); }
}

/** Runs `act` as this player's client and returns the LSCG messages it sent, after a trip through JSON as on the wire. */
function runAs(id: number, act: () => void): Wire[] {
	resetWorld({ MemberNumber: id, LSCG: { GlobalModule: { enabled: true } } });
	act();
	return sent.raw()
		.filter(([type, data]) => type === "ChatRoomChat" && data?.Type === "Hidden" && data?.Content === "LSCGMsg")
		.map(([, data]) => JSON.parse(JSON.stringify(data)) as Wire);
}

function route(room: Room, from: number, wires: Wire[], queue: Pending[]) {
	for (const wire of wires) {
		const target = typeof wire.Target === "number" ? wire.Target as number : undefined;
		const recipients = target !== undefined && !room.ignoreTargets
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
		const replies = runAs(to, () => {
			const sender = addToRoom(makeCharacter({ MemberNumber: from }));
			receive.hidden(sender, msg);
		});
		route(room, to, replies, queue);
	}
}

/** A player enters: their client syncs the room, and whatever LSCG sends in answer plays out. */
function join(room: Room, id: number) {
	room.members.add(id);
	const queue: Pending[] = [];
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	route(room, id, runAs(id, () => (globalThis as any).ChatRoomSync({ Name: "Public room" })), queue);
	drain(room, queue);
}

function leave(room: Room, id: number) {
	room.members.delete(id);
}

/** A room with `count` LSCG players already in it, numbered from 1, without counting what their arrival cost. */
function roomOf(count: number, ignoreTargets = false): Room {
	const room = new Room(ignoreTargets);
	for (let id = 1; id <= count; id++) join(room, id);
	room.deliveries = [];
	return room;
}

const JOINER = 1000;
const OBSERVER = 1;

describe("LSCG traffic in a public room", () => {
	beforeAll(() => {
		boot(new CoreModule());
	});

	describe("one player joins a room of LSCG players", () => {
		it.each([3, 10, 19])("an observer in a room of %i receives one LSCG packet, not one per player", count => {
			const room = roomOf(count);
			join(room, JOINER);
			expect(room.to(OBSERVER)).toHaveLength(1);
			expect(room.to(OBSERVER)[0].msg).toMatchObject({ type: "init", reply: true });
		});

		it.each([3, 10, 19])("every answer in a room of %i goes only to the joiner, and asks for nothing back", count => {
			const room = roomOf(count);
			join(room, JOINER);
			const answers = room.deliveries.filter(d => !d.msg.reply);
			expect(answers).toHaveLength(count);
			expect(answers.every(d => d.to === JOINER && d.targeted)).toBe(true);
			expect(answers.every(d => d.msg.type === "init")).toBe(true);
		});

		it.each([3, 10, 19])("the whole room is delivered 2 x %i packets, which grows with the room and not with its square", count => {
			const room = roomOf(count);
			join(room, JOINER);
			// The joiner's packet to each player there, and each player's answer to the joiner
			expect(room.deliveries).toHaveLength(2 * count);
		});

		it("the joiner learns about everyone who was already there", () => {
			const room = roomOf(10);
			join(room, JOINER);
			expect(new Set(room.to(JOINER).map(d => d.from)).size).toBe(10);
		});

		it("answering the whole room, as it once did, costs an observer one packet per player there", () => {
			// The counterfactual: the same flow with the relay ignoring Target
			const count = 10;
			const before = roomOf(count, true);
			join(before, JOINER);
			const after = roomOf(count);
			join(after, JOINER);
			expect(before.to(OBSERVER)).toHaveLength(count);
			expect(after.to(OBSERVER)).toHaveLength(1);
			expect(before.deliveries.length).toBe(count + count * count);
			expect(after.deliveries.length).toBe(2 * count);
		});
	});

	describe("players come and go in a busy room", () => {
		it("an observer's traffic is one packet per join, however many players are there", () => {
			const cycles = 20;
			for (const count of [5, 19]) {
				const room = roomOf(count);
				for (let i = 0; i < cycles; i++) {
					join(room, JOINER);
					leave(room, JOINER);
				}
				expect(room.to(OBSERVER)).toHaveLength(cycles);
			}
		});

		it("an observer's bytes per join do not depend on how many players are in the room", () => {
			const perJoin = (count: number) => {
				const room = roomOf(count);
				join(room, JOINER);
				return room.bytesTo(OBSERVER);
			};
			expect(perJoin(19)).toBe(perJoin(5));
		});

		it("an observer's bytes per join stay within the budget of one lean packet", () => {
			// The fixture players carry no more than their defaults. 3.4 KB was 3.8 KB before the settings only a player's own client reads
			// (and the states not in effect) were left out of the packet; a new field that is public by default shows up here.
			const room = roomOf(10);
			join(room, JOINER);
			expect(room.bytesTo(OBSERVER)).toBeLessThanOrEqual(3500);
		});

		it("leaving costs nothing", () => {
			const room = roomOf(10);
			leave(room, 5);
			expect(room.deliveries).toHaveLength(0);
		});

		it("the room's total grows linearly with the number of joins", () => {
			const room = roomOf(15);
			join(room, JOINER);
			leave(room, JOINER);
			const one = room.totalBytes;
			for (let i = 0; i < 9; i++) {
				join(room, JOINER);
				leave(room, JOINER);
			}
			expect(room.totalBytes).toBe(10 * one);
		});

		it("an observer in a room that fills up one join at a time receives one packet per join", () => {
			const room = roomOf(1); // the observer, alone
			for (let id = 2; id <= 20; id++) join(room, id);
			expect(room.to(OBSERVER)).toHaveLength(19);
		});
	});

	// Written out when TRAFFIC_REPORT is set: the figures behind the budgets above, for judging a change by.
	it.skipIf(!process.env.TRAFFIC_REPORT)("reports what a join costs", () => {
		const rows = [3, 5, 10, 15, 19].map(count => {
			const before = roomOf(count, true);
			join(before, JOINER);
			const after = roomOf(count);
			join(after, JOINER);
			return {
				"players there": count,
				"observer packets (before)": before.to(OBSERVER).length,
				"observer packets (now)": after.to(OBSERVER).length,
				"observer bytes (before)": before.bytesTo(OBSERVER),
				"observer bytes (now)": after.bytesTo(OBSERVER),
				"room deliveries (before)": before.deliveries.length,
				"room deliveries (now)": after.deliveries.length,
				"room bytes (before)": before.totalBytes,
				"room bytes (now)": after.totalBytes,
			};
		});
		console.table(rows);
	});
});

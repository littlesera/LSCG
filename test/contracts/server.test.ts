// States the relay assumptions LSCG's own code depends on for every packet it
// sends, as assertions on packet *shape* -- a stand-in for a live-server
// integration tier (the plan explicitly skips one; see its "no live-server
// tier for now" note). If BC's chat relay or account-beep relay ever stops
// satisfying one of these, every one of these assertions is exactly the thing
// that would need to change on LSCG's side too.
import { describe, expect, it } from "vitest";
import { sendLSCGBeep, sendLSCGMessage, SendAction } from "utils";
import { resetWorld } from "../harness/world";
import { sent } from "../harness/room";

describe("server relay contract", () => {
	it("every LSCG hidden message rides a ChatRoomChat packet with Type=Hidden, Content=LSCGMsg, and the payload at Dictionary[0].message", () => {
		resetWorld();
		sendLSCGMessage({ type: "broadcast", reply: false, settings: null, target: null } as LSCGMessageModel);

		const [type, data] = sent.raw()[0];
		expect(type).toBe("ChatRoomChat");
		expect(data.Type).toBe("Hidden");
		expect(data.Content).toBe("LSCGMsg");
		expect(Array.isArray(data.Dictionary)).toBe(true);
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const entry = (data.Dictionary as any[])[0];
		expect(entry).toHaveProperty("message");
		expect(entry.message.IsLSCG).toBe(true);
	});

	it("every LSCG beep hijacks BeepType \"Leash\", is marked secret, and targets a numeric MemberNumber", () => {
		resetWorld();
		sendLSCGBeep(5555, { type: "broadcast", reply: false, settings: null, target: 5555 } as LSCGMessageModel);

		const [type, data] = sent.raw()[0];
		expect(type).toBe("AccountBeep");
		expect(data.BeepType).toBe("Leash");
		expect(data.IsSecret).toBe(true);
		expect(typeof data.MemberNumber).toBe("number");
		expect(data.Message.IsLSCG).toBe(true);
	});

	it("SendAction rides the localized \"Beep\" action tag so every client's chat log renders it, regardless of locale", () => {
		resetWorld();
		SendAction("test message");

		const [, data] = sent.raw()[0];
		expect(data.Content).toBe("Beep");
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const tagsWithMsg = (data.Dictionary as any[]).filter(d => d.Text === "msg");
		// One localized "Beep" tag per supported client locale (EN/CN/DE/FR) that
		// all point at the same "msg" dictionary entry -- if BC ever localizes
		// this Action's default text differently, this list is what needs updating.
		expect(tagsWithMsg.map(d => d.Tag).sort()).toEqual(["Beep", "Biep", "Sonner", "发送私聊"].sort());
	});

	it("a full publicSettings sync packet stays within a documented size budget", async () => {
		// Not a BC-enforced limit -- a budget LSCG itself picks, generous for a
		// single settings-toggle sync, to catch accidental bloat (e.g. a large
		// array dumped into public settings by mistake) before it becomes a
		// real-world problem.
		const SYNC_BUDGET_BYTES = 16_000;

		resetWorld({ LSCG: {} });
		const { registerModule } = await import("modules");
		const { CoreModule } = await import("Modules/core");
		const core = registerModule(new CoreModule());
		core.init();

		core.SendPublicPacket(true, "sync");
		const [, data] = sent.raw()[0];
		const bytes = new TextEncoder().encode(JSON.stringify(data)).length;
		expect(bytes).toBeLessThan(SYNC_BUDGET_BYTES);
	});

	it("a worst-case publicSettings sync packet (every state active, clasps, drug bars) stays within the budget", async () => {
		const SYNC_BUDGET_BYTES = 16_000;

		resetWorld({ LSCG: {} });
		const { registerModule } = await import("modules");
		const { CoreModule } = await import("Modules/core");
		const { StateModule } = await import("Modules/states");
		const core = registerModule(new CoreModule());
		const states = registerModule(new StateModule());
		core.init();
		states.init();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const list = Player.LSCG.StateModule.states as any[];
		for (let i = 0; i < 18; i++)
			list.push({ type: `state-${i}`, active: true, duration: 999999999, activatedBy: 1234567, extensions: { note: "x".repeat(200) } });

		core.SendPublicPacket(true, "sync");
		const [, data] = sent.raw()[0];
		const bytes = new TextEncoder().encode(JSON.stringify(data)).length;
		expect(list.length).toBeGreaterThan(5); // the packet really carries the states
		expect(bytes).toBeGreaterThan(list.length * 200);
		expect(bytes).toBeLessThan(SYNC_BUDGET_BYTES);
	});

	it("public sync leaves out state outfit snapshots without touching the saved settings (#680)", async () => {
		resetWorld({ LSCG: {} });
		const { registerModule } = await import("modules");
		const { CoreModule } = await import("Modules/core");
		const { StateModule } = await import("Modules/states");
		const core = registerModule(new CoreModule());
		const states = registerModule(new StateModule());
		core.init();
		states.init();
		const stored = { type: "polymorphed", active: true, extensions: { stored: "x".repeat(50_000), ghost: 1 } };
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(Player.LSCG.StateModule.states as any[]).push(stored);

		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const sentState = core.publicSettings.StateModule.states.find((st: any) => st.type === "polymorphed");
		expect(sentState?.extensions).toEqual({}); // a polymorphed state publishes no extensions: ghost is only read on an astral projection
		expect(stored.extensions.stored).toHaveLength(50_000);
	});
});

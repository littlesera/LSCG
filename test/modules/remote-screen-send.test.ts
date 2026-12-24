// What a remote screen sends when the player saves it: to the wearer alone, and only the module the screen edits. The wearer's client reads
// no other module of a "remote" command (CoreModule.IncomingRemote), so the rest of what this client has cached of them is not worth the bytes.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ActivityModule } from "Modules/activities";
import { CollarModule } from "Modules/collar";
import { ConsentModule } from "Modules/consent";
import { CoreModule } from "Modules/core";
import { boot, resetWorld, addToRoom } from "../harness/world";
import { sent } from "../harness/room";
import { makeCharacter } from "../harness/fixtures";

describe("saving a remote screen", () => {
	let collar: CollarModule;
	let RemoteCollar: typeof import("Settings/Remote/collar").RemoteCollar;

	beforeAll(async () => {
		[, , , collar] = boot(new CoreModule(), new ConsentModule(), new ActivityModule(), new CollarModule());
		await import("Settings/Remote/mainmenu"); // the entry the remote screens are meant to load from (they import each other)
		({ RemoteCollar } = await import("Settings/Remote/collar"));
	});

	const wearer = () => addToRoom(makeCharacter({
		MemberNumber: 222,
		LSCG: {
			CollarModule: { enabled: true, tightTrigger: "snug" },
			HypnoModule: { enabled: true, overrideWords: "sleepy" },
			StateModule: { states: [{ type: "ghost", active: true, extensions: {} }] },
			InjectorModule: { enabled: true },
		},
	}));

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true } } });
	});

	it("goes to the wearer alone", () => {
		const screen = new RemoteCollar(collar, wearer() as unknown as OtherCharacter);
		screen.dirty = true;
		screen.settingsSave();
		const raw = sent.raw().map(([, data]) => data).filter(data => data.Content === "LSCGMsg");
		expect(raw).toHaveLength(1);
		expect(raw[0].Target).toBe(222);
		expect(sent.hidden()[0].target).toBe(222);
	});

	it("carries only the module the screen edits", () => {
		const screen = new RemoteCollar(collar, wearer() as unknown as OtherCharacter);
		screen.dirty = true;
		screen.settingsSave();
		const msg = sent.hidden()[0];
		expect(msg.command?.name).toBe("remote");
		expect(Object.keys(msg.settings ?? {})).toEqual(["CollarModule"]);
		expect(msg.settings?.CollarModule).toMatchObject({ tightTrigger: "snug" });
	});

	it("sends nothing when nothing was changed", () => {
		const screen = new RemoteCollar(collar, wearer() as unknown as OtherCharacter);
		screen.settingsSave();
		expect(sent.hidden()).toEqual([]);
	});
});

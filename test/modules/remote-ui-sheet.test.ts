// The "LSCG Remote Settings" button on another player's profile. Where BC draws the profile on the canvas it's a canvas button, drawn
// and clicked at one spot. Where the profile is page elements (R134 on) the button is one of them, and the canvas spot is nothing:
// a click there must not open the remote screens.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteUIModule } from "Modules/remoteUI";
import { boot, resetWorld, addToRoom } from "../harness/world";
import { makeCharacter, type FixtureCharacter } from "../harness/fixtures";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g = globalThis as any;

describe("the remote button on a profile", () => {
	let remote: RemoteUIModule;
	let other: FixtureCharacter;
	let opened: ReturnType<typeof vi.spyOn>;

	beforeAll(() => {
		[remote] = boot(new RemoteUIModule());
	});

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true } } });
		other = addToRoom(makeCharacter({ MemberNumber: 2, Nickname: "Kai", LSCG: { GlobalModule: { enabled: true } } }));
		g.InformationSheetSelection = other;
		g.ServerChatRoomGetAllowItem = () => true;
		g.MouseIn = (x: number, y: number, w: number, h: number) => x === 90 && y === 60 && w === 60 && h === 60; // the pointer is on the button's old spot
		g.DrawButton = vi.fn();
		g.DrawImageResize = vi.fn();
		opened = vi.spyOn(remote, "currentSubscreen", "set").mockImplementation(() => undefined);
	});

	afterEach(() => {
		document.body.replaceChildren();
		vi.restoreAllMocks();
	});

	it("opens the remote screens from a click on the canvas button, where the profile is on the canvas", () => {
		g.InformationSheetClick();
		expect(opened).toHaveBeenCalledTimes(1);
	});

	it("does nothing for a click at that spot where the profile is page elements: the button is in its menu, and nothing is here", () => {
		document.body.append(Object.assign(document.createElement("div"), { id: "information-sheet-screen" }));
		g.InformationSheetClick();
		expect(opened).not.toHaveBeenCalled();
	});

	it("draws the canvas button only where the profile is on the canvas, and only for another player who has LSCG", () => {
		g.InformationSheetRun();
		expect(g.DrawButton).toHaveBeenCalledTimes(1);

		g.DrawButton.mockClear();
		g.InformationSheetSelection = makeCharacter({ MemberNumber: 3, Nickname: "Mo" }); // no LSCG
		g.InformationSheetRun();
		expect(g.DrawButton).not.toHaveBeenCalled();

		g.InformationSheetSelection = other;
		document.body.append(Object.assign(document.createElement("div"), { id: "information-sheet-screen" }));
		g.InformationSheetRun();
		expect(g.DrawButton).not.toHaveBeenCalled();
	});
});

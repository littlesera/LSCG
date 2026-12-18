// Whether a photo may go, asked on its own: the reason it can't, in the order they're looked at, and what each person has allowed.
// The game around it is a few stubs; asking another player's game is a spy.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askPhotoAccess, knownPhotoAccess } from "PhotoArt/access";
import { barredReason, canSendPhotoOf, choosePhotoLevel, memberIdsOf, photoAccessPending, photoLevelChosen, photoLevelOf, whyNot } from "PhotoArt/permission";

vi.mock("PhotoArt/access", () => ({ askPhotoAccess: vi.fn(async () => false), knownPhotoAccess: vi.fn(() => undefined) }));

const me = { MemberNumber: 7, IsPlayer: () => true, FriendList: [] as number[] };
const them = (rules: Record<string, unknown> | undefined, id = 9) => ({
	MemberNumber: id, Name: "Bea", Nickname: "Bea", IsPlayer: () => false, WhiteList: [], BlackList: [],
	IsOwnedByMemberNumber: () => false, IsLoverOfMemberNumber: () => false, LSCG: rules && { PhotoArtModule: rules },
});

const inRoom = (...people: ReturnType<typeof them>[]) => vi.stubGlobal("ChatRoomCharacter", people);

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal("Player", me);
	vi.stubGlobal("CharacterNickname", (C: { Nickname: string }) => C.Nickname);
	vi.stubGlobal("DialogCanTakePhotos", () => true);
	vi.stubGlobal("ServerChatRoomGetAllowItem", () => true);
	inRoom();
});

describe("whyNot", () => {
	it("is nothing for your own photo, in a room that allows it", () => {
		expect(whyNot(undefined, [7])).toBeNull();
	});

	it("says first what bars the photo, whatever else is wrong", () => {
		vi.stubGlobal("DialogCanTakePhotos", () => false);
		expect(whyNot("Diaper", [9])).toBe(barredReason("Diaper"));
		expect(barredReason("Diaper")).toContain("age-play or school themes (Diaper)");
		// A reason that's already a sentence of its own is kept as it is.
		expect(whyNot("Photolab says so.", [])).toBe("Photolab says so.");
	});

	it("then the room, then someone who's gone, then someone yet to answer, then someone who doesn't allow it", () => {
		vi.stubGlobal("DialogCanTakePhotos", () => false);
		expect(whyNot(undefined, [9])).toBe("This room doesn't allow photos.");

		vi.stubGlobal("DialogCanTakePhotos", () => true);
		expect(whyNot(undefined, [9])).toBe("They've left the room, so their photo can't be sent.");

		inRoom(them({ allowance: "Whitelist", friends: true }));
		expect(whyNot(undefined, [9])).toContain("Checking with Bea's game");
		expect(askPhotoAccess).toHaveBeenCalledTimes(1);

		inRoom(them({ allowance: "Nobody" }));
		expect(whyNot(undefined, [9])).toBe("Bea doesn't allow photos of them to be sent outside the game.");

		inRoom(them({ allowance: "Public" }));
		expect(whyNot(undefined, [9])).toBeNull();
	});

	it("needs every one in the photo to allow it", () => {
		inRoom(them({ allowance: "Public" }), them({ allowance: "Nobody" }, 10));
		expect(whyNot(undefined, [9, 10])).toContain("doesn't allow photos of them");
		expect(whyNot(undefined, [9])).toBeNull();
	});
});

describe("what someone has allowed", () => {
	it("lets their allowed list in and their blocked list out, over their level", () => {
		expect(canSendPhotoOf(them({ allowance: "Nobody", allowMembers: "7, 8" }) as never)).toBe(true);
		expect(canSendPhotoOf(them({ allowance: "Public", blockMembers: "7" }) as never)).toBe(false);
		// With neither, the level decides, and no setting at all is no.
		expect(canSendPhotoOf(them({ allowance: "Public" }) as never)).toBe(true);
		expect(canSendPhotoOf(them(undefined) as never)).toBe(false);
	});

	it("needs the game's own item permission, whatever they've allowed", () => {
		vi.stubGlobal("ServerChatRoomGetAllowItem", () => false);
		expect(canSendPhotoOf(them({ allowance: "Public" }) as never)).toBe(false);
		expect(canSendPhotoOf(them({ allowance: "Nobody", allowMembers: "7" }) as never)).toBe(true);
	});

	it("leaves friends to their own game: no until it's answered, then what it said", () => {
		const bea = them({ allowance: "Whitelist", friends: true }) as never;
		expect(photoAccessPending(bea)).toBe(true);
		expect(canSendPhotoOf(bea)).toBe(false);
		vi.mocked(knownPhotoAccess).mockReturnValue(true);
		expect(photoAccessPending(bea)).toBe(false);
		expect(canSendPhotoOf(bea)).toBe(true);
	});
});

describe("the level someone picks", () => {
	it("reads one that's missing or unknown as nobody, and 'Friends' as a whitelist that asks", () => {
		expect(photoLevelOf(undefined)).toBe("Nobody");
		expect(photoLevelOf("Friends")).toBe("Nobody");
		expect(photoLevelOf("Dominants")).toBe("Dominants");
		const stored: { allowance?: never; friends?: boolean } = {};
		choosePhotoLevel(stored, "Friends");
		expect(stored).toEqual({ allowance: "Whitelist", friends: true });
		expect(photoLevelChosen(stored)).toBe("Friends");
		choosePhotoLevel(stored, "Lovers");
		expect(stored.friends).toBeUndefined();
		expect(photoLevelChosen(stored)).toBe("Lovers");
	});

	it("keeps only numbers from a list of members", () => {
		expect(memberIdsOf("12, abc, 0, -4, 7.9, 3")).toEqual([12, 7, 3]);
		expect(memberIdsOf(undefined)).toEqual([]);
	});
});

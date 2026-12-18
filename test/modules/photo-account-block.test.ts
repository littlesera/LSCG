// What Photolab keeps with the account, on its own: the block in the extension settings, and the one flag it reads from the mod's settings.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accountOn, accountShare, bindSettingsSave, isSynced, keepsLocal, readAccount, saveSettings, updateAccount, writeAccount } from "PhotoArt/accountBlock";

const sync = vi.fn();

const player = (photo?: { keepLocal?: boolean }) => {
	vi.stubGlobal("Player", { MemberNumber: 7, LSCG: photo ? { PhotoArtModule: photo } : {}, ExtensionSettings: {} });
	return (globalThis as any).Player as { ExtensionSettings: Record<string, string> };
};

beforeEach(() => {
	sync.mockReset();
	vi.stubGlobal("ServerPlayerExtensionSettingsSync", sync);
	bindSettingsSave(() => undefined);
});

describe("keepsLocal and accountOn", () => {
	it("keeps nothing with the account until the settings are there, or where the player keeps it all here", () => {
		player();
		expect(accountOn()).toBe(false);
		expect(keepsLocal()).toBe(false);
		player({});
		expect(accountOn()).toBe(true);
		player({ keepLocal: true });
		expect(keepsLocal()).toBe(true);
		expect(accountOn()).toBe(false);
	});
});

describe("the account's block", () => {
	it("is read back as written, and sent to the server each time it's written", () => {
		const p = player({});
		expect(readAccount()).toEqual({});
		updateAccount(store => { store.share = { bucket: "photos" } as never; store.savedAt = 5; });
		expect(JSON.parse(p.ExtensionSettings.LSCG_Photolab)).toEqual({ share: { bucket: "photos" }, savedAt: 5 });
		expect(readAccount().savedAt).toBe(5);
		expect(sync).toHaveBeenCalledWith("LSCG_Photolab");
	});

	it("is emptied, not left as an empty object, when nothing is kept", () => {
		const p = player({});
		writeAccount({ savedAt: 1 });
		writeAccount({});
		expect(p.ExtensionSettings.LSCG_Photolab).toBe("");
		expect(readAccount()).toEqual({});
	});

	it("reads what isn't valid as nothing", () => {
		const p = player({});
		p.ExtensionSettings.LSCG_Photolab = "{not json";
		expect(readAccount()).toEqual({});
	});

	it("gives the shared setup only while the account is in use", () => {
		player({});
		writeAccount({ share: { bucket: "photos" } as never });
		expect(accountShare()).toEqual({ bucket: "photos" });
		(globalThis as any).Player.LSCG.PhotoArtModule.keepLocal = true;
		expect(accountShare()).toBeUndefined();
	});
});

describe("saveSettings", () => {
	it("calls what the module gave it to save the mod's settings, and nothing before then", () => {
		expect(() => saveSettings()).not.toThrow();
		const save = vi.fn();
		bindSettingsSave(save);
		saveSettings();
		expect(save).toHaveBeenCalledOnce();
	});
});

describe("isSynced", () => {
	it("is true for what goes with the account and false for the keys", () => {
		expect(isSynced("bucket")).toBe(true);
		expect(isSynced("secretKey")).toBe(false);
	});
});

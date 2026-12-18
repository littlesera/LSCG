// Photolab's settings in a browser with no room left: shared by every mod on the page, its storage can be full. Nothing of Photolab's
// throws then, nothing already kept on the account is let go until it's safely kept here, and what couldn't be kept is said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAccount, updateAccount, bindSettingsSave } from "PhotoArt/accountBlock";
import { backendConfig, migrateShare, setBackendValue, setShareValue, shareConfig, storageFull, writeLocal } from "PhotoArt/localConfig";
import { accountVault, asksToUnlock, keyStatus, saveSecrets, setKeepLocal, stopAskingToUnlock, unlockSecrets } from "PhotoArt/secrets";
import { PhotoError } from "PhotoArt/providers";

const player = (photo: object = {}) => {
	const settings = { MemberNumber: 7, LSCG: { PhotoArtModule: photo }, ExtensionSettings: {} as Record<string, string> };
	vi.stubGlobal("Player", settings);
	return settings;
};

const full = () => vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("exceeded the quota", "QuotaExceededError"); });
const room = () => vi.restoreAllMocks();

beforeEach(() => {
	player();
	localStorage.clear();
	vi.stubGlobal("ServerPlayerExtensionSettingsSync", vi.fn());
	bindSettingsSave(() => undefined);
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
	writeLocal("LSCG_7_Reset", "1"); // it's known whether the last write found room: start with room
});

afterEach(() => {
	room();
	vi.unstubAllGlobals();
});

describe("writeLocal", () => {
	it("keeps the value and says so, while there's room", () => {
		expect(writeLocal("LSCG_7_Test", "a")).toBe(true);
		expect(localStorage.getItem("LSCG_7_Test")).toBe("a");
		expect(storageFull()).toBe(false);
	});

	it("says it couldn't, without throwing, and is full until something is kept again", () => {
		full();
		expect(writeLocal("LSCG_7_Test", "a")).toBe(false);
		expect(storageFull()).toBe(true);
		expect(localStorage.getItem("LSCG_7_Test")).toBeNull();
		room();
		expect(writeLocal("LSCG_7_Test", "a")).toBe(true);
		expect(storageFull()).toBe(false);
	});

	it("never logs what it was keeping, which may be a key", () => {
		full();
		writeLocal("LSCG_7_PhotoArt", "sk-very-secret");
		const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
		expect(logged).not.toContain("sk-very-secret");
		expect(logged).toContain("PhotoArt");
		expect(logged).not.toContain("LSCG_7_");
	});
});

describe("what's edited while it's full", () => {
	it("is not kept, and doesn't throw", () => {
		setBackendValue("openai", "key", "sk-old");
		full();
		expect(() => setBackendValue("openai", "key", "sk-new")).not.toThrow();
		// A bucket name goes with the account, which needs no room here; a key stays in this browser.
		expect(() => setShareValue("accessKey", "AKIA-new")).not.toThrow();
		expect(storageFull()).toBe(true);
		room();
		expect(backendConfig("openai").key).toBe("sk-old");
		expect(shareConfig().accessKey).toBeUndefined();
	});

	it("is kept again once there's room", () => {
		full();
		setBackendValue("openai", "key", "sk-new");
		room();
		setBackendValue("openai", "key", "sk-new");
		expect(backendConfig("openai").key).toBe("sk-new");
		expect(storageFull()).toBe(false);
	});

	it("doesn't stop asking about unlocking, or throw, when that can't be remembered", () => {
		updateAccount(store => { store.vault = { data: "x" } as never; });
		expect(asksToUnlock()).toBe(true);
		full();
		expect(() => stopAskingToUnlock()).not.toThrow();
		room();
		expect(asksToUnlock()).toBe(true);
		stopAskingToUnlock();
		expect(asksToUnlock()).toBe(false);
	});
});

describe("moving settings to the browser, or the browser's to the account", () => {
	it("takes nothing off the account when keeping everything here can't be kept here", () => {
		player({});
		updateAccount(store => { store.share = { bucket: "my-bucket" } as never; });
		full();
		setKeepLocal(true);
		expect(readAccount().share).toEqual({ bucket: "my-bucket" });
		expect((Player as unknown as { LSCG: { PhotoArtModule: { keepLocal?: boolean } } }).LSCG.PhotoArtModule.keepLocal).toBeFalsy();
		room();
		setKeepLocal(true);
		expect(readAccount().share).toBeUndefined();
		expect(shareConfig().bucket).toBe("my-bucket");
	});

	it("moves a browser's old share settings to the account at login without throwing, even with no room to take them out of the browser", () => {
		localStorage.setItem("LSCG_7_PhotoShare", JSON.stringify({ bucket: "my-bucket" }));
		full();
		expect(() => migrateShare()).not.toThrow();
		expect(readAccount().share).toEqual({ bucket: "my-bucket" });
	});
});

describe("unlocking with no room", () => {
	it("says why, and doesn't claim it matches the locked copy", async () => {
		setBackendValue("openai", "key", "sk-test");
		await saveSecrets("correct horse battery");
		expect(accountVault()).toBeDefined();
		localStorage.clear();
		full();
		await expect(unlockSecrets("correct horse battery")).rejects.toThrow(PhotoError);
		await expect(unlockSecrets("correct horse battery")).rejects.toThrow("storage is full");
		room();
		expect(keyStatus().state).toBe("locked"); // nothing came into this browser, and nothing says it did
		await unlockSecrets("correct horse battery");
		expect(backendConfig("openai").key).toBe("sk-test");
		expect(keyStatus().state).toBe("saved");
	});
});

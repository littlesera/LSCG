// Where a photo may go, asked on its own: the player's list, what's switched off or set up, and each one's limit.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asksFirst, backendState, BackendSettings, cannotGo, cannotGoShort, cannotGoText, contentLimit, otherBackends, suiteBackends, targetsOf } from "PhotoArt/backendStatus";
import { ContentLevel } from "PhotoArt/describe";
import { setBackendValue } from "PhotoArt/localConfig";
import { BACKENDS } from "PhotoArt/providers";

const settings = (extra: Partial<BackendSettings> = {}): BackendSettings => ({ backend: "manual", alsoSend: [], confirm: false, ...extra });

beforeEach(() => {
	vi.stubGlobal("Player", { MemberNumber: 7 });
	localStorage.clear();
});

describe("contentLimit", () => {
	it("is the backend's default until the player picks one, and never above what the service allows", () => {
		expect(contentLimit("gemini")).toBe(BACKENDS.gemini.defaultLimit);
		setBackendValue("gemini", "limit", ContentLevel.Restrained);
		expect(contentLimit("gemini")).toBe(ContentLevel.Restrained);
		setBackendValue("gemini", "limit", BACKENDS.gemini.maxLimit + 1);
		expect(contentLimit("gemini")).toBe(BACKENDS.gemini.maxLimit);
	});
});

describe("backendState", () => {
	it("says whether it's main, off, set up, and sends a picture back", () => {
		const s = settings({ backend: "gemini", alsoSend: ["openai"] });
		expect(backendState("gemini", s)).toEqual({ main: true, off: false, setUp: false, generates: true });
		expect(backendState("openai", s).main).toBe(false);
		expect(backendState("manual", s)).toMatchObject({ setUp: true, generates: false });
		setBackendValue("gemini", "key", "g-test");
		setBackendValue("openai", "disabled", true);
		expect(backendState("gemini", s).setUp).toBe(true);
		expect(backendState("openai", s).off).toBe(true);
	});
});

describe("targetsOf", () => {
	it("lists the main backend first, then the others, leaving out any switched off", () => {
		const s = settings({ backend: "gemini", alsoSend: ["openai", "novelai"] });
		expect(targetsOf(s)).toEqual(["gemini", "openai", "novelai"]);
		setBackendValue("openai", "disabled", true);
		expect(targetsOf(s)).toEqual(["gemini", "novelai"]);
	});
});

describe("suiteBackends", () => {
	it("is the listed ones that send a picture back and are set up", () => {
		setBackendValue("gemini", "key", "g-test");
		expect(suiteBackends(settings({ backend: "manual", alsoSend: ["gemini", "openai"] }))).toEqual(["gemini"]);
	});

	it("is any other that is set up where none in the list is", () => {
		setBackendValue("openai", "key", "o-test");
		expect(suiteBackends(settings({ backend: "manual" }))).toEqual(["openai"]);
		setBackendValue("openai", "disabled", true);
		expect(suiteBackends(settings({ backend: "manual" }))).toEqual([]);
	});
});

describe("otherBackends", () => {
	it("are those outside the list that are set up and take a photo this explicit", () => {
		setBackendValue("openai", "key", "o-test");
		setBackendValue("gemini", "key", "g-test");
		setBackendValue("gemini", "limit", ContentLevel.Clothed);
		const s = settings({ backend: "manual" });
		expect(otherBackends(ContentLevel.Clothed, s)).toEqual(["openai", "gemini"]);
		expect(otherBackends(ContentLevel.Restrained, s)).not.toContain("gemini");
		expect(otherBackends(ContentLevel.Clothed, settings({ backend: "manual", alsoSend: ["openai"] }))).toEqual(["gemini"]);
	});
});

describe("asksFirst", () => {
	it("is the player's choice for a backend that sends a picture, always for one that insists, and never for a hand-off", () => {
		expect(asksFirst("gemini", settings())).toBe(false);
		expect(asksFirst("gemini", settings({ confirm: true }))).toBe(true);
		expect(asksFirst("novelai", settings())).toBe(true);
		expect(asksFirst("manual", settings({ confirm: true }))).toBe(false);
	});
});

describe("cannotGo", () => {
	it("is over its limit before it's anything else", () => {
		setBackendValue("gemini", "limit", ContentLevel.Clothed);
		expect(cannotGo(ContentLevel.Restrained, "gemini", "openai")).toBe("over-limit");
		expect(cannotGo(ContentLevel.Restrained, "gemini", "gemini")).toBe("over-limit");
	});

	it("is not set up for any but the main one, which is tried regardless so that its own error says what's missing", () => {
		expect(cannotGo(ContentLevel.Clothed, "gemini", "openai")).toBe("not-set-up");
		expect(cannotGo(ContentLevel.Clothed, "gemini", "gemini")).toBeNull();
		setBackendValue("gemini", "key", "g-test");
		expect(cannotGo(ContentLevel.Clothed, "gemini", "openai")).toBeNull();
	});

	it("is worded in full for the row and briefly for the note", () => {
		setBackendValue("gemini", "limit", ContentLevel.Clothed);
		expect(cannotGoText("over-limit", ContentLevel.Restrained, "gemini", "a collar")).toMatch(/\(a collar\), over its limit of .*Send up to/);
		expect(cannotGoText("not-set-up", ContentLevel.Clothed, "gemini")).toContain("isn't set up");
		expect(cannotGoShort("over-limit")).toBe("over its limit");
		expect(cannotGoShort("not-set-up")).toBe("it isn't set up");
	});
});

// What's New: the small fixes of a release are lines in one folded list, not a card each; anything with a button keeps its card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReleaseNote } from "changelog/releaseNotes";
import { groupNotes, GuiWhatsNew, quietFix } from "Settings/whatsNew";
import { TOURS } from "Tour/tours";
import { player, resetWorld } from "../harness/world";

vi.mock("changelog/releaseNotes", async importOriginal => {
	const real = await importOriginal<typeof import("changelog/releaseNotes")>();
	return {
		...real,
		RELEASES: [
			{ version: "0.5.1", date: "2026-12-02", items: [
				{ kind: "new", title: "Big thing", summary: "It's new." },
				{ kind: "fix", title: "Tiny fix", summary: "Fixed one thing." },
				{ kind: "fix", title: "Fix with a page", summary: "Look here.", docs: "https://example.com/" },
				{ kind: "fix", title: "Another tiny fix", summary: "Fixed another." },
			] },
			{ version: "0.5.0", date: "2026-12-01", items: [{ kind: "new", title: "Older thing", summary: "." }] },
		],
	};
});

const fix = (extra: Partial<ReleaseNote> = {}): ReleaseNote => ({ kind: "fix", title: "A fix", summary: ".", ...extra });

describe("which fixes are only a line", () => {
	it("is a fix with nothing to press", () => {
		expect(quietFix(fix())).toBe(true);
		expect(quietFix(fix({ docs: "https://example.com/" }))).toBe(false);
		expect(quietFix(fix({ setting: { screen: "General" } }))).toBe(false);
		expect(quietFix(fix({ tour: Object.keys(TOURS)[0] }))).toBe(false);
		expect(quietFix(fix({ tour: "no-such-tour" }))).toBe(true); // a tour that doesn't exist has no button either
		expect(quietFix({ kind: "new", title: "A feature", summary: "." })).toBe(false);
	});

	it("keeps the order of both groups", () => {
		const notes = [fix({ title: "b" }), { kind: "new" as const, title: "n", summary: "." }, fix({ title: "a", docs: "https://example.com/" }), fix({ title: "c" })];
		const { cards, fixes } = groupNotes(notes);
		expect(cards.map(n => n.title)).toEqual(["n", "a"]);
		expect(fixes.map(n => n.title)).toEqual(["b", "c"]);
	});
});

describe("the page", () => {
	let page: GuiWhatsNew;
	const host = () => document.getElementById("lscg-whats-new")!;

	beforeEach(() => {
		resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true } } });
		Object.assign(globalThis, { MainCanvas: { canvas: document.createElement("canvas") }, CommonGetFontName: () => "arial" });
		page = new GuiWhatsNew(null as never);
		page.Load();
	});

	afterEach(() => {
		page.Unload();
		document.body.replaceChildren();
	});

	it("gives a release a card for each thing but the small fixes, which sit together in a fold that starts shut", () => {
		const release = Array.from(host().querySelectorAll<HTMLDetailsElement>("details.lscg-news-release")).find(d => d.querySelector("h2")?.textContent === "v0.5.1")!;
		const titles = Array.from(release.querySelectorAll(".lscg-news-item .lscg-news-head b")).map(b => b.textContent);
		expect(titles).toEqual(["Big thing", "Fix with a page"]);
		const fixes = release.querySelector<HTMLDetailsElement>("details.lscg-news-fixes")!;
		expect(fixes.open).toBe(false);
		expect(fixes.querySelector("summary")!.textContent).toContain("2 fixes");
		expect(Array.from(fixes.querySelectorAll("li")).map(li => li.textContent)).toEqual(["Tiny fix Fixed one thing.", "Another tiny fix Fixed another."]);
	});

	it("has no fold of fixes for a release without any", () => {
		const older = Array.from(host().querySelectorAll<HTMLDetailsElement>("details.lscg-news-release")).find(d => d.querySelector("h2")?.textContent === "v0.5.0")!;
		expect(older.querySelector(".lscg-news-fixes")).toBeNull();
	});

	it("does the same in the list of everything since the last time, where it's shut too", () => {
		page.Unload();
		document.body.replaceChildren();
		(player().LSCG as unknown as { Guide: object }).Guide = { announced: "0.0.0", read: "0.0.0", tourOffered: true };
		page = new GuiWhatsNew(null as never);
		page.Load();
		const since = host().querySelector<HTMLDetailsElement>("details.lscg-news-since")!;
		expect(Array.from(since.querySelectorAll(".lscg-news-item .lscg-news-head b")).map(b => b.textContent)).toEqual(["Big thing", "Older thing", "Fix with a page"]);
		const fixes = since.querySelector<HTMLDetailsElement>("details.lscg-news-fixes")!;
		expect(fixes.open).toBe(false);
		expect(fixes.querySelectorAll("li")).toHaveLength(2);
	});
});

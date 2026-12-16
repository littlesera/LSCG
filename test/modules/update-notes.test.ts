// Update notices: what a player is told about after updating, once, without touching their beep log.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreModule } from "Modules/core";
import { rankNotes, RELEASES, type Release } from "changelog/releaseNotes";
import { whatsNewLayout } from "Settings/whatsNew";
import { initGuideState, markAnnounced, markRead, markTourOffered, releasesSince, shouldOfferTour, unannouncedReleases, unreadReleases } from "changelog/updateState";
import { placeCard } from "Tour/tour";
import { announceLoaded, NOTICE_DELAY_MS } from "changelog/updateToast";
import { handleImportString, hookFunction } from "utils";
import { ModuleCategory } from "Settings/setting_definitions";
import { revealSetting, Tabs } from "Dom/kit";
import { boot, resetWorld, player } from "../harness/world";

/* eslint-disable @typescript-eslint/no-explicit-any */
const g = globalThis as any;
const beeps = vi.fn();
let core: CoreModule;

const note = (title: string) => ({ kind: "new" as const, title, summary: "." });

beforeAll(() => {
    [core] = boot(new CoreModule());
    hookFunction("ServerAccountBeep", 0, (args, next) => {
        beeps(args[0]);
        return next(args);
    }, ModuleCategory.Misc);
});

beforeEach(() => {
    resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true } } });
    beeps.mockClear();
});

describe("what counts as new", () => {
    it("a new install starts up to date, with nothing to announce", () => {
        core.CheckVersionUpdate();
        expect(player().LSCG.Version).toBe(LSCG_VERSION);
        expect((player().LSCG as any).Guide).toEqual({ announced: LSCG_VERSION, read: LSCG_VERSION, tourOffered: false });
        expect(unannouncedReleases()).toEqual([]);
        expect(beeps).not.toHaveBeenCalled();
    });

    it("someone updating hears about every release since the version they had, without a beep", () => {
        (player().LSCG as any).Version = "v0.9.20";
        core.CheckVersionUpdate();
        expect(unannouncedReleases().map(r => r.version)).toEqual(["0.9.25", "0.9.24", "0.9.23", "0.9.22"]);
        expect(unreadReleases()).toHaveLength(4);
        expect(beeps).not.toHaveBeenCalled();
    });

    it("someone coming from the 0.9.21 stable hotfix still hears about what dev first noted under 0.9.21", () => {
        // 0.9.21 went to stable as a hotfix of 0.9.20 alone, so its notes moved to 0.9.22, the first release that has them.
        (player().LSCG as any).Version = "v0.9.21";
        core.CheckVersionUpdate();
        const titles = unannouncedReleases().flatMap(r => r.items.map(i => i.title));
        expect(titles).toContain("Turn photos into pictures");
        expect(titles).toContain("Selfie together");
    });

    it("leaves out releases with nothing to announce, and releases newer than the one running", () => {
        const releases: Release[] = [
            { version: "999.0.0", date: "", items: [note("future")] },
            { version: "0.0.3", date: "", items: [] },
            { version: "0.0.2", date: "", items: [note("two")] },
            { version: "0.0.1", date: "", items: [note("one")] },
        ];
        expect(releasesSince("v0.0.1", releases).map(r => r.version)).toEqual(["0.0.2"]);
        expect(releasesSince("v0.0.2", releases)).toEqual([]);
    });

    it("offers a tour to a new install only, until answered", () => {
        core.CheckVersionUpdate();
        expect(shouldOfferTour()).toBe(true);
        markTourOffered();
        expect(shouldOfferTour()).toBe(false);

        resetWorld({ MemberNumber: 1, LSCG: { GlobalModule: { enabled: true }, Version: "v0.9.20" } } as never);
        core.CheckVersionUpdate();
        expect(shouldOfferTour()).toBe(false);
    });

    it("is only set up once", () => {
        initGuideState("v0.9.20");
        expect(initGuideState("v0.0.1")).toBe(false);
        expect((player().LSCG as any).Guide.announced).toBe("v0.9.20");
    });

    it("marks notices and notes separately", () => {
        initGuideState("v0.9.20");
        markAnnounced();
        expect(unannouncedReleases()).toEqual([]);
        expect(unreadReleases()).not.toEqual([]);
        markRead();
        expect(unreadReleases()).toEqual([]);
    });

    it("going back to an older build doesn't forget what was announced", () => {
        (player().LSCG as any).Guide = { announced: "v999.0.0", read: "v999.0.0" };
        markAnnounced();
        markRead();
        expect((player().LSCG as any).Guide).toEqual({ announced: "v999.0.0", read: "v999.0.0" });
        expect(unannouncedReleases()).toEqual([]);
    });

    it("importing settings keeps what this account has already been told", () => {
        const guide = { announced: LSCG_VERSION, read: LSCG_VERSION };
        const modules = { GlobalModule: { enabled: true }, ActivityModule: {}, CollarModule: {}, HypnoModule: {}, InjectorModule: {} };
        Object.assign(player().LSCG, modules, { Version: LSCG_VERSION, Guide: guide });
        const file = LZString.compressToBase64(JSON.stringify({ ...modules, Version: LSCG_VERSION, Guide: { announced: "v0.0.1", read: "v0.0.1" } }));
        expect(handleImportString(file)).toBe(true);
        expect((player().LSCG as any).Guide).toEqual(guide);
    });

    it("is not shared with the room", () => {
        initGuideState("v0.9.20");
        expect(core.publicSettings).not.toHaveProperty("Guide");
    });
});

describe("the notice on loading", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.mocked(g.ToastManager.info).mockClear();
        vi.mocked(g.ToastManager.success).mockClear();
        g.CurrentScreen = "Login";
        g.CurrentCharacter = null;
        g.PreferenceSubscreenExtensionsOpen = vi.fn(async () => { });
        g.CommonGetScreen = () => ["Room", "MainHall"];
    });

    afterEach(() => {
        vi.useRealTimers();
        g.CurrentScreen = "ChatRoom";
    });

    const shown = () => vi.mocked(g.ToastManager.info).mock.calls[0] as [HTMLElement, any];

    it("on a new install, also says where the tour is", () => {
        core.CheckVersionUpdate();
        announceLoaded(0);
        expect(vi.mocked(g.ToastManager.success).mock.calls[0][0]).toContain("Take the tour");
    });

    it("is the plain loaded notice when there is nothing new", () => {
        initGuideState(LSCG_VERSION);
        announceLoaded(2);
        expect(g.ToastManager.success).toHaveBeenCalledWith(`LSCG ${LSCG_VERSION} loaded with 2 extension(s)`);
        expect(g.ToastManager.info).not.toHaveBeenCalled();
    });

    it("waits until the player is past the login screen, then lists the top changes in its place", () => {
        initGuideState("v0.9.20");
        announceLoaded(0);
        vi.advanceTimersByTime(60_000);
        expect(g.ToastManager.info).not.toHaveBeenCalled();
        g.CurrentScreen = "MainHall";
        vi.advanceTimersByTime(500 + NOTICE_DELAY_MS);
        expect(g.ToastManager.success).not.toHaveBeenCalled();
        const [message, options] = shown();
        expect(options.title).toContain(LSCG_VERSION);
        // The most important first, from whichever release: not the newest patch's notes.
        const lines = [...message.children].map(line => line.textContent!.replace(/^• /, ""));
        expect(lines.slice(0, 3)).toEqual(rankNotes(unannouncedReleases()).slice(0, 3).map(n => n.title));
        expect(lines[3]).toMatch(/^and \d+ more$/);
        // Only counted as announced once it is actually on screen.
        expect(unannouncedReleases()).not.toEqual([]);
        options.onShow();
        expect(unannouncedReleases()).toEqual([]);
    });

    it.each([["MainHall", null, 1], ["Appearance", null, 0], ["ChatRoom", {}, 0]])(
        "its button opens What's New only where nothing would be lost (%s, dialog %o)", (screen, character, opened) => {
            initGuideState("v0.9.20");
            g.CurrentScreen = "MainHall";
            announceLoaded(0);
            vi.advanceTimersByTime(NOTICE_DELAY_MS);
            const [, options] = shown();
            g.CurrentScreen = screen;
            g.CurrentCharacter = character;
            const dismiss = vi.fn();
            options.buttons[0].onClick(new Event("click"), { _dismiss: dismiss });
            expect(dismiss).toHaveBeenCalled();
            expect(g.PreferenceSubscreenExtensionsOpen).toHaveBeenCalledTimes(opened);
            // Where it can't, it says where to find the page instead.
            expect(g.ToastManager.info).toHaveBeenCalledTimes(opened ? 1 : 2);
        });
});

describe("What's New after skipping versions", () => {
    const fix = (title: string) => ({ kind: "fix" as const, title, summary: "." });
    const releases: Release[] = [
        { version: "1.0.3", date: "", items: [fix("small fix")] },
        { version: "1.0.2", date: "", items: [note("big feature"), fix("old fix")] },
        { version: "1.0.1", date: "", items: [note("read already")] },
    ];

    it("puts everything unread first as one list, most important first, and folds the releases below", () => {
        const { since, open } = whatsNewLayout(releases, new Set(["1.0.3", "1.0.2"]));
        expect(since).toMatchObject({ from: "1.0.2", to: "1.0.3" });
        expect(since!.notes.map(n => n.title)).toEqual(["big feature", "small fix", "old fix"]);
        expect(releases.filter(open)).toEqual([]);
    });

    it("just opens the release when there is only one to read", () => {
        const { since, open } = whatsNewLayout(releases, new Set(["1.0.3"]));
        expect(since).toBeUndefined();
        expect(releases.filter(open).map(r => r.version)).toEqual(["1.0.3"]);
        expect(whatsNewLayout(releases, new Set()).since).toBeUndefined();
    });
});

describe("revealSetting", () => {
    const row = (label: string) => {
        const el = document.createElement("div");
        el.className = "lscg-kit-row";
        el.innerHTML = `<label class="lscg-kit-label">${label}</label>`;
        return el;
    };
    const page = () => Tabs([
        { label: "First", render: () => [row("Alpha")] },
        { label: "Second", render: () => [row("Beta"), Object.assign(row("Gamma"), { hidden: true })] },
    ]);
    const selected = (root: HTMLElement) => root.querySelector(".lscg-kit-tab[aria-selected=true]")!.textContent;

    it("selects the tab a row is on and highlights the row", () => {
        const root = page();
        const found = revealSetting(root, "Beta")!;
        expect(selected(root)).toBe("Second");
        expect(found.classList).toContain("lscg-kit-flash");
    });

    it("selects a tab by its own name", () => {
        const root = page();
        revealSetting(root, "Second");
        expect(selected(root)).toBe("Second");
    });

    it("leaves the page alone for a hidden or unknown setting", () => {
        const root = page();
        expect(revealSetting(root, "Gamma")).toBeUndefined();
        expect(revealSetting(root, "Delta")).toBeUndefined();
        expect(selected(root)).toBe("First");
    });
});

describe("placing the tour card", () => {
    const area = { width: 1000, height: 500 };
    const card = { width: 200, height: 100 };

    it.each([
        ["under its target", { left: 100, top: 50, width: 300, height: 40 }, { left: 100, top: 102 }],
        ["over a target near the bottom", { left: 100, top: 440, width: 300, height: 40 }, { left: 100, top: 328 }],
        ["beside a tall target", { left: 50, top: 50, width: 400, height: 420 }, { left: 462, top: 50 }],
        ["on screen at the right edge", { left: 900, top: 50, width: 90, height: 40 }, { left: 800, top: 102 }],
    ])("goes %s", (_where, target, expected) => {
        expect(placeCard(area, card, target)).toEqual(expected);
    });

    it("sits in the middle with nothing to point at", () => {
        expect(placeCard(area, card)).toEqual({ left: 400, top: 200 });
    });
});

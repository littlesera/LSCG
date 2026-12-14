// Release notes: the files players' update notices are made from, and the scripts that put them together.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { rankNotes as rankInGame, RELEASES } from "changelog/releaseNotes";
import { WHATS_NEW_SCREEN } from "changelog/navigate";
import { SCREEN_TOURS, TOURS } from "Tour/tours";
import { GuiActivities } from "Settings/activities";
import { GuiCollar } from "Settings/collar";
import { GuiCursedItems } from "Settings/cursed-items";
import { GuiGlobal } from "Settings/global";
import { GuiHypno } from "Settings/hypno";
import { GuiInjector } from "Settings/injector";
import { GuiMagic } from "Settings/magic";
import { GuiMaps } from "Settings/maps";
import { GuiOutfits } from "Settings/outfits";
import { GuiPhotoArt } from "Settings/photoArt";
import { GuiSpeechAnalysis } from "Settings/speech-analysis";
import { GuiSplatter } from "Settings/splatter";
import { GuiStates } from "Settings/states";
import { addRelease, noteErrors, rankNotes, releaseBody, rollUp } from "../../scripts/release-notes.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const version = LSCG_VERSION.replace(/^v/, "");
const note = { kind: "new", title: "A", summary: "B" };

const SCREENS: string[] = [
    GuiActivities, GuiCollar, GuiCursedItems, GuiGlobal, GuiHypno, GuiInjector, GuiMagic, GuiMaps, GuiOutfits, GuiPhotoArt,
    GuiSpeechAnalysis, GuiSplatter, GuiStates,
// Read off the class: some screens need a booted module to be constructed.
].map(Screen => Object.getOwnPropertyDescriptor(Screen.prototype, "name")!.get!.call(undefined));

const fragments = (existsSync("changes") ? readdirSync("changes") : [])
    .filter(file => file.endsWith(".json"))
    .map(file => ({ file: `changes/${file}`, note: JSON.parse(readFileSync(`changes/${file}`, "utf8")) }));

describe("the release notes in the repo", () => {
    it("has an entry for the version in package.json (run npm run release:prepare when bumping it)", () => {
        expect(RELEASES.map(r => r.version)).toContain(version);
    });

    it("lists releases newest first", () => {
        expect(addRelease(RELEASES, RELEASES[0].version, RELEASES[0].date, []).map(r => r.version)).toEqual(RELEASES.map(r => r.version));
    });

    it("has only well formed notes", () => {
        const problems = [
            ...RELEASES.flatMap(r => r.items.flatMap(item => noteErrors(item).map(e => `${r.version} "${item.title}": ${e}`))),
            ...fragments.flatMap(f => noteErrors(f.note).map(e => `${f.file}: ${e}`)),
        ];
        expect(problems).toEqual([]);
    });

    it("only links to settings screens that exist", () => {
        const notes: any[] = [...RELEASES.flatMap(r => r.items), ...fragments.map(f => f.note)];
        const unknown = notes.flatMap(n => n.setting && ![...SCREENS, WHATS_NEW_SCREEN].includes(n.setting.screen) ? [n.setting.screen] : []);
        expect(unknown).toEqual([]);
    });

    it("only names tours that exist, on screens that exist", () => {
        const notes: any[] = [...RELEASES.flatMap(r => r.items), ...fragments.map(f => f.note)];
        expect(notes.flatMap(n => n.tour && !TOURS[n.tour] ? [n.tour] : [])).toEqual([]);
        const screens = Object.values(TOURS).flat().map(step => step.screen);
        expect(screens.filter(s => ![...SCREENS, "MainMenu", WHATS_NEW_SCREEN].includes(s))).toEqual([]);
    });
});

describe("the tours", () => {
    // Reached through What's New and the main menu's own pages, not with a card of its own on the menu.
    const screens = SCREENS.filter(s => s !== "Conditions");

    it("covers every settings screen on the main menu, so a new one gets a tour too", () => {
        expect(screens.filter(s => !(s in SCREEN_TOURS))).toEqual([]);
        expect(Object.keys(SCREEN_TOURS).filter(s => !screens.includes(s))).toEqual([]);
    });

    it("has the welcome tour take each of them in turn, as a part that can be skipped", () => {
        const sections = TOURS.welcome.flatMap(step => step.section ? [step.section] : []);
        expect([...new Set(sections)].sort()).toEqual([...screens].sort());
        for (const section of new Set(sections)) {
            // The player opens the screen from the main menu themselves, then its own tour follows.
            const [open, ...steps] = TOURS.welcome.filter(step => step.section === section);
            expect(open, section).toMatchObject({ screen: "MainMenu", awaits: section, target: { menuButton: section } });
            expect(steps.every(step => step.screen === section), section).toBe(true);
            expect(steps, section).toEqual(TOURS[SCREEN_TOURS[section]].map(step => ({ ...step, section })));
        }
    });
});

describe("putting a release together", () => {
    const releases = [{ version: "1.0.0", date: "2020-01-01", items: [] }];

    it("orders notes by priority and keeps it, to order them among other releases' notes too", () => {
        const [entry] = addRelease(releases, "1.0.1", "2020-02-02", [
            { file: "a.json", note: { ...note, title: "last" } },
            { file: "b.json", note: { ...note, title: "first", priority: 1 } },
        ]);
        expect(entry).toEqual({ version: "1.0.1", date: "2020-02-02", items: [{ ...note, title: "first", priority: 1 }, { ...note, title: "last" }] });
    });

    it("records a release with nothing to announce", () => {
        expect(addRelease(releases, "1.0.1", "d", [])[0]).toEqual({ version: "1.0.1", date: "d", items: [] });
    });

    it("adds late notes to a release already prepared", () => {
        const once = addRelease(releases, "1.0.1", "d", [{ file: "a.json", note }]);
        const twice = addRelease(once, "1.0.1", "d", [{ file: "b.json", note: { ...note, title: "late" } }]);
        expect(twice).toHaveLength(2);
        expect(twice[0].items.map((i: any) => i.title)).toEqual(["A", "late"]);
    });

    it.each([
        [{ ...note, kind: "other" }], [{ ...note, title: "" }], [{ ...note, titel: "x" }],
        [{ ...note, docs: "http://x" }], [{ ...note, setting: { screen: "General", tab: "x" } }], [{ ...note, enabledBy: "nope" }],
    ])("refuses a mistaken note: %o", bad => {
        expect(() => addRelease(releases, "1.0.1", "d", [{ file: "bad.json", note: bad }])).toThrow("bad.json");
    });

    it("writes the GitHub release grouped by kind", () => {
        const body = releaseBody({ items: [{ ...note, kind: "fix" }, { ...note, title: "C", docs: "https://example.org" }] });
        expect(body).toBe("## New\n\n- **C**: B ([more](https://example.org))\n\n## Fixed\n\n- **A**: B\n");
        expect(releaseBody({ items: [] })).toBe("Fixes and maintenance.\n");
    });
});

describe("notes from several releases at once", () => {
    const item = (kind: string, title: string, priority?: number) => ({ kind, title, summary: ".", ...(priority === undefined ? {} : { priority }) });
    // Newest first, as in the repo: two small patches after a big release.
    const history = [
        { version: "1.0.3", date: "d3", items: [item("fix", "small fix"), item("changed", "tweak")] },
        { version: "1.0.2", date: "d2", items: [] },
        { version: "1.0.1", date: "d1", items: [item("new", "big feature"), item("new", "other feature"), item("opt-in", "option"), item("fix", "old fix")] },
        { version: "1.0.0", date: "d0", items: [item("new", "already released")] },
    ];
    const titles = (notes: any[]) => notes.map(n => n.title);

    it("puts features before the fixes of later patches, newer first within a kind", () => {
        expect(titles(rankNotes(history.slice(0, 3)))).toEqual(["big feature", "other feature", "option", "tweak", "small fix", "old fix"]);
    });

    it("lets a priority lift a note within its kind, across releases", () => {
        const lifted = [{ ...history[0], items: [item("new", "later feature")] }, { ...history[2], items: [item("new", "headline", 1), item("new", "plain")] }];
        expect(titles(rankNotes(lifted))).toEqual(["headline", "later feature", "plain"]);
    });

    it("ranks the same in the game as on GitHub", () => {
        expect(rankInGame(RELEASES)).toEqual(rankNotes(RELEASES));
        expect(rankInGame(history as any)).toEqual(rankNotes(history));
    });

    it("rolls every version since the last GitHub release into the next one", () => {
        const rolled = rollUp(history, "1.0.3", "1.0.0");
        expect(rolled.versions).toEqual(["1.0.3", "1.0.2", "1.0.1"]);
        expect(titles(rolled.items)).not.toContain("already released");
        expect(rolled.date).toBe("d3");
        const body = releaseBody(rolled);
        expect(body.startsWith("Everything from v1.0.1 to v1.0.3.\n\n## New\n\n- **big feature**")).toBe(true);
        expect(body.indexOf("old fix")).toBeGreaterThan(body.indexOf("small fix"));
    });

    it("covers only the one version without an earlier release, and nothing for a version it doesn't know", () => {
        expect(rollUp(history, "1.0.1", undefined)).toMatchObject({ versions: ["1.0.1"] });
        expect(releaseBody(rollUp(history, "1.0.1", undefined))).not.toContain("Everything from");
        // Versions after the one being released aren't in it.
        expect(rollUp(history, "1.0.1", "1.0.0").versions).toEqual(["1.0.1"]);
        expect(rollUp(history, "9.9.9", "1.0.0")).toBeUndefined();
        expect(releaseBody(rollUp(history, "1.0.2", "1.0.1"))).toBe("Fixes and maintenance.\n");
    });
});

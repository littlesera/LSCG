import { readFileSync } from "node:fs";
import { expect as pwExpect, test as pwTest } from "@playwright/test";
import { expect, test } from "./fixtures";

const releases: { items: { title: string; setting?: { screen: string; reveal?: string } }[] }[] =
    JSON.parse(readFileSync("src/changelog/release-notes.json", "utf8"));
const linked = releases.flatMap(r => r.items).filter(i => i.setting);

/** The settings screens on the main menu, in its order. */
const FEATURE_SCREENS = [
    "General", "Outfit Collection", "Triggered Hypnosis", "Breathplay", "Drug Enhancements", "Activities", "Magic™",
    "Splatters", "Cursed Items", "Map Enhancements", "Speech Analysis", "Photolab",
];

/** Releases already seen start folded; these tests need their cards showing. */
const openAll = (page: import("@playwright/test").Page) =>
    page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>("details.lscg-news-release").forEach(d => d.open = true));

/** Goes through the tour showing, to its Done button (not pressed), clicking the menu's button wherever a step waits for one.
 *  Returns the screens it passed through, in order. */
async function walkTour(page: import("@playwright/test").Page): Promise<string[]> {
    const card = page.locator(".lscg-tour-card");
    const spot = page.locator(".lscg-tour-spot");
    const visited: string[] = [];
    for (;;) {
        await pwExpect(card).toContainText(/\d+ of \d+/);
        const here = await page.evaluate(screen);
        if (visited.at(-1) !== here) visited.push(here);
        await pwExpect(spot, await card.innerText()).toBeVisible();
        const next = card.getByRole("button", { name: "Next" });
        if (await next.count()) {
            await next.click();
            continue;
        }
        if (await card.getByRole("button", { name: "Done" }).count()) return visited;
        // Nothing to press: it is waiting for the screen's button on the menu to be clicked.
        const box = (await spot.boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await pwExpect.poll(() => page.evaluate(screen)).not.toBe("MainMenu");
    }
}

const screen = () => (window as any).LSCG.getModule("GUI").currentSubscreen?.name;

pwTest("someone updating gets one notice, no beep, and its button opens What's New", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => (window as any).Playground && (window as any).CurrentScreen === "Login");
    await page.evaluate(async () => {
        const w = window as any;
        const saved = w.LZString.compressToBase64(JSON.stringify({ Version: "v0.9.20", GlobalModule: { enabled: true } }));
        await w.Playground.login({ ExtensionSettings: { LSCG: saved } });
        // The test account starts on the terms of service; players updating are past that, on a screen they can leave.
        await w.Playground.openProfile(w.Player);
    });

    const notice = page.locator(".toast", { hasText: "LSCG updated to" });
    await pwExpect(notice).toBeVisible({ timeout: 30_000 });
    pwExpect(await page.evaluate(() => (window as any).FriendListBeepLog.length)).toBe(0);
    await notice.getByRole("button", { name: "What's new" }).click();

    await pwExpect(page.locator("#lscg-whats-new")).toBeVisible();
    pwExpect(await page.evaluate(screen)).toBe("What's New");
    const guide = await page.evaluate(() => (window as any).Player.LSCG.Guide);
    pwExpect(guide.announced).toBe(guide.read);
    pwExpect(guide.read).not.toBe("v0.9.20");
    // Everything since the version they had is unseen, so it starts open.
    const folds = page.locator("details.lscg-news-release");
    pwExpect(await folds.count()).toBeGreaterThan(0);
    await pwExpect(page.locator("details.lscg-news-release:not([open])")).toHaveCount(0);

    await page.getByRole("button", { name: "Back", exact: true }).click();
    pwExpect(await page.evaluate(screen)).toBe("MainMenu");
});

test("releases already seen start folded, and open by their heading", async ({ bc }) => {
    await bc.openSettings("What's New");
    const folds = bc.page.locator("details.lscg-news-release");
    expect(await folds.count()).toBeGreaterThan(1);
    await expect(bc.page.locator("details.lscg-news-release[open]")).toHaveCount(0);
    await expect(bc.page.locator(".lscg-news-item:visible")).toHaveCount(0);
    await folds.first().locator("summary").click();
    await expect(folds.first()).toHaveAttribute("open", "");
    await expect(folds.first().locator(".lscg-news-item").first()).toBeVisible();
    await expect(folds.nth(1)).not.toHaveAttribute("open", "");
});

test("every setting the notes link to opens and is highlighted, and backing out returns", async ({ bc }) => {
    expect(linked.length).toBeGreaterThan(0);
    await bc.openSettings("What's New");
    for (const note of linked) {
        await openAll(bc.page);
        const card = bc.page.locator(".lscg-news-item", { has: bc.page.locator("b", { hasText: note.title }) });
        await card.getByRole("button", { name: "Go to setting" }).click();
        expect(await bc.run(screen), note.title).toBe(note.setting!.screen);
        if (note.setting!.reveal)
            await expect(bc.page.locator(".lscg-kit-flash"), note.title).toContainText(note.setting!.reveal);
        await bc.page.getByRole("button", { name: "Back", exact: true }).click();
        expect(await bc.run(screen), note.title).toBe("What's New");
    }
    await bc.page.getByRole("button", { name: "Back", exact: true }).click();
    expect(await bc.run(screen)).toBe("MainMenu");
});

test("while the settings are locked the notes can be read but not jumped from", async ({ bc }) => {
    await bc.run(() => {
        const w = window as any;
        w.Player.LSCG.GlobalModule.blockSettingsWhileRestrained = true;
        w.Player.IsRestrained = () => true;
    });
    await bc.openSettings("What's New");
    await openAll(bc.page);
    await expect(bc.page.getByRole("button", { name: "Go to setting" }).first()).toBeDisabled();
    await expect(bc.page.locator(".lscg-news-item", { hasText: linked[0].title })).toContainText("disabled while restrained");
});

pwTest("a new player is offered the tour once, and it walks the settings", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto("/");
    await page.waitForFunction(() => (window as any).Playground && (window as any).CurrentScreen === "Login");
    await page.evaluate(async () => {
        const w = window as any;
        await w.Playground.login({}, { enable: false, tour: true });
        await w.Playground.openSettings();
    });

    await page.getByRole("button", { name: "Take the tour" }).click();
    const card = page.locator(".lscg-tour-card");
    // The menu, a part for each settings screen (the player opens each from the menu), then the menu's other buttons.
    const visited = await walkTour(page);
    await card.getByRole("button", { name: "Done" }).click();
    await pwExpect(card).toHaveCount(0);
    pwExpect(visited).toEqual(["MainMenu", ...FEATURE_SCREENS.flatMap(name => [name, "MainMenu"])]);

    // Answered, so not offered again.
    await page.evaluate(async () => {
        const w = window as any;
        await w.Playground.openSettings("General");
        w.LSCG.getModule("GUI").currentSubscreen.Exit();
    });
    await pwExpect(card).toHaveCount(0);
    pwExpect(errors).toEqual([]);
});

test("every feature guide points at something on each step, and returns to What's New", async ({ bc }) => {
    await bc.openSettings("What's New");
    await openAll(bc.page);
    const guides = bc.page.getByRole("button", { name: "Show me" });
    const card = bc.page.locator(".lscg-tour-card");
    const count = await guides.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
        await openAll(bc.page);
        await guides.nth(i).click();
        await expect(card).toBeVisible();
        await walkTour(bc.page);
        await card.getByRole("button", { name: "Done" }).click();
        await expect(card).toHaveCount(0);
        expect(await bc.run(screen)).toBe("What's New");
    }
});

test("each settings screen has a tour of its own that points at something on every step", async ({ bc }) => {
    const card = bc.page.locator(".lscg-tour-card");
    for (const name of FEATURE_SCREENS) {
        await bc.openSettings(name);
        // Screens drawn on BC's canvas have the button there; the others have it in their frame.
        const button = bc.page.getByRole("button", { name: "Take a tour of this screen" });
        if (await button.count()) await button.click();
        else {
            const at = await bc.run(() => (window as any).Playground.toPage(1860, 765));
            await bc.page.mouse.click(at.x, at.y);
        }
        await expect(card, name).toBeVisible();
        for (;;) {
            await expect(bc.page.locator(".lscg-tour-spot"), `${name}: ${await card.innerText()}`).toBeVisible();
            expect(await bc.run(screen), name).toBe(name);
            // A tour of one screen has nothing to skip.
            await expect(card.getByRole("button", { name: "Skip section" })).toHaveCount(0);
            const next = card.getByRole("button", { name: "Next" });
            if (!await next.count()) break;
            await next.click();
        }
        await card.getByRole("button", { name: "Done" }).click();
        await expect(card).toHaveCount(0);
        // Finishing leaves the player where they were.
        expect(await bc.run(screen), name).toBe(name);
    }
});

test("the welcome tour can skip a screen's part at a time", async ({ bc }) => {
    await bc.openSettings("MainMenu");
    // The Tour button is drawn on BC's canvas.
    const at = await bc.run(() => (window as any).Playground.toPage(1805, 760));
    await bc.page.mouse.click(at.x, at.y);
    const card = bc.page.locator(".lscg-tour-card");
    await expect(card).toContainText("Welcome to LSCG");
    await expect(card.getByRole("button", { name: "Skip section" })).toHaveCount(0);
    await card.getByRole("button", { name: "Next" }).click();
    // Each part starts on the menu, waiting for its button to be clicked (so there is no Next), and can be skipped there.
    await expect(card).toContainText("General");
    expect(await bc.run(screen)).toBe("MainMenu");
    await expect(card.getByRole("button", { name: "Next" })).toHaveCount(0);
    await card.getByRole("button", { name: "Skip section" }).click();
    await expect(card).toContainText("Outfit Collection");
    expect(await bc.run(screen)).toBe("MainMenu");
    const box = (await bc.page.locator(".lscg-tour-spot").boundingBox())!;
    await bc.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(card).toContainText("The outfits you save");
    expect(await bc.run(screen)).toBe("Outfit Collection");
    // Skipping from inside a part goes to the next one's button on the menu.
    await card.getByRole("button", { name: "Skip section" }).click();
    await expect(card).toContainText("Triggered Hypnosis");
    expect(await bc.run(screen)).toBe("MainMenu");
    await card.getByRole("button", { name: "End tour" }).click();
    await expect(card).toHaveCount(0);
});

test("going somewhere else closes the tour", async ({ bc }) => {
    await bc.openSettings("What's New");
    await openAll(bc.page);
    await bc.page.getByRole("button", { name: "Show me" }).first().click();
    await expect(bc.page.locator(".lscg-tour-card")).toBeVisible();
    await bc.run(() => (window as any).LSCG.getModule("GUI").currentSubscreen.Exit());
    await expect(bc.page.locator(".lscg-tour-card")).toHaveCount(0);
});

test("opening the outfit editor during its tour ends the tour instead of leaving it over the editor", async ({ bc }) => {
    await bc.openSettings("Outfit Collection");
    const at = await bc.run(() => (window as any).Playground.toPage(1860, 765));
    await bc.page.mouse.click(at.x, at.y);
    const card = bc.page.locator(".lscg-tour-card");
    await card.getByRole("button", { name: "Next" }).click();
    await expect(card).toContainText("Make a new outfit");
    await bc.page.locator("#lscg-outfits-new-outfit-button").click();
    await expect(card).toHaveCount(0);
});

test("the arrow keys go back and forward in a tour, and space takes the way on", async ({ bc }) => {
    await bc.openSettings("MainMenu");
    const at = await bc.run(() => (window as any).Playground.toPage(1805, 760));
    await bc.page.mouse.click(at.x, at.y);
    const card = bc.page.locator(".lscg-tour-card");
    const stepNumber = async () => Number((await card.locator("small").innerText()).match(/^(\d+) of/)![1]);
    await expect(card).toContainText("Welcome to LSCG");
    await bc.page.keyboard.press("ArrowLeft"); // nothing before the first step
    await expect(card).toContainText("Welcome to LSCG");
    await bc.page.keyboard.press("ArrowRight");
    await expect(card).toContainText("General");
    const general = await stepNumber();
    // The step waits for its menu button, so there is no Next: the arrow does nothing and space skips the part.
    await bc.page.keyboard.press("ArrowRight");
    await expect(card).toContainText("General");
    await bc.page.keyboard.press("Space");
    await expect(card).toContainText("Outfit Collection");
    const skipped = await stepNumber();
    expect(skipped).toBeGreaterThan(general + 1);
    // Back goes to the step before, the last of the part skipped.
    await bc.page.keyboard.press("ArrowLeft");
    await expect(card).not.toContainText("Outfit Collection");
    expect(await stepNumber()).toBe(skipped - 1);
    await card.getByRole("button", { name: "End tour" }).click();
    await expect(card).toHaveCount(0);
});

test("space is Next in a tour where there is one", async ({ bc }) => {
    await bc.openSettings("MainMenu");
    const at = await bc.run(() => (window as any).Playground.toPage(1805, 760));
    await bc.page.mouse.click(at.x, at.y);
    const card = bc.page.locator(".lscg-tour-card");
    await expect(card).toContainText("Welcome to LSCG");
    await bc.page.keyboard.press("Space");
    await expect(card).toContainText("General");
    await card.getByRole("button", { name: "End tour" }).click();
    await expect(card).toHaveCount(0);
});

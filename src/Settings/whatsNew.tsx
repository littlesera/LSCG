import { h } from "tsx-dom";
import { getModule } from "modules";
import { LSCG_CHANGES } from "utils";
import { Button, Chip, ChipTone, Notice, Panel } from "Dom/kit";
import { NoteKind, rankNotes, Release, ReleaseNote, RELEASES } from "changelog/releaseNotes";
import { markRead, readVersion, releasesSince } from "changelog/updateState";
import { goToScreen, settingsLockReason, WHATS_NEW_SCREEN } from "changelog/navigate";
import { startTour } from "Tour/tour";
import { TOURS } from "Tour/tours";
import { GuiSubscreen, HelpInfo } from "./settingBase";
import { DomSettingsHost } from "./domSettingsHost";

const KINDS: Record<NoteKind, { label: string; tone: ChipTone }> = {
    "new": { label: "New feature", tone: "info" },
    "opt-in": { label: "Opt-in", tone: "warn" },
    "changed": { label: "Changed", tone: "muted" },
    "fix": { label: "Fix", tone: "muted" },
};

function isOn(path: string): boolean {
    const [module, key] = path.split(".");
    const settings = getModule(module)?.settings as unknown as Record<string, unknown> | undefined;
    return !!settings?.[key];
}

/** How the page is laid out for someone who hasn't read `unread`'s releases. Updating past several at once (from main, a
 *  patch at a time on dev), their notes come first as one list, most important first, so a big feature isn't buried under
 *  the latest small fix; the releases themselves are kept below, folded. With one release unread, it simply starts open. */
export function whatsNewLayout(releases: Release[], unread: Set<string>): {
    since?: { from: string; to: string; notes: ReleaseNote[] };
    open: (release: Release) => boolean;
} {
    const fresh = releases.filter(release => unread.has(release.version));
    if (fresh.length < 2) return { open: release => unread.has(release.version) };
    return { since: { from: fresh[fresh.length - 1].version, to: fresh[0].version, notes: rankNotes(fresh) }, open: () => false };
}

/** A fix with nothing to press: it needs no card, only a line in the list of fixes. One that points somewhere (a setting, a tour, a
 *  page) keeps its card, which is where its buttons are. */
export const quietFix = (note: ReleaseNote): boolean =>
    note.kind === "fix" && !note.setting && !(note.tour && TOURS[note.tour]) && !note.docs;

/** The notes that get a card of their own, in order, and the fixes that are lines in one list. */
export function groupNotes(notes: ReleaseNote[]): { cards: ReleaseNote[]; fixes: ReleaseNote[] } {
    return { cards: notes.filter(note => !quietFix(note)), fixes: notes.filter(quietFix) };
}

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

/** The release notes bundled with this version. */
export class GuiWhatsNew extends GuiSubscreen {
    private _host = new DomSettingsHost("lscg-whats-new", this, () => this.build());
    /** What had been read when the page was first opened, so those entries stay marked until the next login. */
    private _unreadSince: string | undefined;

    get name(): string {
        return WHATS_NEW_SCREEN;
    }

    get hidden(): boolean {
        return true; // reached from its own button on the main menu, not the grid of settings
    }

    get help(): HelpInfo {
        return { label: "All releases on GitHub", link: LSCG_CHANGES };
    }

    private card(note: ReleaseNote): HTMLElement {
        const lock = settingsLockReason();
        const setting = note.setting;
        const tour = note.tour && TOURS[note.tour] ? note.tour : undefined;
        const on = note.enabledBy ? isOn(note.enabledBy) : undefined;
        return <div class="lscg-news-item">
            <div class="lscg-news-head">
                <b>{note.title}</b>
                {Chip(KINDS[note.kind].label, { tone: KINDS[note.kind].tone })}
                {on === undefined ? null : Chip(on ? "On" : "Off", { tone: on ? "ok" : "muted", tooltip: "Your current setting" })}
            </div>
            <p>{note.summary}</p>
            <div class="lscg-news-actions">
                {tour ? Button("Show me", () => startTour(tour, { returnTo: this.name }), { disabled: !!lock }) : null}
                {setting ? Button("Go to setting", () => goToScreen(setting.screen, { reveal: setting.reveal, returnTo: this.name }), { disabled: !!lock }) : null}
                {note.docs ? Button("Learn more", () => window.open(note.docs, "_blank")) : null}
                {(setting || tour) && lock ? <small class="lscg-kit-desc">{lock}</small> : null}
            </div>
        </div> as HTMLElement;
    }

    /** The notes of one fold: a card each, then the small fixes together in a fold of their own, shut until it's wanted. */
    private notes(notes: ReleaseNote[]): HTMLElement[] {
        const { cards, fixes } = groupNotes(notes);
        return [
            ...cards.map(note => this.card(note)),
            ...(fixes.length ? [<details class="lscg-news-release lscg-news-fixes">
                <summary>
                    <h2>Fixes</h2>
                    <small class="lscg-kit-desc">{`${fixes.length} ${fixes.length === 1 ? "fix" : "fixes"}`}</small>
                </summary>
                <ul class="lscg-news-fix-list">
                    {fixes.map(note => <li><b>{note.title}</b> {note.summary}</li>)}
                </ul>
            </details> as HTMLElement] : []),
        ];
    }

    private build(): Node {
        const releases = releasesSince("0.0.0", RELEASES);
        const unread = new Set(releasesSince(this._unreadSince ?? LSCG_VERSION).map(r => r.version));
        if (!releases.length)
            return Panel([Notice("Nothing to show yet.")]);
        const { since, open } = whatsNewLayout(releases, unread);
        const rolledUp = since
            ? <details class="lscg-news-release lscg-news-since" open>
                <summary>
                    <h2>Since you last looked</h2>
                    {Chip("New", { tone: "ok" })}
                    <small class="lscg-kit-desc">{`v${since.from} to v${since.to} · ${changes(since.notes.length)}`}</small>
                </summary>
                {this.notes(since.notes)}
            </details> as HTMLElement
            : null;
        // Each release folds away.
        return Panel([rolledUp, ...releases.map(release => {
            const isNew = unread.has(release.version);
            return <details class="lscg-news-release" open={open(release)}>
                <summary>
                    <h2>{`v${release.version}`}</h2>
                    {isNew ? Chip("New", { tone: "ok" }) : null}
                    <small class="lscg-kit-desc">{`${release.date} · ${changes(release.items.length)}`}</small>
                </summary>
                {this.notes(release.items)}
            </details> as HTMLElement;
        })].filter((part): part is HTMLElement => !!part));
    }

    Load(): void {
        this._unreadSince ??= readVersion();
        markRead();
        super.Load();
        this._host.mount();
    }

    Exit(): void {
        this._host.unmount();
        super.Exit();
    }

    Unload(): void {
        this._host.unmount();
    }
}

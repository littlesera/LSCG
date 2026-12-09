import { h } from "tsx-dom";
import { getModule } from "modules";
import { LSCG_CHANGES } from "utils";
import { Button, Chip, ChipTone, Notice, Panel } from "Dom/kit";
import { NoteKind, ReleaseNote, RELEASES } from "changelog/releaseNotes";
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

    private build(): Node {
        const releases = releasesSince("0.0.0", RELEASES);
        const unread = new Set(releasesSince(this._unreadSince ?? LSCG_VERSION).map(r => r.version));
        if (!releases.length)
            return Panel([Notice("Nothing to show yet.")]);
        // Each release folds away; the ones not yet seen start open.
        return Panel(releases.map(release => {
            const isNew = unread.has(release.version);
            return <details class="lscg-news-release" open={isNew}>
                <summary>
                    <h2>{`v${release.version}`}</h2>
                    {isNew ? Chip("New", { tone: "ok" }) : null}
                    <small class="lscg-kit-desc">{`${release.date} · ${release.items.length} ${release.items.length === 1 ? "change" : "changes"}`}</small>
                </summary>
                {release.items.map(note => this.card(note))}
            </details> as HTMLElement;
        }));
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

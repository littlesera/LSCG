import data from "./release-notes.json";

export type NoteKind = "new" | "opt-in" | "changed" | "fix";

/** One thing a release announces. changes/README.md describes the fields; scripts/release-notes.mjs checks them. */
export interface ReleaseNote {
    kind: NoteKind;
    title: string;
    summary: string;
    docs?: string;
    /** A settings screen by its title, and optionally a tab, row label or heading on it. */
    setting?: { screen: string; reveal?: string };
    /** "SomeModule.setting": whether the player has it on. */
    enabledBy?: string;
    /** A guided tour id. */
    tour?: string;
    /** Lower is listed first within its kind, across all the releases shown together. */
    priority?: number;
}

export interface Release {
    version: string;
    date: string;
    items: ReleaseNote[];
}

/** Newest first. Written by `npm run release:prepare`. */
export const RELEASES = data as Release[];

const KIND_ORDER: NoteKind[] = ["new", "opt-in", "changed", "fix"];
const DEFAULT_PRIORITY = 100;

/** The notes of several releases (newest first) as one list, most important first: by kind, then priority, then the newer
 *  release, then each release's own order. Someone updating past several patches sees the big features first, not the
 *  latest small fix. scripts/release-notes.mjs orders the GitHub release the same way. */
export function rankNotes(releases: Release[]): ReleaseNote[] {
    const kind = (note: ReleaseNote) => KIND_ORDER.indexOf(note.kind);
    const priority = (note: ReleaseNote) => note.priority ?? DEFAULT_PRIORITY;
    return releases
        .flatMap((release, at) => release.items.map((note, index) => ({ note, at, index })))
        .sort((a, b) => kind(a.note) - kind(b.note) || priority(a.note) - priority(b.note) || a.at - b.at || a.index - b.index)
        .map(({ note }) => note);
}

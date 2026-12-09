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
}

export interface Release {
    version: string;
    date: string;
    items: ReleaseNote[];
}

/** Newest first. Written by `npm run release:prepare`. */
export const RELEASES = data as Release[];

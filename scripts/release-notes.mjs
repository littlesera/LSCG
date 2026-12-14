// Shared by the release scripts and the tests: the shape of a release note, and how a release is put together from the
// note files in changes/ (see changes/README.md).

export const KINDS = ["new", "opt-in", "changed", "fix"];
export const KIND_HEADINGS = { "new": "New", "opt-in": "New opt-in options", "changed": "Changed", "fix": "Fixed" };

const NOTE_KEYS = ["kind", "title", "summary", "docs", "setting", "enabledBy", "tour", "priority"];
/** A note without a priority comes after those with one. */
export const DEFAULT_PRIORITY = 100;
const isText = v => typeof v === "string" && v.trim() !== "";

/** What is wrong with a note, if anything. A note may carry a `priority`: lower is listed first, within its kind, across
 *  every release a player is shown at once, so a headline feature isn't buried under later fixes. */
export function noteErrors(note) {
    if (!note || typeof note !== "object" || Array.isArray(note)) return ["not an object"];
    const errors = [];
    for (const key of Object.keys(note))
        if (!NOTE_KEYS.includes(key)) errors.push(`unknown field "${key}"`);
    if (!KINDS.includes(note.kind)) errors.push(`"kind" must be one of ${KINDS.join(", ")}`);
    if (!isText(note.title)) errors.push(`"title" is required`);
    if (!isText(note.summary)) errors.push(`"summary" is required`);
    if (note.docs !== undefined && !(isText(note.docs) && note.docs.startsWith("https://"))) errors.push(`"docs" must be an https link`);
    if (note.setting !== undefined) {
        const { screen, reveal, ...rest } = note.setting ?? {};
        if (!isText(screen) || (reveal !== undefined && !isText(reveal)) || Object.keys(rest).length > 0)
            errors.push(`"setting" must be { "screen": "...", "reveal": "..." } (reveal is optional)`);
    }
    if (note.enabledBy !== undefined && !/^\w+Module\.\w+$/.test(note.enabledBy)) errors.push(`"enabledBy" must look like "SomeModule.setting"`);
    if (note.tour !== undefined && !isText(note.tour)) errors.push(`"tour" must be a tour id`);
    if (note.priority !== undefined && !Number.isFinite(note.priority)) errors.push(`"priority" must be a number`);
    return errors;
}

/** "1.2.3" as numbers, or undefined. */
export function parseVersion(version) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
    return m ? m.slice(1).map(Number) : undefined;
}

export function compareVersions(a, b) {
    const [x, y] = [parseVersion(a), parseVersion(b)];
    for (let i = 0; i < 3; i++)
        if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
}

/** `releases` (newest first) with `fragments` ({ file, note }) added to `version`'s entry, which is created if needed.
 *  No fragments gives an entry with no items: a release with nothing to announce. */
export function addRelease(releases, version, date, fragments) {
    for (const { file, note } of fragments) {
        const errors = noteErrors(note);
        if (errors.length) throw new Error(`${file}: ${errors.join("; ")}`);
    }
    // The priority is kept: it also orders this release's notes among the others a player is shown with them.
    const items = [...fragments]
        .sort((a, b) => (a.note.priority ?? DEFAULT_PRIORITY) - (b.note.priority ?? DEFAULT_PRIORITY) || a.file.localeCompare(b.file))
        .map(({ note }) => note);
    const existing = releases.find(r => r.version === version);
    const entry = { version, date, items: [...(existing?.items ?? []), ...items] };
    return [entry, ...releases.filter(r => r.version !== version)].sort((a, b) => compareVersions(b.version, a.version));
}

/** The notes of several releases (newest first) as one list, most important first: by kind (new, opt-in, changed, fix),
 *  then priority, then the newer release, then the order each release gave them. A src/changelog/releaseNotes.ts twin
 *  orders the game's update notice and What's New the same way. */
export function rankNotes(releases) {
    const kind = note => KINDS.indexOf(note.kind);
    return releases
        .flatMap((release, at) => release.items.map((note, index) => ({ note, at, index })))
        .sort((a, b) => kind(a.note) - kind(b.note)
            || (a.note.priority ?? DEFAULT_PRIORITY) - (b.note.priority ?? DEFAULT_PRIORITY)
            || a.at - b.at || a.index - b.index)
        .map(({ note }) => note);
}

/** Every release after `since` up to and including `version`, rolled into one for a GitHub release: dev moves a patch at a
 *  time, but a release from main carries all of them. With no `since`, just `version`. Undefined if `version` has no notes. */
export function rollUp(releases, version, since) {
    const release = releases.find(r => r.version === version);
    if (!release) return undefined;
    const included = since && parseVersion(since)
        ? releases.filter(r => compareVersions(r.version, version) <= 0 && compareVersions(r.version, since) > 0)
        : [release];
    return { version, date: release.date, versions: included.map(r => r.version), items: rankNotes(included) };
}

/** A release's notes as the body of its GitHub release. A roll-up of several says which versions it covers. */
export function releaseBody(release) {
    const versions = release.versions ?? [];
    const covers = versions.length > 1 ? `Everything from v${versions.at(-1)} to v${versions[0]}.\n\n` : "";
    if (!release.items.length) return `${covers}Fixes and maintenance.\n`;
    return covers + KINDS.flatMap(kind => {
        const items = release.items.filter(i => i.kind === kind);
        if (!items.length) return [];
        const lines = items.map(i => `- **${i.title}**: ${i.summary}${i.docs ? ` ([more](${i.docs}))` : ""}`);
        return [`## ${KIND_HEADINGS[kind]}\n\n${lines.join("\n")}\n`];
    }).join("\n");
}

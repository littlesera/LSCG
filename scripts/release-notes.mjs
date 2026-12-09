// Shared by the release scripts and the tests: the shape of a release note, and how a release is put together from the
// note files in changes/ (see changes/README.md).

export const KINDS = ["new", "opt-in", "changed", "fix"];
export const KIND_HEADINGS = { "new": "New", "opt-in": "New opt-in options", "changed": "Changed", "fix": "Fixed" };

const NOTE_KEYS = ["kind", "title", "summary", "docs", "setting", "enabledBy", "tour"];
const isText = v => typeof v === "string" && v.trim() !== "";

/** What is wrong with a note, if anything. `fragment` notes may also carry a `priority` (lower is listed first). */
export function noteErrors(note, fragment = false) {
    if (!note || typeof note !== "object" || Array.isArray(note)) return ["not an object"];
    const errors = [];
    const allowed = fragment ? [...NOTE_KEYS, "priority"] : NOTE_KEYS;
    for (const key of Object.keys(note))
        if (!allowed.includes(key)) errors.push(`unknown field "${key}"`);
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
        const errors = noteErrors(note, true);
        if (errors.length) throw new Error(`${file}: ${errors.join("; ")}`);
    }
    const items = [...fragments]
        .sort((a, b) => (a.note.priority ?? 100) - (b.note.priority ?? 100) || a.file.localeCompare(b.file))
        .map(({ note }) => Object.fromEntries(Object.entries(note).filter(([key]) => key !== "priority")));
    const existing = releases.find(r => r.version === version);
    const entry = { version, date, items: [...(existing?.items ?? []), ...items] };
    return [entry, ...releases.filter(r => r.version !== version)].sort((a, b) => compareVersions(b.version, a.version));
}

/** A release's notes as the body of its GitHub release. */
export function releaseBody(release) {
    if (!release.items.length) return "Fixes and maintenance.\n";
    return KINDS.flatMap(kind => {
        const items = release.items.filter(i => i.kind === kind);
        if (!items.length) return [];
        const lines = items.map(i => `- **${i.title}**: ${i.summary}${i.docs ? ` ([more](${i.docs}))` : ""}`);
        return [`## ${KIND_HEADINGS[kind]}\n\n${lines.join("\n")}\n`];
    }).join("\n");
}

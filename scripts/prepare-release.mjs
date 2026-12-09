// npm run release:prepare -- 1.2.3
// Collects the note files in changes/ into src/changelog/release-notes.json, bumps the version everywhere it is written,
// and deletes the note files. Nothing is committed: review the diff, then commit it.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addRelease, compareVersions, parseVersion } from "./release-notes.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOTES = "src/changelog/release-notes.json";

const read = file => readFileSync(join(root, file), "utf8");
/** Writes with the line endings the file already has. */
const write = (file, text) => {
    const crlf = read(file).includes("\r\n");
    writeFileSync(join(root, file), crlf ? text.replace(/\r?\n/g, "\r\n") : text.replace(/\r\n/g, "\n"));
};
const writeJson = (file, value, indent) => write(file, JSON.stringify(value, null, indent) + "\n");

const version = process.argv[2];
const pkg = JSON.parse(read("package.json"));
if (!parseVersion(version) || version.startsWith("v")) {
    console.error(`Give the version to release, e.g. npm run release:prepare -- 1.2.3 (now ${pkg.version})`);
    process.exit(1);
}
if (compareVersions(version, pkg.version) < 0) {
    console.error(`${version} is older than the current ${pkg.version}.`);
    process.exit(1);
}

const changes = join(root, "changes");
const files = existsSync(changes) ? readdirSync(changes).filter(f => f.endsWith(".json")).sort() : [];
const fragments = files.map(file => {
    try {
        return { file, note: JSON.parse(read(`changes/${file}`)) };
    } catch (error) {
        throw new Error(`changes/${file}: ${error.message}`);
    }
});

const now = new Date();
const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, "0")).join("-");
// Checks every note before anything is written.
const releases = addRelease(JSON.parse(read(NOTES)), version, date, fragments);

writeJson(NOTES, releases, 4);
write("package.json", read("package.json").replace(/("version":\s*")[^"]*(")/, `$1${version}$2`));
const lock = JSON.parse(read("package-lock.json"));
lock.version = version;
lock.packages[""].version = version;
writeJson("package-lock.json", lock, 2);
for (const loader of ["lscgLoader.user.js", "lscgLoader-dev.user.js"])
    write(loader, read(loader).replace(/^(\/\/ @version\s+)\S+/m, `$1${version}`));
for (const file of files) rmSync(join(changes, file));

console.log(`Prepared ${version} with ${fragments.length} new note(s).`);
if (!releases.find(r => r.version === version).items.length)
    console.log("It has nothing to announce: players will not see an update notice.");

try {
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    const bump = git("log", "-1", "--format=%H", `-G"version":`, "--", "package.json");
    const subjects = bump ? git("log", "--no-merges", "--format=- %s", `${bump}..HEAD`) : "";
    if (subjects) console.log(`\nCommits since the last version bump, in case a note is missing:\n${subjects}`);
} catch {
    // Not a git checkout.
}

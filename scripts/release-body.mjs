// node scripts/release-body.mjs 1.2.3 : prints that version's release notes as markdown, for its GitHub release.
import { readFileSync } from "node:fs";
import { releaseBody } from "./release-notes.mjs";

const version = process.argv[2];
const releases = JSON.parse(readFileSync(new URL("../src/changelog/release-notes.json", import.meta.url), "utf8"));
const release = releases.find(r => r.version === version);
if (!release) {
    console.error(`No release notes for ${version}: run npm run release:prepare -- ${version}`);
    process.exit(1);
}
process.stdout.write(releaseBody(release));

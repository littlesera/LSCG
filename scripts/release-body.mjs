// node scripts/release-body.mjs 1.2.3 [--since 1.2.0] : prints the release notes for a GitHub release, as markdown. With
// --since (the version of the last GitHub release), it covers every version after that one up to 1.2.3, not only 1.2.3:
// dev moves a patch at a time, and a release from main carries all of them.
import { readFileSync } from "node:fs";
import { parseVersion, releaseBody, rollUp } from "./release-notes.mjs";

const [version, flag, since] = process.argv.slice(2);
if (flag !== undefined && (flag !== "--since" || !parseVersion(since ?? ""))) {
    console.error("Usage: node scripts/release-body.mjs 1.2.3 [--since 1.2.0]");
    process.exit(1);
}
const releases = JSON.parse(readFileSync(new URL("../src/changelog/release-notes.json", import.meta.url), "utf8"));
const release = rollUp(releases, version, since?.replace(/^v/, ""));
if (!release) {
    console.error(`No release notes for ${version}: run npm run release:prepare -- ${version}`);
    process.exit(1);
}
process.stdout.write(releaseBody(release));

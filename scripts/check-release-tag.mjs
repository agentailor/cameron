// Fails unless a pushed tag is `v` + CAMERON_RELEASE (src/lib/version.ts), so the two can't drift.
// Plain Node, no dependencies:  node scripts/check-release-tag.mjs "$GITHUB_REF_NAME"
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The release constant out of version.ts's source (a TypeScript file plain Node can't import). */
export function releaseFromSource(source) {
  return /export const CAMERON_RELEASE\s*=\s*"([^"]+)"/.exec(source)?.[1] ?? null;
}

/** Why a tag is wrong, or null when it is `v` + the release. */
export function tagProblem(tag, release) {
  if (!release) return "src/lib/version.ts has no CAMERON_RELEASE.";
  if (tag === `v${release}`) return null;
  return `The tag is "${tag}" but CAMERON_RELEASE is "${release}": expected "v${release}". Bump src/lib/version.ts or push the matching tag.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tag = process.argv[2];
  if (!tag) {
    console.error("Usage: node scripts/check-release-tag.mjs <tag>");
    process.exit(2);
  }
  const source = readFileSync(new URL("../src/lib/version.ts", import.meta.url), "utf8");
  const problem = tagProblem(tag, releaseFromSource(source));
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log(`Tag ${tag} matches CAMERON_RELEASE.`);
}

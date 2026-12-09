/**
 * The release this code is. Hardcoded and bumped with each release; the release workflow fails
 * when the pushed tag isn't `v` + this (`scripts/check-release-tag.mjs`). Not `CAMERON_VERSION`:
 * that `.env` variable picks which image tag `compose.prebuilt.yaml` runs, which can be a commit.
 * Keep this file import-free: the sidebar (client), the health route and the release script read it.
 */
export const CAMERON_RELEASE = "11.0.1";

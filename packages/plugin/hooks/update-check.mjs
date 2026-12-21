/**
 * Dependency-free copy of `@repo-prism/shared/update-check` for the
 * session hook's cache-only update notice. Generated from
 * packages/shared/src/update-check.ts by `bun run gen:prompt-hook`
 * (packages/plugin); `tips.contract.test.ts` holds the two to the same
 * answers. Do not edit by hand: regenerate.
 */
// ../shared/src/update-check.ts
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join as join2 } from "node:path";

// ../shared/src/prism-home.ts
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
function prismHomeDir(env = process.env) {
  const override = env.PRISM_HOME?.trim();
  if (override) return override;
  if (useLocalPrismStore(env))
    return join(tmpdir(), `prism-test-home-${process.pid}`);
  return join(homedir(), ".prism");
}
function useLocalPrismStore(env = process.env) {
  if (env.VITEST === "true" && !env.PRISM_HOME?.trim()) return true;
  if (env.BUN_TEST === "1" && !env.PRISM_HOME?.trim()) return true;
  return false;
}
var PENDING_JOB_FILES = new Set(["jobs.json", "jobs.json.migrated"]);
var PENDING_DISPATCH_DIRS = new Set(["worktrees"]);

// ../shared/src/update-check.ts
var REGISTRY_URL = "https://registry.npmjs.org/@prismapp/mcp-server/latest";
var FETCH_MS = 2000;
var UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
var SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
function parseSemver(raw) {
  const match = SEMVER.exec(raw.trim());
  if (!match) return;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}
function compareIdentifiers(a, b) {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Number(a) - Number(b);
  if (an) return -1;
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}
function compareSemver(a, b) {
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return b.prerelease.length - a.prerelease.length;
  }
  const n = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < n; i++) {
    const left = a.prerelease[i];
    const right = b.prerelease[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const cmp = compareIdentifiers(left, right);
    if (cmp !== 0) return cmp;
  }
  return 0;
}
function compareVersions(a, b) {
  const zero = { major: 0, minor: 0, patch: 0, prerelease: [] };
  return Math.sign(
    compareSemver(parseSemver(a) ?? zero, parseSemver(b) ?? zero),
  );
}
function isNewerVersion(latest, current) {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  if (!a || !b) return false;
  return compareSemver(a, b) > 0;
}
function isLocalCheckout(entry) {
  if (!entry) return false;
  const normalized = entry.replaceAll("\\", "/");
  if (normalized.includes("/node_modules/")) return false;
  return (
    normalized.includes("/packages/mcp-server/") ||
    normalized.includes("/packages/cli/") ||
    normalized.endsWith("/src/bin.ts")
  );
}
function updateCachePath(env = process.env) {
  return join2(prismHomeDir(env), "update.json");
}
async function readCache(path) {
  let raw;
  try {
    raw = await readFile(path, "utf8");
  } catch (cause) {
    if (cause.code === "ENOENT") return;
    throw cause;
  }
  const parsed = JSON.parse(raw);
  if (
    typeof parsed.checkedAt !== "string" ||
    typeof parsed.latest !== "string"
  ) {
    return;
  }
  return { checkedAt: parsed.checkedAt, latest: parsed.latest };
}
async function fetchLatest(fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetchImpl(REGISTRY_URL, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`registry answered ${response.status}`);
    const body = await response.json();
    if (typeof body.version !== "string") {
      throw new Error("registry answer has no version");
    }
    return body.version;
  } finally {
    clearTimeout(timer);
  }
}
async function checkForUpdate(input) {
  if (input.env.PRISM_SKIP_SELF_UPDATE === "1") {
    return { kind: "skipped", reason: "disabled" };
  }
  if (isLocalCheckout(input.entry)) {
    return { kind: "skipped", reason: "local-checkout" };
  }
  const now = input.now ?? Date.now;
  const path = updateCachePath(input.env);
  const verdict = (latest, cached) =>
    isNewerVersion(latest, input.currentVersion)
      ? { kind: "available", latest, cached }
      : { kind: "current", latest, cached };
  try {
    const cache = await readCache(path);
    if (cache && now() - Date.parse(cache.checkedAt) < UPDATE_CHECK_TTL_MS) {
      return verdict(cache.latest, true);
    }
    const latest = await fetchLatest(input.fetchImpl ?? fetch);
    await mkdir(dirname(path), { recursive: true });
    const record = {
      ...readUpdateCache(input.env),
      checkedAt: new Date(now()).toISOString(),
      latest,
    };
    await writeFile(
      path,
      `${JSON.stringify(record)}
`,
      "utf8",
    );
    return verdict(latest, false);
  } catch (cause) {
    return {
      kind: "unknown",
      reason: cause instanceof Error ? cause.message : String(cause),
    };
  }
}
function updateNotice(outcome) {
  return outcome.kind === "available"
    ? `prism-mcp: update available (${outcome.latest}): run \`prism upgrade\`
`
    : undefined;
}
function readUpdateCache(env = process.env) {
  try {
    const raw = JSON.parse(readFileSync(updateCachePath(env), "utf8"));
    return raw &&
      typeof raw.checkedAt === "string" &&
      typeof raw.latest === "string"
      ? raw
      : undefined;
  } catch {
    return;
  }
}
function writeUpdateCache(cache, env) {
  const path = updateCachePath(env);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify(cache)}
`,
    "utf8",
  );
}
function upgradeLine(latest) {
  return `Prism ${latest} available — run \`/prism-upgrade\` (or \`prism upgrade\`)`;
}
function cachedUpdateNotice(current, per, env = process.env, now = Date.now) {
  if (env.PRISM_SKIP_SELF_UPDATE === "1") return;
  const cache = readUpdateCache(env);
  if (!cache || !isNewerVersion(cache.latest, current)) return;
  const day = new Date(now()).toISOString().slice(0, 10);
  if (
    per === "version"
      ? cache.announced === cache.latest
      : cache.cliNoticeDay === day
  )
    return;
  writeUpdateCache(
    per === "version"
      ? { ...cache, announced: cache.latest }
      : { ...cache, cliNoticeDay: day },
    env,
  );
  return upgradeLine(cache.latest);
}
function claimAutoUpgrade(current, env = process.env, now = Date.now) {
  const cache = readUpdateCache(env);
  if (!cache || !isNewerVersion(cache.latest, current)) return false;
  const day = new Date(now()).toISOString().slice(0, 10);
  if (cache.autoUpgradeDay === day) return false;
  writeUpdateCache({ ...cache, autoUpgradeDay: day }, env);
  return true;
}
export {
  upgradeLine,
  updateNotice,
  updateCachePath,
  readUpdateCache,
  parseSemver,
  isNewerVersion,
  isLocalCheckout,
  compareVersions,
  compareSemver,
  claimAutoUpgrade,
  checkForUpdate,
  cachedUpdateNotice,
  UPDATE_CHECK_TTL_MS,
};

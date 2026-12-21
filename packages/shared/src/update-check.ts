/**
 * Update notice (plan §2.3, M-102 §B5). The MCP server checks npm in the
 * background, cached for 24 h in `~/.prism/update.json`. It never blocks
 * startup and never re-launches the server. The session hook and the CLI
 * only read that cache (no network in a hook): "Prism X.Y.Z available".
 * Installing is `prism upgrade`, or the CLI's opt-in `autoUpgrade`
 * (ADR-0073); nothing here installs anything.
 *
 * A local checkout (the development build) is never checked: it is not an
 * installed release, so "newer on npm" means nothing for it.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { prismHomeDir } from "./prism-home.js";

const REGISTRY_URL = "https://registry.npmjs.org/@prismapp/mcp-server/latest";
const FETCH_MS = 2000;
export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;

type Semver = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
};

const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(raw: string): Semver | undefined {
  const match = SEMVER.exec(raw.trim());
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function compareIdentifiers(a: string, b: string): number {
  const an = /^\d+$/.test(a);
  const bn = /^\d+$/.test(b);
  if (an && bn) return Number(a) - Number(b);
  if (an) return -1;
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Semver 2.0.0 precedence: negative when a < b, 0 when equal, positive when a > b. */
export function compareSemver(a: Semver, b: Semver): number {
  for (const key of ["major", "minor", "patch"] as const) {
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

/**
 * Semver order of two version strings: -1, 0 or 1. An unparseable version
 * sorts as 0.0.0 (build ids always carry a package.json version).
 */
export function compareVersions(a: string, b: string): number {
  const zero: Semver = { major: 0, minor: 0, patch: 0, prerelease: [] };
  return Math.sign(
    compareSemver(parseSemver(a) ?? zero, parseSemver(b) ?? zero),
  );
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  if (!a || !b) return false;
  return compareSemver(a, b) > 0;
}

/** A checkout (development build), as opposed to an installed package. */
export function isLocalCheckout(entry: string | undefined): boolean {
  if (!entry) return false;
  const normalized = entry.replaceAll("\\", "/");
  if (normalized.includes("/node_modules/")) return false;
  return (
    normalized.includes("/packages/mcp-server/") ||
    normalized.includes("/packages/cli/") ||
    normalized.endsWith("/src/bin.ts")
  );
}

export type UpdateCache = {
  readonly checkedAt: string;
  readonly latest: string;
  /** The version the session hook last announced (once per version). */
  readonly announced?: string;
  /** Day (YYYY-MM-DD) the CLI last printed the notice. */
  readonly cliNoticeDay?: string;
  /** Day the CLI last started an opt-in background upgrade. */
  readonly autoUpgradeDay?: string;
};

export function updateCachePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(prismHomeDir(env), "update.json");
}

export type UpdateCheckOutcome =
  | { readonly kind: "skipped"; readonly reason: "local-checkout" | "disabled" }
  | {
      readonly kind: "current";
      readonly latest: string;
      readonly cached: boolean;
    }
  | {
      readonly kind: "available";
      readonly latest: string;
      readonly cached: boolean;
    }
  | { readonly kind: "unknown"; readonly reason: string };

export type UpdateCheckInput = {
  readonly currentVersion: string;
  readonly env: NodeJS.ProcessEnv;
  readonly entry?: string;
  readonly now?: () => number;
  readonly fetchImpl?: typeof fetch;
};

async function readCache(path: string): Promise<UpdateCache | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw cause;
  }
  const parsed = JSON.parse(raw) as Partial<UpdateCache>;
  if (
    typeof parsed.checkedAt !== "string" ||
    typeof parsed.latest !== "string"
  ) {
    return undefined;
  }
  return { checkedAt: parsed.checkedAt, latest: parsed.latest };
}

async function fetchLatest(fetchImpl: typeof fetch): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetchImpl(REGISTRY_URL, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`registry answered ${response.status}`);
    const body = (await response.json()) as { version?: unknown };
    if (typeof body.version !== "string") {
      throw new Error("registry answer has no version");
    }
    return body.version;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decide whether a newer release exists. Uses the cached answer when it is
 * younger than 24 h. Errors are returned as `unknown` with the reason, never
 * thrown, so the caller can log them.
 */
export async function checkForUpdate(
  input: UpdateCheckInput,
): Promise<UpdateCheckOutcome> {
  if (input.env.PRISM_SKIP_SELF_UPDATE === "1") {
    return { kind: "skipped", reason: "disabled" };
  }
  if (isLocalCheckout(input.entry)) {
    return { kind: "skipped", reason: "local-checkout" };
  }
  const now = input.now ?? Date.now;
  const path = updateCachePath(input.env);
  const verdict = (latest: string, cached: boolean): UpdateCheckOutcome =>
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
    // Keep the notice marks: a fresh check must not re-announce a version.
    const record: UpdateCache = {
      ...readUpdateCache(input.env),
      checkedAt: new Date(now()).toISOString(),
      latest,
    };
    await writeFile(path, `${JSON.stringify(record)}\n`, "utf8");
    return verdict(latest, false);
  } catch (cause) {
    return {
      kind: "unknown",
      reason: cause instanceof Error ? cause.message : String(cause),
    };
  }
}

export function updateNotice(outcome: UpdateCheckOutcome): string | undefined {
  return outcome.kind === "available"
    ? `prism-mcp: update available (${outcome.latest}): run \`prism upgrade\`\n`
    : undefined;
}

/** The cached check with its notice marks, or undefined (never fetches). */
export function readUpdateCache(
  env: NodeJS.ProcessEnv = process.env,
): UpdateCache | undefined {
  try {
    const raw = JSON.parse(
      readFileSync(updateCachePath(env), "utf8"),
    ) as Partial<UpdateCache> | null;
    return raw &&
      typeof raw.checkedAt === "string" &&
      typeof raw.latest === "string"
      ? (raw as UpdateCache)
      : undefined;
  } catch {
    return undefined; // no cache or a torn one: nothing to announce
  }
}

function writeUpdateCache(cache: UpdateCache, env: NodeJS.ProcessEnv): void {
  const path = updateCachePath(env);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(cache)}\n`, "utf8");
}

/** The one line every surface shows. */
export function upgradeLine(latest: string): string {
  return `Prism ${latest} available — run \`/prism-upgrade\` (or \`prism upgrade\`)`;
}

/**
 * Cache-only notice: the line when the cache names a newer version than
 * `current`, at most once per version (`per: "version"`, the session hook)
 * or once a day (`per: "day"`, the CLI). Marks the cache when it answers.
 */
export function cachedUpdateNotice(
  current: string,
  per: "version" | "day",
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
): string | undefined {
  if (env.PRISM_SKIP_SELF_UPDATE === "1") return undefined;
  const cache = readUpdateCache(env);
  if (!cache || !isNewerVersion(cache.latest, current)) return undefined;
  const day = new Date(now()).toISOString().slice(0, 10);
  if (
    per === "version"
      ? cache.announced === cache.latest
      : cache.cliNoticeDay === day
  )
    return undefined;
  writeUpdateCache(
    per === "version"
      ? { ...cache, announced: cache.latest }
      : { ...cache, cliNoticeDay: day },
    env,
  );
  return upgradeLine(cache.latest);
}

/**
 * True once a day when the cache names a newer version: the CLI's opt-in
 * auto-upgrade (ADR-0073) may start. Marks the day when it answers true.
 */
export function claimAutoUpgrade(
  current: string,
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
): boolean {
  const cache = readUpdateCache(env);
  if (!cache || !isNewerVersion(cache.latest, current)) return false;
  const day = new Date(now()).toISOString().slice(0, 10);
  if (cache.autoUpgradeDay === day) return false;
  writeUpdateCache({ ...cache, autoUpgradeDay: day }, env);
  return true;
}

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cachedUpdateNotice,
  checkForUpdate,
  claimAutoUpgrade,
  compareVersions,
  isLocalCheckout,
  isNewerVersion,
  UPDATE_CHECK_TTL_MS,
  updateNotice,
} from "./update-check.js";

const INSTALLED = "/usr/lib/node_modules/@repo-prism/mcp-server/dist/bin.js";

function home(): NodeJS.ProcessEnv {
  return { PRISM_HOME: mkdtempSync(join(tmpdir(), "prism-update-")) };
}

function registry(version: string, calls: { n: number }): typeof fetch {
  return (async () => {
    calls.n += 1;
    return new Response(JSON.stringify({ version }), { status: 200 });
  }) as typeof fetch;
}

describe("semver precedence", () => {
  it.each([
    ["2.0.1", "2.0.0", true],
    ["2.0.0", "2.0.0", false],
    ["2.0.0", "2.0.0-rc.1", true],
    ["2.0.0-rc.2", "2.0.0-rc.1", true],
    ["2.0.0-rc.10", "2.0.0-rc.9", true],
    ["2.0.0-beta", "2.0.0-alpha.1", true],
    ["2.0.0-alpha", "2.0.0-alpha.1", false],
    ["1.9.9", "2.0.0", false],
    ["not-a-version", "2.0.0", false],
  ])("%s newer than %s: %s", (latest, current, expected) => {
    expect(isNewerVersion(latest, current)).toBe(expected);
  });
});

describe("checkForUpdate", () => {
  it("never checks a local checkout", async () => {
    const calls = { n: 0 };
    const outcome = await checkForUpdate({
      currentVersion: "2.0.0",
      env: home(),
      entry: "/Users/me/Prism/packages/mcp-server/dist/bin.js",
      fetchImpl: registry("9.0.0", calls),
    });
    expect(outcome).toEqual({ kind: "skipped", reason: "local-checkout" });
    expect(calls.n).toBe(0);
    expect(isLocalCheckout(INSTALLED)).toBe(false);
  });

  it("reports an available update and caches the answer for 24 h", async () => {
    const env = home();
    const calls = { n: 0 };
    let now = Date.parse("2026-10-14T00:00:00Z");
    const input = {
      currentVersion: "2.0.0",
      env,
      entry: INSTALLED,
      now: () => now,
      fetchImpl: registry("2.1.0", calls),
    };
    const first = await checkForUpdate(input);
    expect(first).toEqual({
      kind: "available",
      latest: "2.1.0",
      cached: false,
    });
    expect(updateNotice(first)).toContain("run `prism upgrade`");
    now += UPDATE_CHECK_TTL_MS - 1;
    expect(await checkForUpdate(input)).toMatchObject({ cached: true });
    expect(calls.n).toBe(1);
    now += 2;
    await checkForUpdate(input);
    expect(calls.n).toBe(2);
    const cache = JSON.parse(
      readFileSync(join(env.PRISM_HOME!, "update.json"), "utf8"),
    );
    expect(cache.latest).toBe("2.1.0");
  });

  it("returns unknown with a reason when offline, and prints nothing", async () => {
    const outcome = await checkForUpdate({
      currentVersion: "2.0.0",
      env: home(),
      entry: INSTALLED,
      fetchImpl: (async () => {
        throw new Error("getaddrinfo ENOTFOUND registry.npmjs.org");
      }) as typeof fetch,
    });
    expect(outcome).toEqual({
      kind: "unknown",
      reason: "getaddrinfo ENOTFOUND registry.npmjs.org",
    });
    expect(updateNotice(outcome)).toBeUndefined();
  });

  it("reports a corrupt cache as unknown instead of hiding it", async () => {
    const env = home();
    writeFileSync(join(env.PRISM_HOME!, "update.json"), "{not json");
    const outcome = await checkForUpdate({
      currentVersion: "2.0.0",
      env,
      entry: INSTALLED,
      fetchImpl: registry("2.0.0", { n: 0 }),
    });
    expect(outcome.kind).toBe("unknown");
  });

  it("is disabled by PRISM_SKIP_SELF_UPDATE=1", async () => {
    const outcome = await checkForUpdate({
      currentVersion: "2.0.0",
      env: { ...home(), PRISM_SKIP_SELF_UPDATE: "1" },
      entry: INSTALLED,
    });
    expect(outcome).toEqual({ kind: "skipped", reason: "disabled" });
  });
});

describe("cache-only notice (M-102 §B5)", () => {
  it("says the line once per version for the hook, once a day for the CLI", () => {
    const env = home();
    writeFileSync(
      join(env.PRISM_HOME as string, "update.json"),
      JSON.stringify({
        checkedAt: "2026-12-20T00:00:00.000Z",
        latest: "2.1.0",
      }),
    );
    const day = () => Date.parse("2026-12-20T10:00:00Z");
    expect(cachedUpdateNotice("2.1.0", "version", env, day)).toBeUndefined();
    expect(cachedUpdateNotice("2.0.3", "version", env, day)).toBe(
      "Prism 2.1.0 available — run `/prism-upgrade` (or `prism upgrade`)",
    );
    expect(cachedUpdateNotice("2.0.3", "version", env, day)).toBeUndefined();
    expect(cachedUpdateNotice("2.0.3", "day", env, day)).toBeDefined();
    expect(cachedUpdateNotice("2.0.3", "day", env, day)).toBeUndefined();
    const tomorrow = () => Date.parse("2026-12-21T10:00:00Z");
    expect(cachedUpdateNotice("2.0.3", "day", env, tomorrow)).toBeDefined();
    expect(claimAutoUpgrade("2.0.3", env, day)).toBe(true);
    expect(claimAutoUpgrade("2.0.3", env, day)).toBe(false);
    expect(claimAutoUpgrade("2.1.0", env, tomorrow)).toBe(false);
  });

  it("a fresh check keeps the marks, so a version is not announced twice", async () => {
    const env = home();
    const path = join(env.PRISM_HOME as string, "update.json");
    writeFileSync(
      path,
      JSON.stringify({
        checkedAt: "2020-01-01T00:00:00.000Z",
        latest: "2.1.0",
        announced: "2.1.0",
      }),
    );
    await checkForUpdate({
      currentVersion: "2.0.0",
      env,
      entry: INSTALLED,
      fetchImpl: registry("2.1.0", { n: 0 }),
    });
    expect(JSON.parse(readFileSync(path, "utf8")).announced).toBe("2.1.0");
    expect(compareVersions("2.0.0", "1.9.9")).toBe(1);
  });
});

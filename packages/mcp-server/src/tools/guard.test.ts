import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismWorkspace } from "@repo-prism/core";
import { writeLastPrepareChange } from "@repo-prism/core/prepare-history";
import {
  EMPTY_WORK_ORDER,
  ok,
  type GuardSession,
  type PrepareChange,
} from "@repo-prism/shared";
import { afterEach, describe, expect, it } from "vitest";
import { guardSession } from "./guard.js";

const homes: string[] = [];
afterEach(() => {
  for (const dir of homes.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const prep: PrepareChange = {
  pack: {
    task: "cache fetchUser",
    files: [
      {
        path: "src/fetchUser.ts",
        symbols: [],
        signatures: [],
        why: [],
        tokenWeight: 1,
        confidence: "high",
        provenance: "heuristic",
      },
    ],
    tokenEstimate: 1,
    tests: [],
    truncated: false,
    totalCount: 1,
  },
  reuse: [],
  conventions: [],
  order: EMPTY_WORK_ORDER,
  workingSet: null,
  generatedAt: new Date().toISOString(),
  indexIndexedAt: new Date().toISOString(),
  reuseProvenance: "heuristic",
  conventionsProvenance: "unavailable",
  ambiguous: null,
};

const session: GuardSession = {
  generatedAt: new Date().toISOString(),
  files: [],
  excludedPreExisting: [],
  sessionPaths: ["src/fetchUser.ts", "src/other.ts"],
  totalDirty: 2,
  truncated: false,
  findings: [],
};

describe("guard_session: plan vs finish (M-108 C4)", () => {
  it("lists acceptance points, files outside the pack, and NOT PROVEN for a point without evidence", async () => {
    const home = mkdtempSync(join(tmpdir(), "prism-guard-plan-"));
    homes.push(home);
    const env = { PRISM_HOME: home };
    await writeLastPrepareChange("/repo", prep, env, [
      "hits are cached",
      "misses fetch",
    ]);
    const workspace = {
      guardSession: async () => ok(session),
    } as unknown as PrismWorkspace;
    const result = await guardSession.call(
      { workspace, workspaceRoot: "/repo", env },
      { evidence: ["fetchUser.test.ts > cached passes"] },
    );
    expect(result.ok).toBe(true);
    const plan = (result.ok ? (result.value as GuardSession) : null)?.plan;
    expect(plan?.acceptance.map((a) => a.status)).toEqual([
      "evidenced",
      "missing",
    ]);
    expect(plan?.outsidePack).toEqual(["src/other.ts"]);
    expect(plan?.verdict).toBe("not_proven");
    expect(plan?.proof).toMatch(/acceptance point 2/);
  });

  it("no acceptance points, no plan", async () => {
    const home = mkdtempSync(join(tmpdir(), "prism-guard-plan-"));
    homes.push(home);
    const env = { PRISM_HOME: home };
    await writeLastPrepareChange("/repo", prep, env);
    const workspace = {
      guardSession: async () => ok(session),
    } as unknown as PrismWorkspace;
    const result = await guardSession.call(
      { workspace, workspaceRoot: "/repo", env },
      {},
    );
    expect(result.ok && "plan" in (result.value as object)).toBe(false);
  });
});

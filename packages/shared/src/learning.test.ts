import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addLearnedFacts,
  readLensStore,
  recordLensMisses,
  removeLens,
  addCustomLens,
} from "./lens-store.js";
import type { LensMiss } from "./lenses.js";
import { PROTECTED_TOOL_NAMES, unusedTools } from "./tool-names.js";
import { loadUserConfigSync, setDisabledTools } from "./user-config.js";

function fresh() {
  const home = mkdtempSync(join(tmpdir(), "prism-m105-home-"));
  const root = mkdtempSync(join(tmpdir(), "prism-m105-repo-"));
  return { env: { PRISM_HOME: home } as NodeJS.ProcessEnv, root };
}

const miss: LensMiss = {
  commit: "abcdef123456",
  kind: "fix",
  subject: "fix: x",
  path: "a.ts",
  lenses: ["qa"],
  receiptId: "r1",
  at: "2026-12-01T00:00:00+00:00",
};

describe("lens store misses and learned facts (M-105)", () => {
  it("records a miss once, keeps it through other writes, and stores the scan mark", async () => {
    const { env, root } = fresh();
    expect(await recordLensMisses(root, [miss, miss], "h1", env)).toHaveLength(
      1,
    );
    expect(await recordLensMisses(root, [miss], "h2", env)).toEqual([]);
    await addCustomLens(
      root,
      {
        name: "perf",
        role: "r",
        focus: "f",
        checklist: ["c"],
        evidence: ["blast"],
      },
      env,
    );
    await removeLens(root, "perf", env);
    const store = await readLensStore(root, env);
    expect(store.misses).toEqual([miss]);
    expect(store.learnedThrough).toBe("h2");
  });

  it("adds learned facts for known lenses only, without duplicates", async () => {
    const { env, root } = fresh();
    const facts = [
      { lens: "qa", text: "Add a test for the empty case", source: "a.ts" },
      { lens: "qa", text: "Add a test for the empty case" },
      { lens: "nope", text: "dropped" },
    ];
    expect(await addLearnedFacts(root, facts, env)).toHaveLength(1);
    expect(await addLearnedFacts(root, facts, env)).toEqual([]);
    const store = await readLensStore(root, env);
    expect(store.facts).toMatchObject([
      { lens: "qa", origin: "learned", source: "a.ts" },
    ]);
  });
});

describe("unusedTools (M-105)", () => {
  const now = Date.parse("2026-12-20T00:00:00Z");
  const day = 86_400_000;
  const at = (ms: number) => new Date(ms).toISOString();

  it("is empty until usage has been recorded here for 30 days", () => {
    const lines = [
      { event: "tool.graph", ts: at(now - 2 * day), workspace: "/r" },
    ];
    expect(unusedTools(lines, "/r", now)).toEqual([]);
  });

  it("lists default tools not called here in 30 days, never protected ones", () => {
    const lines = [
      { event: "tool.prepare_change", ts: at(now - 40 * day), workspace: "/r" },
      { event: "tool.habits", ts: at(now - 1 * day), workspace: "/r" },
      {
        event: "tool.knowledge_graph",
        ts: at(now - 35 * day),
        workspace: "/r",
      },
      { event: "tool.safe_delete", ts: at(now - 1 * day), workspace: "/other" },
      { event: "hook.prompt", ts: at(now - 1 * day), workspace: "/r" },
    ];
    const unused = unusedTools(lines, "/r", now);
    expect(unused).toContain("knowledge_graph");
    expect(unused).toContain("safe_delete");
    expect(unused).not.toContain("habits");
    for (const name of PROTECTED_TOOL_NAMES) expect(unused).not.toContain(name);
  });
});

describe("setDisabledTools (M-105)", () => {
  it("writes disabledTools and keeps the other keys", () => {
    const { env } = fresh();
    setDisabledTools(["knowledge_graph", "habits", "habits"], env);
    expect(loadUserConfigSync(env)).toEqual({
      ok: true,
      value: { disabledTools: ["habits", "knowledge_graph"] },
    });
    const path = join(env.PRISM_HOME!, "config.json");
    expect(JSON.parse(readFileSync(path, "utf8")).disabledTools).toHaveLength(
      2,
    );
  });
});

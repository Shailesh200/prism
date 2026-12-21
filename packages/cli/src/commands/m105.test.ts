import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readLensStore } from "@repo-prism/shared/lens-store";
import { run } from "../program.js";
import {
  benchCommand,
  buildBenchPlan,
  parseHostResult,
  renderBenchTable,
  SESSION_TOKENS_ESTIMATE,
} from "./bench.js";
import { unusedToolChecks } from "./doctor.js";
import {
  lensForComment,
  parseReviewComments,
  repeatedComments,
} from "./review-comments.js";

const dirs: string[] = [];
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "prism-m105-cli-"));
  dirs.push(dir);
  Object.assign(process.env, {
    HOME: dir,
    PRISM_HOME: join(dir, ".prism"),
    PRISM_DAEMON: "0",
  });
  return dir;
}

async function prism(argv: string[], cwd = process.env.HOME!) {
  let out = "";
  let err = "";
  const code = await run(argv, {
    cwd,
    env: process.env,
    isTty: false,
    writer: { out: (t) => (out += t), err: (t) => (err += t) },
  });
  return { code, out, err };
}

describe("prism tools (M-105)", () => {
  it("disables and enables a tool, and refuses a protected or unknown one", async () => {
    home();
    expect((await prism(["tools", "disable", "knowledge_graph"])).code).toBe(0);
    const listed = await prism(["tools", "list", "--json"]);
    const rows = JSON.parse(listed.out).data.tools as {
      name: string;
      state: string;
    }[];
    expect(rows.find((r) => r.name === "knowledge_graph")?.state).toBe("off");
    const refused = await prism(["tools", "disable", "prepare_change"]);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("stay on");
    expect((await prism(["tools", "disable", "nope"])).code).not.toBe(0);
    expect((await prism(["tools", "enable", "knowledge_graph"])).code).toBe(0);
    const again = JSON.parse((await prism(["tools", "--json"])).out).data
      .tools as {
      name: string;
      state: string;
    }[];
    expect(again.every((r) => r.state === "on")).toBe(true);
  });

  it("doctor suggests tools unused here for 30 days, and skips disabled ones", () => {
    const dir = home();
    const now = Date.parse("2026-12-20T00:00:00Z");
    const line = (event: string, days: number) =>
      JSON.stringify({
        ts: new Date(now - days * 86_400_000).toISOString(),
        pid: 1,
        event,
        outcome: "ok",
        workspace: "/r",
      });
    mkdirSync(join(dir, ".prism"), { recursive: true });
    writeFileSync(
      join(dir, ".prism", "events.jsonl"),
      `${[line("tool.prepare_change", 45), line("tool.habits", 1)].join("\n")}\n`,
    );
    writeFileSync(
      join(dir, ".prism", "config.json"),
      JSON.stringify({ disabledTools: ["knowledge_graph"] }),
    );
    const [check] = unusedToolChecks("/r", process.env, now);
    expect(check?.detail).toContain("safe_delete");
    expect(check?.detail).not.toContain("habits");
    expect(check?.detail).not.toContain("knowledge_graph");
    expect(unusedToolChecks("/elsewhere", process.env, now)).toEqual([]);
  });
});

describe("prism review-comments import (M-105)", () => {
  const comments = [
    { body: "Please add a test for the empty input case", path: "src/a.ts" },
    {
      body: "please add a test for the empty input case here too",
      path: "src/b.ts",
    },
    { body: "Avoid this import across package boundaries", path: "src/c.ts" },
    {
      body: "This import crosses package boundaries, avoid it",
      path: "src/d.ts",
    },
    { body: "nit: rename `x` to something clearer" },
  ];

  it("groups repeated comments and routes them to a lens", () => {
    expect(lensForComment("add a test")).toBe("qa");
    expect(lensForComment("this import crosses a package")).toBe("architect");
    expect(lensForComment("rename this")).toBe("dev");
    const repeated = repeatedComments(comments);
    expect(repeated.map((r) => [r.lens, r.count])).toEqual([
      ["qa", 2],
      ["architect", 2],
    ]);
    expect(repeated[0]?.source).toBe("src/a.ts");
  });

  it("reads gh api pages printed back to back", () => {
    const text = `${JSON.stringify(comments.slice(0, 2))}\n${JSON.stringify(comments.slice(2))}`;
    expect(parseReviewComments(text)).toHaveLength(5);
  });

  it("imports a file into lens facts", async () => {
    const dir = home();
    const file = join(dir, "comments.json");
    writeFileSync(file, JSON.stringify(comments));
    const result = await prism(
      ["review-comments", "import", file, "--json"],
      dir,
    );
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out).data.added).toBe(2);
    const store = await readLensStore(dir);
    expect(store.facts.map((f) => f.lens).sort()).toEqual(["architect", "qa"]);
    expect((await prism(["review-comments", "nope"], dir)).code).not.toBe(0);
  });
});

describe("prism bench setup, non-model parts (M-105)", () => {
  it("plans tasks × arms with an estimate and a results path", () => {
    const plan = buildBenchPlan({
      root: "/repo",
      hub: "src/core.ts",
      now: new Date("2026-12-20T10:00:00Z"),
      env: { PRISM_HOME: "/h" },
    });
    expect(plan.sessions).toBe(6);
    expect(plan.estimate.tokens).toBe(6 * SESSION_TOKENS_ESTIMATE);
    expect(plan.tasks.some((t) => t.prompt.includes("src/core.ts"))).toBe(true);
    // Either separator: the path is built with node:path (backslashes on Windows).
    expect(plan.out).toMatch(
      /^[\\/]h[\\/]workspaces[\\/].+[\\/]bench[\\/]2026-12-20T10-00-00-000Z\.json$/,
    );
  });

  it("runs the baseline without MCP servers or Prism hooks", () => {
    const baseline = benchCommand("baseline", "q");
    expect(baseline.argv).toContain("--strict-mcp-config");
    expect(baseline.env.PRISM_HOOKS).toBe("0");
    const current = benchCommand("current", "q");
    expect(current.argv).not.toContain("--strict-mcp-config");
    expect(current.env).toEqual({});
    expect(current.argv.at(-1)).toBe("q");
  });

  it("reads tokens from the host JSON and renders before/after", () => {
    const parsed = parseHostResult(
      JSON.stringify({
        num_turns: 3,
        total_cost_usd: 0.1,
        modelUsage: {
          m: {
            inputTokens: 10,
            outputTokens: 5,
            cacheReadInputTokens: 100,
            cacheCreationInputTokens: 1,
          },
        },
      }),
    );
    expect(parsed).toEqual({ ok: true, tokens: 116, costUsd: 0.1, turns: 3 });
    expect(parseHostResult("killed").ok).toBe(false);
    const table = renderBenchTable([
      {
        task: "orient",
        arm: "baseline",
        ok: true,
        tokens: 200,
        costUsd: 0.2,
        durationMs: 3000,
        turns: 2,
      },
      {
        task: "orient",
        arm: "current",
        ok: true,
        tokens: 100,
        costUsd: 0.1,
        durationMs: 2000,
        turns: 1,
      },
    ]);
    expect(table).toContain("orient");
    expect(table).toMatch(/Total\s+200\s+100\s+3s\s+2s/);
    expect(table).toContain("0.50×");
  });
});

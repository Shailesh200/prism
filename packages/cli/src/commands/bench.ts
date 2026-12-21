/**
 * `prism bench setup` (M-105 E2): does this repository's AI setup help? Runs a
 * few seeded, read-only questions in a throwaway clone with the current setup
 * and with a baseline (no Prism MCP server, Prism hooks off), and prints a
 * before/after table of tokens, cost and time.
 *
 * The M-098 A/B harness (`scripts/bench/agent-ab.ts`) is a dev script bound to
 * public task repos and isolated homes, and is not shipped with the CLI, so
 * this is the minimal runner it describes: `claude -p --output-format json`
 * per task and arm, usage read from that JSON. It costs model tokens, so it
 * prints an estimate and runs only with `--yes` or an interactive "y".
 * `--dry-run` prints the plan and calls no model.
 *
 * Results: `~/.prism/workspaces/<key>/bench/<timestamp>.json`.
 */

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  err,
  isTestPath,
  ok,
  PrismErrorCode,
  prismError,
} from "@repo-prism/shared";
import { workspacePrismDir } from "@repo-prism/shared/prism-home";
import type { CommandHandler } from "../runtime.js";
import { wrap } from "../table.js";

/** Per-session estimate: Claude Code medians in docs/benchmarks/2.x.md. */
export const SESSION_TOKENS_ESTIMATE = 230_000;
export const SESSION_USD_ESTIMATE = 0.25;
const SESSION_TIMEOUT_MS = 5 * 60_000;

export const BENCH_ARMS = ["baseline", "current"] as const;
export type BenchArm = (typeof BENCH_ARMS)[number];

/** Read-only questions any repository can answer. `{hub}` is its most imported file. */
const BENCH_TASKS = [
  {
    id: "orient",
    prompt:
      "In at most five sentences: what does this repository do, and which folder holds its main logic? Do not edit any file.",
  },
  {
    id: "impact",
    prompt:
      "Which files would need to change if the exported functions of {hub} changed their signatures? List paths only. Do not edit any file.",
  },
  {
    id: "tests",
    prompt:
      "Give the exact command, from the repository root, that runs the tests covering {hub}. Do not edit any file.",
  },
] as const;

/** Setup files a clone would miss when they are not committed. */
const SETUP_FILES = [".claude", ".mcp.json", "CLAUDE.md", "AGENTS.md"];

export type BenchPlan = {
  readonly root: string;
  readonly hub: string;
  readonly copyDir: string;
  readonly out: string;
  readonly tasks: readonly { readonly id: string; readonly prompt: string }[];
  readonly arms: readonly BenchArm[];
  readonly sessions: number;
  readonly estimate: { readonly tokens: number; readonly usd: number };
};

export function buildBenchPlan(input: {
  readonly root: string;
  readonly hub: string;
  readonly now: Date;
  readonly env?: NodeJS.ProcessEnv;
}): BenchPlan {
  const stamp = input.now.toISOString().replace(/[:.]/g, "-");
  const tasks = BENCH_TASKS.map((task) => ({
    id: task.id,
    prompt: task.prompt.replace("{hub}", input.hub),
  }));
  const sessions = tasks.length * BENCH_ARMS.length;
  return {
    root: input.root,
    hub: input.hub,
    copyDir: join(tmpdir(), `prism-bench-${stamp}`),
    out: join(
      workspacePrismDir(input.root, input.env),
      "bench",
      `${stamp}.json`,
    ),
    tasks,
    arms: BENCH_ARMS,
    sessions,
    estimate: {
      tokens: sessions * SESSION_TOKENS_ESTIMATE,
      usd: Math.round(sessions * SESSION_USD_ESTIMATE * 100) / 100,
    },
  };
}

/** The host command for one session. Baseline: no MCP servers, Prism hooks off. */
export function benchCommand(
  arm: BenchArm,
  prompt: string,
): { readonly argv: string[]; readonly env: Record<string, string> } {
  return {
    argv: [
      "-p",
      "--output-format",
      "json",
      "--permission-mode",
      "plan",
      ...(arm === "baseline" ? ["--strict-mcp-config"] : []),
      "--",
      prompt,
    ],
    env:
      arm === "baseline"
        ? { PRISM_HOOKS: "0", PRISM_AUTOPREPARE: "0", PRISM_DAEMON: "0" }
        : {},
  };
}

export type BenchSession = {
  readonly task: string;
  readonly arm: BenchArm;
  readonly ok: boolean;
  readonly tokens: number;
  readonly costUsd: number | null;
  readonly durationMs: number;
  readonly turns: number | null;
  readonly error?: string;
};

/** Tokens, cost and turns from `claude -p --output-format json`. */
export function parseHostResult(
  stdout: string,
): Omit<BenchSession, "task" | "arm" | "durationMs"> {
  try {
    const parsed = JSON.parse(stdout) as {
      is_error?: boolean;
      num_turns?: number;
      total_cost_usd?: number;
      usage?: Record<string, number | undefined>;
      modelUsage?: Record<string, Record<string, number | undefined>>;
    };
    // `modelUsage` covers the whole session (subagents too); `usage` only the last turn.
    const models = Object.values(parsed.modelUsage ?? {});
    const tokens =
      models.length > 0
        ? models.reduce(
            (sum, m) =>
              sum +
              (m.inputTokens ?? 0) +
              (m.outputTokens ?? 0) +
              (m.cacheReadInputTokens ?? 0) +
              (m.cacheCreationInputTokens ?? 0),
            0,
          )
        : (parsed.usage?.input_tokens ?? 0) +
          (parsed.usage?.output_tokens ?? 0) +
          (parsed.usage?.cache_read_input_tokens ?? 0) +
          (parsed.usage?.cache_creation_input_tokens ?? 0);
    return {
      ok: parsed.is_error !== true,
      tokens,
      costUsd:
        typeof parsed.total_cost_usd === "number"
          ? parsed.total_cost_usd
          : null,
      turns: typeof parsed.num_turns === "number" ? parsed.num_turns : null,
    };
  } catch {
    return {
      ok: false,
      tokens: 0,
      costUsd: null,
      turns: null,
      error: "no JSON result",
    };
  }
}

export type BenchTotals = Record<
  BenchArm,
  { tokens: number; costUsd: number; durationMs: number; failed: number }
>;

export function benchTotals(sessions: readonly BenchSession[]): BenchTotals {
  const totals = Object.fromEntries(
    BENCH_ARMS.map((arm) => [
      arm,
      { tokens: 0, costUsd: 0, durationMs: 0, failed: 0 },
    ]),
  ) as BenchTotals;
  for (const s of sessions) {
    const t = totals[s.arm];
    t.tokens += s.tokens;
    t.costUsd += s.costUsd ?? 0;
    t.durationMs += s.durationMs;
    if (!s.ok) t.failed += 1;
  }
  return totals;
}

/** The before (baseline) / after (current setup) table. */
export function renderBenchTable(sessions: readonly BenchSession[]): string {
  const cell = (task: string, arm: BenchArm) =>
    sessions.find((s) => s.task === task && s.arm === arm);
  const tokens = (s?: { tokens: number; ok?: boolean }) =>
    s ? `${s.tokens.toLocaleString("en-US")}${s.ok === false ? "!" : ""}` : "-";
  const secs = (ms?: number) =>
    ms === undefined ? "-" : `${Math.round(ms / 1000)}s`;
  const rows = [
    ["Task", "Tokens before", "Tokens after", "Time before", "Time after"],
    ...[...new Set(sessions.map((s) => s.task))].map((task) => [
      task,
      tokens(cell(task, "baseline")),
      tokens(cell(task, "current")),
      secs(cell(task, "baseline")?.durationMs),
      secs(cell(task, "current")?.durationMs),
    ]),
  ];
  const totals = benchTotals(sessions);
  rows.push([
    "Total",
    tokens(totals.baseline),
    tokens(totals.current),
    secs(totals.baseline.durationMs),
    secs(totals.current.durationMs),
  ]);
  const widths = rows[0]!.map((_, i) =>
    Math.max(...rows.map((row) => row[i]!.length)),
  );
  const lines = rows.map((row) =>
    row
      .map((text, i) => text.padEnd(widths[i]!))
      .join("  ")
      .trimEnd(),
  );
  const ratio =
    totals.baseline.tokens > 0
      ? (totals.current.tokens / totals.baseline.tokens).toFixed(2)
      : "-";
  return [
    ...lines,
    "",
    `Before = no Prism MCP server, Prism hooks off. After = your current setup. Tokens after / before: ${ratio}×. "!" = the session failed.`,
  ].join("\n");
}

function renderPlan(plan: BenchPlan): string {
  const width = 80;
  const command = (arm: (typeof plan.arms)[number], prompt: string): string => {
    const { env, argv } = benchCommand(arm, prompt);
    const vars = Object.entries(env).map(([k, v]) => `${k}=${v}`);
    return [...vars, "claude", ...argv.slice(0, -1), '"<question>"'].join(" ");
  };
  return [
    ...wrap(
      `Plan: ${plan.tasks.length} tasks × ${plan.arms.length} arms (${plan.arms.join(", ")}) = ${plan.sessions} claude -p sessions`,
      width,
    ),
    ...wrap(
      `Estimate: about ${plan.estimate.tokens.toLocaleString("en-US")} tokens, about $${plan.estimate.usd.toFixed(2)} (2.x benchmark medians)`,
      width,
    ),
    "Copy: git clone of",
    `  ${plan.root}`,
    "into",
    `  ${plan.copyDir}`,
    `Results: ${plan.out}`,
    "",
    "Questions:",
    ...plan.tasks.flatMap((task) =>
      wrap(`${task.id}: ${task.prompt}`, width, "  "),
    ),
    "",
    "Each question runs once per arm:",
    ...plan.arms.flatMap((arm) => [
      `  ${arm}:`,
      ...wrap(command(arm, plan.tasks[0]?.prompt ?? ""), width, "    "),
    ]),
  ].join("\n");
}

/** The most imported non-test file, so the questions name real code. */
function hubFile(edges: readonly { readonly to: string }[]): string | null {
  const counts = new Map<string, number>();
  for (const edge of edges) {
    const to = edge.to.replace(/^file:/, "");
    if (isTestPath(to)) continue;
    counts.set(to, (counts.get(to) ?? 0) + 1);
  }
  return (
    [...counts].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0]?.[0] ?? null
  );
}

function runSession(
  dir: string,
  arm: BenchArm,
  task: { id: string; prompt: string },
): Promise<BenchSession> {
  const { argv, env } = benchCommand(arm, task.prompt);
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn("claude", argv, {
      cwd: dir,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "ignore"],
      timeout: SESSION_TIMEOUT_MS,
    });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    const finish = (error?: string) =>
      done({
        task: task.id,
        arm,
        ...parseHostResult(stdout),
        durationMs: Date.now() - started,
        ...(error ? { ok: false, error } : {}),
      });
    child.on("error", (error) => finish(error.message));
    child.on("close", (code) =>
      finish(code === 0 ? undefined : `claude exited ${code}`),
    );
  });
}

async function confirmed(plan: BenchPlan): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(
      `Run ${plan.sessions} model sessions (about $${plan.estimate.usd.toFixed(2)})? [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

export const benchSetupCommand: CommandHandler = async (context) => {
  if (context.args.positionals[0] !== "setup") {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        "Usage: prism bench setup [--dry-run] [--yes]",
      ),
    );
  }
  const opened = await context.open();
  if (!opened.ok) return opened;
  const graph = opened.value.getDependencyGraph();
  if (!graph.ok) return graph;
  const hub = hubFile(graph.value.edges) ?? "the main entry file";
  const plan = buildBenchPlan({
    root: context.workspace.path,
    hub,
    now: new Date(),
  });

  if (context.args.flag("dryRun")) {
    return ok({ data: { dryRun: true, plan }, human: () => renderPlan(plan) });
  }
  if (!context.options.yes && !(await confirmed(plan))) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `prism bench setup runs ${plan.sessions} model sessions (about ${plan.estimate.tokens.toLocaleString("en-US")} tokens, about $${plan.estimate.usd.toFixed(2)}). Re-run with --yes to start, or --dry-run to see the plan.`,
      ),
    );
  }

  const cloned = spawnSync(
    "git",
    ["clone", "--quiet", "--local", plan.root, plan.copyDir],
    { stdio: "ignore" },
  );
  if (cloned.status !== 0) {
    return err(
      prismError(
        PrismErrorCode.IO_ERROR,
        `Could not clone ${plan.root} into ${plan.copyDir}`,
      ),
    );
  }
  const sessions: BenchSession[] = [];
  try {
    for (const file of SETUP_FILES) {
      const from = join(plan.root, file);
      if (existsSync(from)) {
        cpSync(from, join(plan.copyDir, file), { recursive: true });
      }
    }
    for (const task of plan.tasks) {
      for (const arm of plan.arms) {
        context.progress(`bench: ${task.id} (${arm})…`);
        sessions.push(await runSession(plan.copyDir, arm, task));
      }
    }
  } finally {
    rmSync(plan.copyDir, { recursive: true, force: true });
  }
  const result = {
    generatedAt: new Date().toISOString(),
    root: plan.root,
    hub: plan.hub,
    host: "claude",
    tasks: plan.tasks,
    sessions,
    totals: benchTotals(sessions),
  };
  mkdirSync(join(plan.out, ".."), { recursive: true });
  writeFileSync(plan.out, `${JSON.stringify(result, null, 2)}\n`);
  return ok({
    data: { ...result, out: plan.out },
    human: () => `${renderBenchTable(sessions)}\nSaved ${plan.out}`,
  });
};

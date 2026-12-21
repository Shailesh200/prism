import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isTestPath,
  type PlanCheck,
  type PrepareChange,
  type SignalProvenance,
  type WorkOrder,
} from "@repo-prism/shared";
import { prismHomeDir as prismHome } from "@repo-prism/shared/prism-home";

/** Runs kept per workspace (newest first) — enough for real history, not unbounded disk growth. */
export const PREPARE_HISTORY_LIMIT = 20;

export type LastPrepareSummary = {
  readonly workspace: string;
  readonly task: string;
  readonly generatedAt: string;
  readonly packFiles: readonly {
    readonly path: string;
    readonly symbols: readonly string[];
    readonly why: readonly string[];
    readonly tokenWeight: number;
    readonly provenance: SignalProvenance;
  }[];
  readonly reuse: readonly {
    readonly symbol: string;
    readonly path: string;
    readonly kind: string;
    readonly score: number;
    readonly evidence: string;
    readonly provenance: SignalProvenance;
  }[];
  readonly conventions: readonly {
    readonly path: string;
    readonly patternId: string;
    readonly whyCanonical: string;
  }[];
  readonly ambiguous: {
    readonly query: string;
    readonly candidates: readonly {
      readonly path: string;
      readonly symbol: string;
    }[];
  } | null;
  readonly truncated: boolean;
  readonly totalCount: number;
  readonly order?: WorkOrder | null;
  /** Acceptance points the agent gave `prepare_change` (M-108 C4). */
  readonly done?: readonly string[];
};

function prepareHistoryPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(prismHome(env), "prepare-history.json");
}

function skipPersist(env: NodeJS.ProcessEnv): boolean {
  if (env.PRISM_HOME?.trim()) return false;
  return env.VITEST === "true" || env.BUN_TEST === "1";
}

export function summarizePrepareChange(
  workspace: string,
  prep: PrepareChange,
  done?: readonly string[],
): LastPrepareSummary {
  return {
    ...(done && done.length > 0 ? { done } : {}),
    workspace,
    task: prep.pack.task,
    generatedAt: prep.generatedAt,
    packFiles: prep.pack.files.map((f) => ({
      path: f.path,
      symbols: f.symbols,
      why: f.why,
      tokenWeight: f.tokenWeight,
      provenance: f.provenance,
    })),
    reuse: prep.reuse.map((r) => ({
      symbol: r.symbol,
      path: r.path,
      kind: r.kind,
      score: r.score,
      evidence: r.evidence,
      provenance: r.provenance,
    })),
    conventions: (prep.conventions ?? []).map((c) => ({
      path: c.path,
      patternId: c.patternId,
      whyCanonical: c.whyCanonical,
    })),
    ambiguous: prep.ambiguous
      ? {
          query: prep.ambiguous.query,
          candidates: prep.ambiguous.candidates.map((c) => ({
            path: c.path,
            symbol: c.symbol,
          })),
        }
      : null,
    truncated: prep.pack.truncated,
    totalCount: prep.pack.totalCount,
    order: prep.order,
  };
}

async function readHistoryFile(
  env: NodeJS.ProcessEnv,
): Promise<Record<string, LastPrepareSummary[]>> {
  try {
    return JSON.parse(
      await readFile(prepareHistoryPath(env), "utf8"),
    ) as Record<string, LastPrepareSummary[]>;
  } catch {
    return {};
  }
}

/**
 * Appends this run to the workspace's history (newest first), capped at
 * {@link PREPARE_HISTORY_LIMIT}. Each `prepare_change` call used to overwrite
 * a single record — every prior pack, reuse hit, and House Style call was
 * lost the moment the next one ran.
 */
export async function writeLastPrepareChange(
  workspaceRoot: string,
  prep: PrepareChange,
  env: NodeJS.ProcessEnv = process.env,
  done?: readonly string[],
): Promise<void> {
  if (skipPersist(env)) return;
  const path = prepareHistoryPath(env);
  await mkdir(dirname(path), { recursive: true });
  const all = await readHistoryFile(env);
  const existing = all[workspaceRoot] ?? [];
  all[workspaceRoot] = [
    summarizePrepareChange(workspaceRoot, prep, done),
    ...existing,
  ].slice(0, PREPARE_HISTORY_LIMIT);
  await writeFile(path, `${JSON.stringify(all)}\n`, "utf8");
}

/** Every persisted run for this workspace, newest first. */
export async function readPrepareHistory(
  workspaceRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<readonly LastPrepareSummary[]> {
  const all = await readHistoryFile(env);
  return all[workspaceRoot] ?? [];
}

/** The most recent run only — back-compat for callers that don't need history. */
export async function readLastPrepareChange(
  workspaceRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LastPrepareSummary | undefined> {
  const history = await readPrepareHistory(workspaceRoot, env);
  return history[0];
}

/**
 * The prepare this session's finish is measured against: the newest run that
 * carries acceptance points, else the newest run; runs from before `since`
 * (the session start) belong to another session and are ignored.
 */
export function planForSession(
  history: readonly LastPrepareSummary[],
  since?: string,
): LastPrepareSummary | undefined {
  const own = since
    ? history.filter((run) => run.generatedAt >= since)
    : history;
  return own.find((run) => (run.done?.length ?? 0) > 0) ?? own[0];
}

/**
 * Plan vs finish (M-108 C4). `evidence[i]` answers `done[i]`; a blank or
 * missing answer leaves that point unproven. Test files are never "outside
 * the pack": writing the test is part of the change.
 */
export function checkPlan(
  run: LastPrepareSummary,
  sessionPaths: readonly string[],
  evidence: readonly string[] = [],
): PlanCheck {
  const acceptance = (run.done ?? []).map((point, i) => {
    const said = evidence[i]?.trim();
    return said
      ? { point, status: "evidenced" as const, evidence: said }
      : { point, status: "missing" as const };
  });
  const packed = new Set(run.packFiles.map((f) => f.path));
  const outsidePack = sessionPaths.filter(
    (p) => !packed.has(p) && !isTestPath(p),
  );
  const missing = acceptance
    .map((item, i) => ({ ...item, n: i + 1 }))
    .filter((item) => item.status === "missing");
  const first = missing[0];
  return {
    task: run.task,
    preparedAt: run.generatedAt,
    acceptance,
    outsidePack,
    verdict: missing.length > 0 ? "not_proven" : "met",
    ...(first
      ? {
          proof: `Give evidence for acceptance point ${first.n} ("${first.point}"): the test that covers it, or the command and its output${missing.length > 1 ? `; ${missing.length - 1} more point${missing.length > 2 ? "s" : ""} also missing` : ""}.`,
        }
      : {}),
  };
}

/**
 * `~/.prism/events.jsonl`: the one place Prism records what a hook, the
 * daemon or the snapshot writer did (plan §2.5). Every caught failure in those
 * paths becomes an event with an outcome and a reason, never a silent catch.
 *
 * The file rotates at 5 MB and keeps three generations
 * (`events.jsonl`, `.1`, `.2`). The plugin's zero-dependency hook writes the
 * same line shape; `events.contract.test.ts` holds both to it.
 *
 * Import from `@repo-prism/shared/events`; this file uses `node:fs`.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { prismHomeDir } from "./prism-home.js";

export const EVENT_OUTCOMES = ["ok", "skipped", "degraded", "error"] as const;
export type EventOutcome = (typeof EVENT_OUTCOMES)[number];

export const EVENTS_MAX_BYTES = 5 * 1024 * 1024;
export const EVENTS_GENERATIONS = 3;

export type PrismEvent = {
  /** Dotted name, e.g. `hook.session_start`, `install.missing_bin`. */
  readonly event: string;
  readonly outcome: EventOutcome;
  /** Required unless outcome is `ok`. */
  readonly reason?: string;
  readonly workspace?: string;
  readonly durationMs?: number;
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
};

export type EventLine = PrismEvent & {
  readonly ts: string;
  readonly pid: number;
};

export function eventsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(prismHomeDir(env), "events.jsonl");
}

/**
 * Size-based rotation shared by every append-only log in `~/.prism`
 * (events): at `maxBytes` the file moves to `.1`, older
 * generations shift, and only `generations` files are kept in total.
 */
export function rotateLog(
  path: string,
  maxBytes: number,
  generations: number = EVENTS_GENERATIONS,
): void {
  let size: number;
  try {
    size = statSync(path).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (size < maxBytes) return;
  rmSync(`${path}.${generations - 1}`, { force: true });
  for (let n = generations - 2; n >= 1; n -= 1) {
    try {
      renameSync(`${path}.${n}`, `${path}.${n + 1}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  renameSync(path, `${path}.1`);
}

/**
 * Appends one event. Returns false when the log itself cannot be written; the
 * caller decides whether that matters (a hook must still answer its host).
 */
export function recordEvent(
  input: PrismEvent,
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly now?: Date;
    readonly maxBytes?: number;
  } = {},
):
  | { readonly written: true }
  | { readonly written: false; readonly reason: string } {
  if (input.outcome !== "ok" && !input.reason) {
    throw new Error(
      `event ${input.event}: outcome ${input.outcome} needs a reason`,
    );
  }
  const path = eventsPath(options.env);
  const line: EventLine = {
    ts: (options.now ?? new Date()).toISOString(),
    pid: process.pid,
    ...input,
  };
  try {
    mkdirSync(prismHomeDir(options.env), { recursive: true, mode: 0o700 });
    rotateLog(path, options.maxBytes ?? EVENTS_MAX_BYTES);
    appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    return { written: true };
  } catch (error) {
    return {
      written: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * `PRISM_TRACE=1`: one stderr line per timed daemon step (M-101), e.g.
 * `prism-trace: /v1/prompt 42ms`. Returns the elapsed milliseconds.
 */
export function trace(
  label: string,
  startedAt: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const ms = Math.round(performance.now() - startedAt);
  if (env.PRISM_TRACE === "1")
    process.stderr.write(`prism-trace: ${label} ${ms}ms\n`);
  return ms;
}

/** Time `work` under `label` (see {@link trace}). */
export async function traced<T>(
  label: string,
  work: () => Promise<T> | T,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  const startedAt = performance.now();
  try {
    return await work();
  } finally {
    trace(label, startedAt, env);
  }
}

/** Every event line, oldest generation first; torn lines are counted. */
export function readEventLines(env: NodeJS.ProcessEnv): {
  lines: EventLine[];
  unreadable: number;
} {
  const base = eventsPath(env);
  const lines: EventLine[] = [];
  let unreadable = 0;
  for (let n = EVENTS_GENERATIONS - 1; n >= 0; n -= 1) {
    const path = n === 0 ? base : `${base}.${n}`;
    if (!existsSync(path)) continue;
    for (const raw of readFileSync(path, "utf8").split("\n")) {
      if (!raw.trim()) continue;
      try {
        lines.push(JSON.parse(raw) as EventLine);
      } catch (error) {
        // A torn last line from a crashed writer: counted, never hidden.
        if (!(error instanceof SyntaxError)) throw error;
        unreadable += 1;
      }
    }
  }
  return { lines, unreadable };
}

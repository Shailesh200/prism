/**
 * One small file per agent session (M-102, ADR-0069):
 * `~/.prism/workspaces/<key>/session/<sessionId>.json`. It holds the session's
 * mode (its sticky lens), the one-off guideline typed after a mode command,
 * the lens the first prompt auto-picked, and the tips already shown.
 *
 * Writers: the prompt hook (a mode command, the auto-pick), `prism mode`, the
 * `review_with` mode action, and the stop hook (tips). The CLI and MCP do
 * not know the host's session id, so without one they set the session that
 * was active last in this workspace, or `default` for a session not started
 * yet. Also `guidelines.json`, the repo guidelines `/prism-guideline` adds
 * (read by M-103).
 *
 * Import from `@repo-prism/shared/session-file`; this file uses `node:fs`.
 */
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { recordEvent } from "./events.js";
import { workspacePrismDir } from "./prism-home.js";

export const MODES = ["dev", "qa", "architect"] as const;
export type Mode = (typeof MODES)[number];

export type SessionFile = {
  /** The sticky lens; `off` clears one a default would give. */
  readonly mode?: Mode | "off";
  /** Text typed after the mode command: a one-off guideline for this session. */
  readonly guideline?: string;
  /** `mode` + guideline the hook already sent the procedure for. */
  readonly modeSent?: string;
  /** The lens the first real prompt auto-picked (no mode set). */
  readonly autoLens?: string;
  /** Stops seen this session (a tip shows on every third). */
  readonly stops?: number;
  /** Tip ids already shown in this session. */
  readonly tipsSeen?: readonly string[];
};

/** The file `prism mode` writes when no session has started in this workspace. */
export const DEFAULT_SESSION = "default";

function sessionDir(root: string, env: NodeJS.ProcessEnv): string {
  return join(workspacePrismDir(root, env), "session");
}

/** Session ids are UUIDs; anything else is hashed into a safe file name. */
function fileName(sessionId: string): string {
  return /^[A-Za-z0-9_-]{1,100}$/.test(sessionId)
    ? sessionId
    : createHash("sha256").update(sessionId).digest("hex").slice(0, 24);
}

export function sessionFilePath(
  root: string,
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(sessionDir(root, env), `${fileName(sessionId)}.json`);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    if (error instanceof SyntaxError) return undefined; // torn write: start over
    throw error;
  }
}

export function readSessionFile(
  root: string,
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
): SessionFile {
  const raw = readJson(sessionFilePath(root, sessionId, env));
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as SessionFile)
    : {};
}

function atomicWriteJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`);
  renameSync(tmp, path);
}

/** Merge `patch` into the session file; an `undefined` value removes the key. */
export function writeSessionFile(
  root: string,
  sessionId: string,
  patch: Partial<Record<keyof SessionFile, unknown>>,
  env: NodeJS.ProcessEnv = process.env,
): SessionFile {
  const next = JSON.parse(
    JSON.stringify({ ...readSessionFile(root, sessionId, env), ...patch }),
  ) as SessionFile;
  atomicWriteJson(sessionFilePath(root, sessionId, env), next);
  return next;
}

/** Every session file in this workspace, newest first. */
export function sessionFiles(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): { readonly id: string; readonly path: string; readonly mtimeMs: number }[] {
  const dir = sessionDir(root, env);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const path = join(dir, name);
      return { id: name.slice(0, -5), path, mtimeMs: statSync(path).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * The mode in effect for a session: its own, else the `default` one
 * `prism mode` set before the session wrote anything. `off` is no mode.
 */
export function sessionMode(
  root: string,
  sessionId: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): { readonly mode: Mode; readonly guideline?: string } | undefined {
  const own = sessionId ? readSessionFile(root, sessionId, env) : {};
  const file =
    own.mode !== undefined ? own : readSessionFile(root, DEFAULT_SESSION, env);
  if (!file.mode || file.mode === "off") return undefined;
  return {
    mode: file.mode,
    ...(file.guideline ? { guideline: file.guideline } : {}),
  };
}

/**
 * Set (or clear with `off`) the mode of `sessionId`, else of the session
 * active last in this workspace, else of `default`.
 */
export function setSessionMode(
  root: string,
  mode: Mode | "off",
  guideline: string | undefined,
  sessionId: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): { readonly sessionId: string; readonly path: string } {
  const id =
    sessionId ??
    sessionFiles(root, env).find((f) => f.id !== DEFAULT_SESSION)?.id ??
    DEFAULT_SESSION;
  const text = guideline?.trim();
  writeSessionFile(
    root,
    id,
    {
      mode,
      guideline: mode !== "off" && text ? text : undefined,
      modeSent: undefined,
    },
    env,
  );
  recordEvent(
    { event: "mode.set", outcome: "ok", workspace: root, detail: { mode } },
    { env },
  );
  return { sessionId: id, path: sessionFilePath(root, id, env) };
}

/**
 * A mode command at the start of a prompt: `/prism-qa write tests for x`,
 * `/prism-mode off`, or the `<command-name>` form Claude Code expands a
 * slash command into. `mode` is undefined for `/prism-mode` with no mode.
 */
export function parseModeCommand(
  prompt: string,
):
  | { readonly mode: Mode | "off" | undefined; readonly guideline: string }
  | undefined {
  const tagged =
    /<command-name>\/?prism-(dev|qa|architect|mode)<\/command-name>/.exec(
      prompt,
    );
  const typed = /^\s*\/prism-(dev|qa|architect|mode)(?=\s|$)([\s\S]*)$/.exec(
    prompt,
  );
  const name = tagged?.[1] ?? typed?.[1];
  if (!name) return undefined;
  let rest = (
    tagged
      ? (/<command-args>([\s\S]*?)<\/command-args>/.exec(prompt)?.[1] ?? "")
      : (typed?.[2] ?? "")
  ).trim();
  let mode: Mode | "off" | undefined = name as Mode;
  if (name === "mode") {
    const [word = "", ...words] = rest.split(/\s+/);
    const wanted = word.toLowerCase();
    mode =
      wanted === "off" || (MODES as readonly string[]).includes(wanted)
        ? (wanted as Mode | "off")
        : undefined;
    rest = mode ? words.join(" ") : rest;
  }
  return { mode, guideline: rest };
}

/**
 * A prompt the host sent on its own (a task or system notification), or one
 * with no text: no lens, no suggestion, no classification.
 */
export function isSystemPrompt(prompt: string): boolean {
  const text = prompt.trim();
  return (
    text === "" ||
    /^(<task-notification>|<system-reminder>|<local-command-|\[SYSTEM NOTIFICATION)/i.test(
      text,
    )
  );
}

/** `/prism-guideline` entries (M-103 reads them): `[{text?, path?, modes?}]`. */
export type Guideline = {
  readonly text?: string;
  readonly path?: string;
  readonly modes?: readonly Mode[];
};

export function guidelinesPath(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(workspacePrismDir(root, env), "guidelines.json");
}

export function readGuidelines(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Guideline[] {
  const raw = readJson(guidelinesPath(root, env));
  return Array.isArray(raw) ? (raw as Guideline[]) : [];
}

/** Add one guideline; the same entry twice is stored once. */
export function addGuideline(
  root: string,
  entry: Guideline,
  env: NodeJS.ProcessEnv = process.env,
): { readonly path: string; readonly count: number; readonly added: boolean } {
  const path = guidelinesPath(root, env);
  const list = readGuidelines(root, env);
  const clean: Guideline = {
    ...(entry.text?.trim() ? { text: entry.text.trim() } : {}),
    ...(entry.path?.trim() ? { path: entry.path.trim() } : {}),
    ...(entry.modes && entry.modes.length > 0 ? { modes: entry.modes } : {}),
  };
  if (!clean.text && !clean.path)
    throw new Error("A guideline needs text or a path.");
  const key = JSON.stringify(clean);
  const added = !list.some((row) => JSON.stringify(row) === key);
  if (added) {
    atomicWriteJson(path, [...list, clean]);
    recordEvent(
      { event: "guideline.add", outcome: "ok", workspace: root },
      { env },
    );
  }
  return { path, count: list.length + (added ? 1 : 0), added };
}

/**
 * Handoff notes (M-104 D3): what a session leaves for the next one, built
 * from data Prism already has. No model call.
 *
 * `~/.prism/workspaces/<key>/handoff/<sessionId>.md`: changed files, the last
 * verdict and what is unproven, decisions (this session's lens reviews), and
 * the next step when the receipt named one. Written by the Stop hook (through
 * the daemon's receipt), the PreCompact hook and `prism handoff`.
 */
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { shipVerdictLabel, type ChangeReceipt } from "@repo-prism/shared";
import { atomicWrite } from "@repo-prism/shared/host-files";
import { readLensStore } from "@repo-prism/shared/lens-store";
import { workspacePrismDir } from "@repo-prism/shared/prism-home";
import { listStoredReceipts } from "@repo-prism/shared/receipt-store";
import { readChangedPaths } from "./git/changed-paths.js";

export type HandoffNote = {
  readonly sessionId: string | null;
  readonly path: string;
  readonly markdown: string;
};

export function handoffDir(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(workspacePrismDir(root, env), "handoff");
}

function fileName(sessionId: string | null): string {
  return `${(sessionId ?? "session").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "session"}.md`;
}

/** The session the hook last recorded a baseline for. */
function lastBaseline(
  root: string,
  env: NodeJS.ProcessEnv,
): { sessionId?: string; startedAt?: string } {
  try {
    const raw = JSON.parse(
      readFileSync(
        join(workspacePrismDir(root, env), "hooks", "session.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    return {
      ...(typeof raw.sessionId === "string"
        ? { sessionId: raw.sessionId }
        : {}),
      ...(typeof raw.startedAt === "string"
        ? { startedAt: raw.startedAt }
        : {}),
    };
  } catch {
    return {}; // no baseline yet: the note covers what the receipts say
  }
}

const list = (items: readonly string[], empty: string) =>
  items.length > 0 ? items.map((item) => `- ${item}`) : [`- ${empty}`];

/** The note for `sessionId` (default: the last session the hook saw). */
export async function buildHandoffNote(
  root: string,
  options: {
    readonly sessionId?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly now?: Date;
  } = {},
): Promise<HandoffNote> {
  const env = options.env ?? process.env;
  const baseline = lastBaseline(root, env);
  const receipts = listStoredReceipts(root, env, 20);
  const sessionId =
    options.sessionId ?? baseline.sessionId ?? receipts[0]?.sessionId ?? null;
  const receipt: ChangeReceipt | undefined = sessionId
    ? receipts.find((r) => r.sessionId === sessionId)
    : receipts[0];
  const since =
    (baseline.sessionId === sessionId ? baseline.startedAt : undefined) ??
    receipt?.generatedAt.slice(0, 10);
  const changed = receipt?.touched.files ?? readChangedPaths(root)?.paths ?? [];
  const store = await readLensStore(root, env);
  const decisions = store.reviews
    .filter((review) => !since || review.at >= since)
    .map((review) => {
      const why = review.reasoning.split("\n")[0]?.trim();
      return `${review.lens}: ${review.verdict} on "${review.subject}"${why ? ` — ${why}` : ""}`;
    });
  const next = [
    ...(receipt?.proof
      ? [
          `Run \`${receipt.proof.command}\`${receipt.proof.cwd !== "." ? ` in ${receipt.proof.cwd}` : ""} to prove ${receipt.proof.proves.join(", ")}.`,
        ]
      : []),
    ...(receipt?.checks ?? [])
      .filter((c) => c.status === "failed" && c.cause !== "already-failing")
      .map((c) => `Fix the failing check: ${c.name}.`),
  ];
  const markdown = [
    `# Prism handoff: ${basename(root)}`,
    "",
    `Session ${sessionId ?? "unknown"} · ${(options.now ?? new Date()).toISOString()}`,
    "",
    "## Changed files",
    "",
    ...list([...changed], "none recorded"),
    "",
    "## Last verdict",
    "",
    receipt
      ? `${shipVerdictLabel(receipt)} (receipt ${receipt.id}${receipt.checksState === "pending" ? ", checks still running" : ""})`
      : "No receipt yet.",
    ...(receipt && receipt.notProven.length > 0
      ? [
          "",
          "Unproven:",
          ...receipt.notProven.map((n) => `- ${n.path}: ${n.reason}`),
        ]
      : []),
    "",
    "## Decisions",
    "",
    ...list(decisions, "none recorded (no lens review this session)"),
    "",
    "## Next steps",
    "",
    ...list(next, "none recorded"),
    "",
  ].join("\n");
  return {
    sessionId,
    path: join(handoffDir(root, env), fileName(sessionId)),
    markdown,
  };
}

/** Build the note and write it (to `out` when given). Returns where it went. */
export async function writeHandoffNote(
  root: string,
  options: {
    readonly sessionId?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly out?: string;
  } = {},
): Promise<HandoffNote> {
  const note = await buildHandoffNote(root, options);
  const path = options.out ?? note.path;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  atomicWrite(path, note.markdown);
  return { ...note, path };
}

/** The newest note, other than `exceptSession`'s, with its verdict line. */
export function latestHandoff(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  exceptSession?: string,
): { readonly path: string; readonly verdict: string } | null {
  const dir = handoffDir(root, env);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".md"));
  } catch {
    return null; // no handoff written yet
  }
  const skip = exceptSession ? fileName(exceptSession) : null;
  const newest = names
    .filter((name) => name !== skip)
    .map((name) => ({
      path: join(dir, name),
      mtime: statSync(join(dir, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime)[0];
  if (!newest) return null;
  const lines = readFileSync(newest.path, "utf8").split("\n");
  const at = lines.indexOf("## Last verdict");
  return { path: newest.path, verdict: lines[at + 2] ?? "" };
}

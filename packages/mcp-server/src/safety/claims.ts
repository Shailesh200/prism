/**
 * Parallel agents (M-104 D2): tell this session when another live session
 * holds the same files. The table lives in the daemon (loopback only); with
 * no daemon there is nothing to compare against and this says nothing.
 */
import { relative } from "node:path";
import { canonicalRoot } from "@repo-prism/shared/prism-home";
import {
  claimFiles,
  daemonEnabled,
  type ClaimConflict,
} from "@repo-prism/daemon";

export function conflictLine(
  root: string,
  conflict: ClaimConflict,
  now = Date.now(),
): string {
  const minutes = Math.max(1, Math.round((now - conflict.since) / 60_000));
  const where =
    conflict.worktree === root
      ? "this checkout"
      : `worktree ${relative(root, conflict.worktree) || conflict.worktree}`;
  return `${conflict.file} is ${conflict.edited ? "being edited" : "claimed"} by another session (${conflict.sessionId.slice(0, 8)}, ${where}, ${minutes} min): coordinate before you change it.`;
}

/** One line per file another live session holds; empty when none or no daemon. */
export async function otherSessions(
  root: string,
  sessionId: string,
  files: {
    readonly files?: readonly string[];
    readonly edited?: readonly string[];
  },
  against: "files" | "edited",
  env: NodeJS.ProcessEnv,
): Promise<string[]> {
  if (!daemonEnabled(env)) return [];
  if ((files.files?.length ?? 0) + (files.edited?.length ?? 0) === 0) return [];
  const answer = await claimFiles({ root, sessionId, ...files, against, env });
  if (answer.kind !== "ok") return [];
  const here = canonicalRoot(root);
  return answer.value.conflicts.map((c) => conflictLine(here, c));
}

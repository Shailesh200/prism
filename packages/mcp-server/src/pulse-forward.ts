/**
 * Forwards hook usage counts to Pulse (2.1.1). The hooks append fixed words to
 * `~/.prism/pulse-queue.jsonl`; this long-lived server sends them, because a
 * hook that waited on the network would slow every prompt. `checkHookLine`
 * drops any line that is not exactly an allowed event, so nothing personal
 * or from the repository can leave, whatever ends up in the file.
 */
import { readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { recordEvent } from "@repo-prism/shared/events";
import { prismHomeDir } from "@repo-prism/shared/prism-home";
import { pulseEnabled, reportHookUsage } from "@repo-prism/shared/pulse";

/** How often a running server forwards what the hooks queued. */
export const HOOK_FORWARD_EVERY_MS = 10 * 60 * 1000;

export function hookQueuePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(prismHomeDir(env), "pulse-queue.jsonl");
}

/**
 * Takes the queue (a rename, so two servers never send the same lines), sends
 * its counts, and deletes it. Returns how many Pulse events were sent.
 */
export function forwardHookUsage(
  version: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): number {
  const queue = hookQueuePath(env);
  if (!pulseEnabled(env)) {
    // Off: the queue is not kept around for later either.
    rmSync(queue, { force: true });
    return 0;
  }
  const taken = `${queue}.${process.pid}.sending`;
  try {
    renameSync(queue, taken);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    recordEvent(
      {
        event: "pulse.forward",
        outcome: "degraded",
        reason: "queue not taken",
      },
      { env },
    );
    return 0;
  }
  try {
    const lines = readFileSync(taken, "utf8").split("\n").filter(Boolean);
    return reportHookUsage(lines, version, env, fetchImpl);
  } catch {
    recordEvent(
      {
        event: "pulse.forward",
        outcome: "degraded",
        reason: "queue unreadable",
      },
      { env },
    );
    return 0;
  } finally {
    rmSync(taken, { force: true });
  }
}

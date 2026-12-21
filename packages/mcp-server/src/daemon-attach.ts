/**
 * Attach-first client side (M-095, ADR-0063). Kept apart from `daemon.ts`
 * so a hook can ask the daemon without loading every tool definition.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  callDaemonTool,
  compareBuildIds,
  daemonBuildIdFor,
  daemonEnabled,
  type DaemonOutcome,
  daemonStatus,
  ensureDaemon,
  stopDaemon,
  warmDaemonWorkspace,
} from "@repo-prism/daemon";
import type { UnavailableCause } from "@repo-prism/shared/prompt-hook";
import { readPackageVersion } from "./branding.js";
import { recordEvent } from "@repo-prism/shared/events";

const here = fileURLToPath(import.meta.url);

let cachedBuildId: string | undefined;

/**
 * Version plus the build time of this file. `dev:link` rebuilds without a
 * version bump, and a daemon left over from the previous build must not answer.
 */
export function daemonBuildId(): string {
  if (cachedBuildId) return cachedBuildId;
  // Same derivation as the CLI's, so `prism start` can replace a stale daemon.
  const id = daemonBuildIdFor(here);
  if (!id) {
    // An unreadable stamp still yields a stable id for this process.
    recordEvent({
      event: "daemon.build_stamp",
      outcome: "degraded",
      reason: "build stamp unreadable",
    });
  }
  cachedBuildId = id ?? `${readPackageVersion()}+0`;
  return cachedBuildId;
}

/** How to start a daemon from this build. */
export function daemonCommand(): { command: string; args: string[] } {
  return {
    command: process.execPath,
    args: [join(dirname(here), "bin.js"), "--daemon"],
  };
}

export type Attach = (
  tool: string,
  root: string,
  args: unknown,
  timeoutMs?: number,
) => Promise<DaemonOutcome<unknown>>;

/** Undefined when the daemon is switched off, so callers skip it entirely. */
export function daemonAttach(
  env: NodeJS.ProcessEnv = process.env,
): Attach | undefined {
  if (!daemonEnabled(env)) return undefined;
  return async (tool, root, args, timeoutMs) => {
    const call = () =>
      callDaemonTool({
        root,
        tool,
        args,
        env,
        buildId: daemonBuildId(),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
    const first = await call();
    // `npm i -g` leaves the previous daemon on the port. A 409 means that
    // process is another build: stop it and start this one, then retry.
    if (
      first.kind !== "unavailable" ||
      first.reason !== "daemon is from another build"
    ) {
      return first;
    }
    const started = await ensureDaemon({
      ...daemonCommand(),
      env,
      buildId: daemonBuildId(),
    });
    if (started.kind !== "ok") return first;
    return call();
  };
}

/** Start a daemon from this build if none answers, and ask it to index `root`. */
export async function startDaemonFor(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (!daemonEnabled(env)) return;
  const started = await ensureDaemon({
    ...daemonCommand(),
    env,
    buildId: daemonBuildId(),
  });
  if (started.kind === "ok") {
    await warmDaemonWorkspace({ root, env, buildId: daemonBuildId() });
  }
}

/**
 * The prompt hook's quiet repair (M-101): no daemon or an unreachable one is
 * started in the background; an older build is asked to exit so the next
 * prompt starts this one. Never waits for the new daemon to answer.
 */
export async function repairDaemonForHook(
  cause: UnavailableCause,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (!daemonEnabled(env)) return;
  if (cause === "no-daemon" || cause === "unreachable") {
    await ensureDaemon({ ...daemonCommand(), env, waitMs: 0 });
    return;
  }
  if (cause !== "build-mismatch") return;
  const running = await daemonStatus({ env, timeoutMs: 300 });
  // Only a newer client replaces a daemon: two installs must not take turns.
  if (
    running.kind === "ok" &&
    compareBuildIds(daemonBuildId(), running.value.buildId) > 0
  )
    await stopDaemon({ env });
}

/**
 * The daemon's after-index worker (M-101): the hook snapshot and the repo
 * map take seconds at 10k files, so they run here, on their own thread, over
 * the snapshot the index saved. The thread answering `/v1/prompt` only waits
 * for the message. Started by `daemon.ts`; `PRISM_INDEX_WORKER=0` keeps the
 * work on the main thread.
 */
import { parentPort, workerData } from "node:worker_threads";
import { openCachedRepository } from "@repo-prism/core";
import { refreshHookSnapshot } from "./safety/snapshot.js";

export type WorkerJob = "hook-snapshot" | "repo-map";
export type WorkerReply =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

const { root, job, syntheticMs } = workerData as {
  root: string;
  job: WorkerJob;
  /** Tests: this much synchronous CPU first, a stand-in for a big repo. */
  syntheticMs?: number;
};

async function run(): Promise<WorkerReply> {
  const until = performance.now() + (syntheticMs ?? 0);
  while (performance.now() < until);
  const opened = await openCachedRepository(root);
  if (!opened.ok) return { ok: false, reason: opened.error.message };
  try {
    if (job === "hook-snapshot") await refreshHookSnapshot(opened.value);
    else {
      const map = opened.value.repoMap({});
      if (!map.ok) return { ok: false, reason: map.error.message };
    }
    return { ok: true };
  } finally {
    opened.value.close();
  }
}

run().then(
  (reply) => parentPort?.postMessage(reply),
  (error: unknown) =>
    parentPort?.postMessage({
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    } satisfies WorkerReply),
);

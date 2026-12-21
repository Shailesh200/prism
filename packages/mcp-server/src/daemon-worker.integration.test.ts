import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Prism } from "@repo-prism/core";
import { afterEach, describe, expect, it } from "vitest";

// The worker runs compiled code: `dist/daemon-worker.js` beside `dist/daemon.js`.
const { inWorker } = (await import(
  "../dist/daemon.js" as string
)) as typeof import("./daemon.js");

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function indexedRepo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "prism-worker-"));
  dirs.push(root);
  await mkdir(join(root, "src"));
  await writeFile(join(root, "package.json"), '{"name":"w"}\n');
  await writeFile(join(root, "src", "a.ts"), "export const a = 1;\n");
  const opened = Prism.create().openRepository(root);
  if (!opened.ok) throw new Error(opened.error.message);
  await opened.value.index();
  opened.value.close();
  return root;
}

describe("after-index worker (M-101)", () => {
  it("a multi-second job on the worker leaves this thread free to answer", async () => {
    const root = await indexedRepo();
    let last = performance.now();
    let worstGap = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      worstGap = Math.max(worstGap, now - last);
      last = now;
    }, 10);
    const done = await inWorker(root, "repo-map", process.env, 3_000);
    clearInterval(tick);
    expect(done).toBe(true);
    // The same 3 s of CPU on this thread would stall the timer for 3 s.
    expect(worstGap).toBeLessThan(300);
  });

  it("writes the hook snapshot, and reports failure for a root with no saved index", async () => {
    const root = await indexedRepo();
    expect(await inWorker(root, "hook-snapshot")).toBe(true);
    expect(await inWorker(join(root, "missing"), "repo-map")).toBe(false);
  });

  it("PRISM_INDEX_WORKER=0 keeps the work on the caller's thread", async () => {
    const root = await indexedRepo();
    expect(
      await inWorker(root, "repo-map", {
        ...process.env,
        PRISM_INDEX_WORKER: "0",
      }),
    ).toBe(false);
  });
});

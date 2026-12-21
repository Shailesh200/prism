import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IndexedFile, IndexSnapshot } from "@repo-prism/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openIndexCache } from "./db.js";
import { loadCachedFiles, loadCachedSnapshot, saveSnapshot } from "./store.js";

const ROOT = "/repo";

function file(
  path: string,
  contentHash: string | null,
  extra: Partial<IndexedFile> = {},
): IndexedFile {
  return {
    path,
    pluginId: "typescript",
    contentHash,
    status: "analyzed",
    symbols: [],
    imports: [],
    exports: [],
    references: [],
    diagnostics: [],
    ...extra,
  } as IndexedFile;
}

function snapshot(files: readonly IndexedFile[]): IndexSnapshot {
  return {
    repoId: "repo-1",
    rootPath: ROOT,
    indexedAt: "2026-01-01T00:00:00.000Z",
    files: [...files],
    stats: {
      filesTotal: files.length,
      filesIndexed: files.length,
      filesSkipped: 0,
      durationMs: 1,
    },
    warnings: [],
  } as IndexSnapshot;
}

describe("saveSnapshot", () => {
  let dir = "";
  let cache: Awaited<ReturnType<typeof openIndexCache>> | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "prism-store-"));
    cache = await openIndexCache(dir);
  });

  afterEach(async () => {
    if (cache?.ok) cache.value.close();
    await rm(dir, { recursive: true, force: true });
  });

  function db() {
    if (!cache?.ok) throw new Error("cache did not open");
    return cache.value.db;
  }

  it("round-trips a snapshot", async () => {
    await saveSnapshot(
      db(),
      snapshot([file("a.ts", "h1"), file("b.ts", "h2")]),
    );

    const loaded = loadCachedSnapshot(db(), ROOT);
    expect(loaded?.files.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
    expect(loaded?.repoId).toBe("repo-1");
  });

  it("drops files that are gone from the new snapshot", async () => {
    await saveSnapshot(
      db(),
      snapshot([file("a.ts", "h1"), file("b.ts", "h2")]),
    );
    await saveSnapshot(db(), snapshot([file("a.ts", "h1")]));

    expect([...loadCachedFiles(db(), ROOT).keys()]).toEqual(["a.ts"]);
  });

  it("a partial snapshot (prune: false) keeps the rows it did not visit", async () => {
    await saveSnapshot(
      db(),
      snapshot([file("a.ts", "h1"), file("b.ts", "h2")]),
    );
    await saveSnapshot(db(), snapshot([file("a.ts", "h1")]), { prune: false });

    expect([...loadCachedFiles(db(), ROOT).keys()]).toEqual(["a.ts", "b.ts"]);
  });

  it("updates a file whose content changed", async () => {
    await saveSnapshot(
      db(),
      snapshot([
        file("a.ts", "h1", {
          exports: [{ name: "before", kind: "function" }],
        } as Partial<IndexedFile>),
      ]),
    );
    await saveSnapshot(
      db(),
      snapshot([
        file("a.ts", "h2", {
          exports: [{ name: "after", kind: "function" }],
        } as Partial<IndexedFile>),
      ]),
    );

    const reloaded = loadCachedFiles(db(), ROOT).get("a.ts");
    expect(reloaded?.contentHash).toBe("h2");
    expect(reloaded?.exports.map((e) => e.name)).toEqual(["after"]);
  });

  it("rewrites a file whose status changed without its hash changing", async () => {
    await saveSnapshot(db(), snapshot([file("a.ts", null)]));
    await saveSnapshot(
      db(),
      snapshot([
        file("a.ts", null, { status: "skipped_unsupported", pluginId: null }),
      ]),
    );

    const reloaded = loadCachedFiles(db(), ROOT).get("a.ts");
    expect(reloaded?.status).toBe("skipped_unsupported");
    expect(reloaded?.pluginId).toBeNull();
  });

  it("only writes the rows that changed", async () => {
    await saveSnapshot(
      db(),
      snapshot([file("a.ts", "h1"), file("b.ts", "h2"), file("c.ts", "h3")]),
    );

    let writes = 0;
    const real = db().prepare.bind(db());
    // Counting statement executions is more direct than inferring from timing:
    // the point of the differential write is that unchanged rows are not
    // touched at all, not merely that they end up with the same value.
    const spy = (sql: string) => {
      const stmt = real(sql);
      if (!sql.includes("INSERT INTO indexed_files")) return stmt;
      const run = stmt.run.bind(stmt);
      return Object.assign(stmt, {
        run: (...args: unknown[]) => {
          writes += 1;
          return run(...(args as never[]));
        },
      });
    };
    Object.assign(db(), { prepare: spy });

    await saveSnapshot(
      db(),
      snapshot([
        file("a.ts", "h1"),
        file("b.ts", "changed"),
        file("c.ts", "h3"),
      ]),
    );

    Object.assign(db(), { prepare: real });
    expect(writes).toBe(1);

    const reloaded = loadCachedFiles(db(), ROOT);
    expect(reloaded.get("a.ts")?.contentHash).toBe("h1");
    expect(reloaded.get("b.ts")?.contentHash).toBe("changed");
    expect(reloaded.get("c.ts")?.contentHash).toBe("h3");
  });

  it("keeps roots independent", async () => {
    await saveSnapshot(db(), snapshot([file("a.ts", "h1")]));
    await saveSnapshot(db(), {
      ...snapshot([file("z.ts", "h9")]),
      rootPath: "/other",
    });

    expect([...loadCachedFiles(db(), ROOT).keys()]).toEqual(["a.ts"]);
    expect([...loadCachedFiles(db(), "/other").keys()]).toEqual(["z.ts"]);
  });

  it("a failure mid-save leaves the previous complete snapshot (M-101)", async () => {
    const before = Array.from({ length: 120 }, (_, i) =>
      file(`f${String(i).padStart(3, "0")}.ts`, "old"),
    );
    await saveSnapshot(db(), snapshot(before));
    const next = {
      ...snapshot([
        ...before.slice(0, 100).map((f) => ({ ...f, contentHash: "new" })),
        file("added.ts", "new"),
      ]),
      indexedAt: "2026-02-02T00:00:00.000Z",
    };
    // A second connection, as another process: it sees the previous
    // snapshot while the save runs, and after it fails.
    const other = await openIndexCache(dir);
    if (!other.ok) throw new Error("second connection did not open");
    const seenDuring: (string | undefined)[] = [];
    await expect(
      saveSnapshot(db(), next, {
        afterChunk: (written) => {
          seenDuring.push(loadCachedSnapshot(other.value.db, ROOT)?.indexedAt);
          if (written >= 100) throw new Error("disk full");
        },
      }),
    ).rejects.toThrow("disk full");
    expect(seenDuring).toEqual([
      "2026-01-01T00:00:00.000Z",
      "2026-01-01T00:00:00.000Z",
    ]);
    for (const conn of [db(), other.value.db]) {
      const loaded = loadCachedSnapshot(conn, ROOT);
      expect(loaded?.indexedAt).toBe("2026-01-01T00:00:00.000Z");
      expect(loaded?.files).toHaveLength(120);
      expect(new Set(loaded?.files.map((f) => f.contentHash))).toEqual(
        new Set(["old"]),
      );
    }
    other.value.close();
    // The connection is usable again: the next save lands whole.
    await saveSnapshot(db(), next);
    expect(loadCachedSnapshot(db(), ROOT)?.indexedAt).toBe(
      "2026-02-02T00:00:00.000Z",
    );
    expect(loadCachedSnapshot(db(), ROOT)?.files).toHaveLength(101);
  });

  it("a connection closed mid-save (a crash) keeps the previous snapshot", async () => {
    await saveSnapshot(db(), snapshot([file("a.ts", "old")]));
    const crashing = await openIndexCache(dir);
    if (!crashing.ok) throw new Error("did not open");
    const files = Array.from({ length: 80 }, (_, i) => file(`n${i}.ts`, "new"));
    await expect(
      saveSnapshot(
        crashing.value.db,
        { ...snapshot(files), indexedAt: "2026-03-03T00:00:00.000Z" },
        {
          afterChunk: () => {
            // The process dies: no COMMIT, no ROLLBACK, the handle just goes.
            crashing.value.close();
          },
        },
      ),
    ).rejects.toThrow();
    const loaded = loadCachedSnapshot(db(), ROOT);
    expect(loaded?.indexedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(loaded?.files.map((f) => f.path)).toEqual(["a.ts"]);
  });
});

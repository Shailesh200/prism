import { join, resolve } from "node:path";
import {
  createAnalyzerHost,
  createDefaultPlugins,
  type AnalyzerHost,
} from "@repo-prism/analyzer";
import {
  PrismErrorCode,
  type FileInventoryEntry,
  type IndexCacheStats,
  type IndexProgressEvent,
  type IndexSnapshot,
  type IndexedFile,
  type PrismError,
  type Result,
  err,
  ok,
  partialIndexWarning,
  prismError,
  unsafeRepoId,
} from "@repo-prism/shared";
import { trace } from "@repo-prism/shared/events";
import { openIndexCache, type IndexCacheDb } from "./cache/db.js";
import {
  canReuseCachedFile,
  loadCachedFiles,
  saveSnapshot,
} from "./cache/store.js";
import { inventorySinglePath, inventoryWorkspace } from "./inventory.js";
import { prioritizePackageFirst } from "./package-first.js";
import { resolveWorkspaceRoot } from "./workspace-root.js";

export const DEFAULT_INDEX_CONCURRENCY = 4;

/** Longest the parse loop runs before letting other work in. */
const YIELD_EVERY_MS = 20;

export type IndexJobOptions = {
  readonly concurrency?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (event: IndexProgressEvent) => void;
  readonly maxFileBytes?: number;
  readonly extraIgnorePatterns?: readonly string[];
  /** Inject analyzer host (tests). Default: TypeScript + noop plugins. */
  readonly analyzer?: AnalyzerHost;
  /** Persist / reuse SQLite cache (default true). */
  readonly cache?: boolean;
  /** Override SQLite path (tests). */
  readonly cacheDbPath?: string;
  /**
   * Dirty-set reindex (M-048 / ADR-0026): rehash only these repo-relative paths
   * and merge with cached rows. When set (or deletedPaths set), skips full walk
   * if a prior cache exists; otherwise falls back to full inventory.
   */
  readonly changedPaths?: readonly string[];
  /** Repo-relative paths removed from the workspace. */
  readonly deletedPaths?: readonly string[];
  /**
   * Files of the snapshot this process already holds. A dirty run merges
   * against these instead of re-reading and re-validating every cached row,
   * which at 10k files was most of a single-file reindex (M-095).
   */
  readonly priorFiles?: readonly IndexedFile[];
  /**
   * Cap how many inventory entries are analysed (plan P19). Entries under
   * shallow package roots are kept first; the rest are omitted with a
   * partial-index warning so a first answer can return while a full index
   * continues elsewhere.
   */
  readonly maxAnalyzeFiles?: number;
};

function emit(
  onProgress: IndexJobOptions["onProgress"],
  event: IndexProgressEvent,
): void {
  onProgress?.(event);
}

function cancelled(): PrismError {
  return prismError(PrismErrorCode.CANCELLED, "Index job was cancelled");
}

function assertNotCancelled(
  signal: AbortSignal | undefined,
): Result<true, PrismError> {
  if (signal?.aborted) return err(cancelled());
  return ok(true);
}

function skippedFromInventory(entry: FileInventoryEntry): IndexedFile | null {
  if (entry.status === "skipped_binary") {
    return {
      path: entry.path,
      pluginId: null,
      contentHash: entry.contentHash,
      status: "skipped_binary",
      symbols: [],
      imports: [],
      exports: [],
      references: [],
      diagnostics: [],
    };
  }
  if (entry.status === "skipped_oversized") {
    return {
      path: entry.path,
      pluginId: null,
      contentHash: entry.contentHash,
      status: "skipped_oversized",
      symbols: [],
      imports: [],
      exports: [],
      references: [],
      diagnostics: [],
    };
  }
  return null;
}

async function analyzeOne(
  rootPath: string,
  entry: FileInventoryEntry,
  analyzer: AnalyzerHost,
): Promise<IndexedFile> {
  const skipped = skippedFromInventory(entry);
  if (skipped) return skipped;

  const absolutePath = join(rootPath, entry.path);
  const plugin = analyzer.registry.resolveForPath(absolutePath);
  if (!plugin) {
    return {
      path: entry.path,
      pluginId: null,
      contentHash: entry.contentHash,
      status: "skipped_unsupported",
      symbols: [],
      imports: [],
      exports: [],
      references: [],
      diagnostics: [],
    };
  }

  const analyzed = await analyzer.analyzeFile(absolutePath);
  if (!analyzed.ok) {
    return {
      path: entry.path,
      pluginId: plugin.id,
      contentHash: entry.contentHash,
      status: "failed",
      symbols: [],
      imports: [],
      exports: [],
      references: [],
      diagnostics: [],
      error: {
        code: analyzed.error.code,
        message: analyzed.error.message,
      },
    };
  }

  const value = analyzed.value;
  return {
    path: entry.path,
    pluginId: value.pluginId,
    contentHash: entry.contentHash,
    status: "analyzed",
    symbols: value.symbols.map((s) => ({
      name: s.name,
      kind: s.kind,
      start: s.start,
      end: s.end,
      ...(s.exported === undefined ? {} : { exported: s.exported }),
    })),
    imports: value.imports.map((i) => ({
      source: i.source,
      specifiers: [...i.specifiers],
      ...(typeof i.start === "number" ? { start: i.start } : {}),
      ...(typeof i.end === "number" ? { end: i.end } : {}),
      ...(i.kind === undefined ? {} : { kind: i.kind }),
      ...(i.typeOnly ? { typeOnly: true } : {}),
      ...(i.imported === undefined ? {} : { imported: [...i.imported] }),
    })),
    exports: value.exports.map((e) => ({
      name: e.name,
      kind: e.kind,
      ...(typeof e.start === "number" ? { start: e.start } : {}),
      ...(typeof e.end === "number" ? { end: e.end } : {}),
      ...(e.source === undefined ? {} : { source: e.source }),
      ...(e.typeOnly ? { typeOnly: true } : {}),
      ...(e.importedName === undefined ? {} : { importedName: e.importedName }),
    })),
    references: value.references.map((r) => ({
      name: r.name,
      kind: r.kind,
      start: r.start,
      end: r.end,
      ...(r.via === undefined ? {} : { via: r.via }),
    })),
    diagnostics: value.diagnostics.map((d) => ({
      severity: d.severity,
      message: d.message,
      ...(typeof d.start === "number" ? { start: d.start } : {}),
      ...(typeof d.end === "number" ? { end: d.end } : {}),
    })),
  };
}

async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  worker: (item: T, index: number) => Promise<R>,
): Promise<Result<R[], PrismError>> {
  const results: R[] = [];
  let next = 0;
  let lastYield = performance.now();

  const runWorker = async (): Promise<Result<true, PrismError>> => {
    while (true) {
      const gate = assertNotCancelled(signal);
      if (!gate.ok) return gate;
      const index = next;
      next += 1;
      if (index >= items.length) return ok(true);
      results[index] = await worker(items[index]!, index);
      // Parsing is synchronous: give the daemon's requests a turn (M-101).
      if (performance.now() - lastYield > YIELD_EVERY_MS) {
        await new Promise((resolve) => setImmediate(resolve));
        lastYield = performance.now();
      }
    }
  };

  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  const workers = Array.from({ length: workerCount }, () => runWorker());
  const settled = await Promise.all(workers);
  for (const result of settled) {
    if (!result.ok) return result;
  }
  return ok(results);
}

function cacheStatus(
  filesReused: number,
  filesAnalyzed: number,
  enabled: boolean,
): IndexCacheStats["status"] {
  if (!enabled) return "disabled";
  if (filesAnalyzed === 0 && filesReused > 0) return "hit";
  if (filesReused === 0) return "miss";
  return "partial";
}

/**
 * Full-repository index: inventory → cache match → analyze → snapshot → persist.
 * Per-file analyze failures are recorded; they do not fail the job.
 */
export async function runIndexJob(
  inputPath: string,
  options: IndexJobOptions = {},
): Promise<Result<IndexSnapshot, PrismError>> {
  const started = Date.now();
  const concurrency = options.concurrency ?? DEFAULT_INDEX_CONCURRENCY;
  const cacheEnabled = options.cache !== false;
  const analyzer =
    options.analyzer ??
    createAnalyzerHost({
      plugins: createDefaultPlugins(),
    });

  const gate0 = assertNotCancelled(options.signal);
  if (!gate0.ok) return gate0;

  emit(options.onProgress, {
    phase: "inventory",
    message: "Scanning workspace",
  });

  const dirtyRequested =
    (options.changedPaths !== undefined && options.changedPaths.length > 0) ||
    (options.deletedPaths !== undefined && options.deletedPaths.length > 0);

  let rootPath: string;
  let entries: FileInventoryEntry[];
  const warnings: string[] = [];

  // Open cache early when dirty-set is requested so we can merge prior rows.
  let cacheDb: IndexCacheDb | null = null;
  let cachedFiles = new Map<string, IndexedFile>();

  if (cacheEnabled) {
    const rootResult = await resolveWorkspaceRoot(inputPath);
    if (!rootResult.ok) return rootResult;
    const opened = await openIndexCache(
      resolve(rootResult.value),
      options.cacheDbPath ? { dbPath: options.cacheDbPath } : {},
    );
    if (opened.ok) {
      cacheDb = opened.value;
      cachedFiles =
        dirtyRequested && options.priorFiles && options.priorFiles.length > 0
          ? new Map(options.priorFiles.map((file) => [file.path, file]))
          : loadCachedFiles(cacheDb.db, resolve(rootResult.value));
    } else {
      warnings.push(`cache unavailable: ${opened.error.message}`);
    }
  }

  if (dirtyRequested && cachedFiles.size > 0) {
    const rootResult = await resolveWorkspaceRoot(inputPath);
    if (!rootResult.ok) {
      cacheDb?.close();
      return rootResult;
    }
    rootPath = resolve(rootResult.value);
    const deleted = new Set(
      (options.deletedPaths ?? []).map((p) => p.replace(/\\/g, "/")),
    );
    const changed = [
      ...new Set(
        (options.changedPaths ?? []).map((p) => p.replace(/\\/g, "/")),
      ),
    ].filter((p) => !deleted.has(p));

    const byPath = new Map<string, FileInventoryEntry>();
    for (const [path, cached] of cachedFiles) {
      if (deleted.has(path)) continue;
      byPath.set(path, {
        path,
        sizeBytes: 0,
        mtimeMs: 0,
        hashAlgo: "sha256",
        contentHash: cached.contentHash,
        status:
          cached.status === "skipped_binary" ||
          cached.status === "skipped_oversized"
            ? cached.status
            : "hashed",
      });
    }

    for (const path of changed) {
      const one = await inventorySinglePath(rootPath, path, {
        ...(typeof options.maxFileBytes === "number"
          ? { maxFileBytes: options.maxFileBytes }
          : {}),
        ...(options.extraIgnorePatterns
          ? { extraIgnorePatterns: options.extraIgnorePatterns }
          : {}),
      });
      if (!one.ok) {
        cacheDb?.close();
        return one;
      }
      if (one.value) byPath.set(path, one.value);
      else byPath.delete(path);
    }

    entries = [...byPath.values()].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
    emit(options.onProgress, {
      phase: "inventory",
      filesTotal: entries.length,
      filesDone: entries.length,
      message: `Dirty inventory (${changed.length} changed, ${deleted.size} deleted → ${entries.length} files)`,
    });
  } else {
    const inventory = await inventoryWorkspace(inputPath, {
      ...(typeof options.maxFileBytes === "number"
        ? { maxFileBytes: options.maxFileBytes }
        : {}),
      ...(options.extraIgnorePatterns
        ? { extraIgnorePatterns: options.extraIgnorePatterns }
        : {}),
    });
    if (!inventory.ok) {
      cacheDb?.close();
      return inventory;
    }

    rootPath = inventory.value.rootPath;
    entries = inventory.value.files;

    if (inventory.value.stats.filesIgnored > 0) {
      warnings.push(
        `ignored ${inventory.value.stats.filesIgnored} path(s) via ignore rules`,
      );
    }

    emit(options.onProgress, {
      phase: "inventory",
      filesTotal: entries.length,
      filesDone: entries.length,
      message: `Inventory complete (${entries.length} files)`,
    });

    // If we opened cache before full walk under a different resolve, reload for root.
    if (cacheEnabled && !cacheDb) {
      emit(options.onProgress, {
        phase: "cache",
        message: "Opening local SQLite cache",
      });
      const opened = await openIndexCache(
        rootPath,
        options.cacheDbPath ? { dbPath: options.cacheDbPath } : {},
      );
      if (opened.ok) {
        cacheDb = opened.value;
        cachedFiles = loadCachedFiles(cacheDb.db, rootPath);
      } else {
        warnings.push(`cache unavailable: ${opened.error.message}`);
      }
    } else if (cacheDb && cachedFiles.size === 0) {
      cachedFiles = loadCachedFiles(cacheDb.db, rootPath);
    }
  }

  // The cap counts code files only: skipped and unsupported files are free.
  const isCode = (entry: FileInventoryEntry) =>
    skippedFromInventory(entry) === null &&
    analyzer.registry.resolveForPath(join(rootPath, entry.path)) !== undefined;
  const codeTotal = entries.filter(isCode).length;
  const cap = options.maxAnalyzeFiles ?? 0;
  const partial = cap > 0 && codeTotal > cap;
  if (partial) {
    entries = prioritizePackageFirst(entries, cap, isCode);
    warnings.push(partialIndexWarning(cap, codeTotal));
  }

  const gate1 = assertNotCancelled(options.signal);
  if (!gate1.ok) {
    cacheDb?.close();
    return gate1;
  }

  if (cacheEnabled && cacheDb) {
    emit(options.onProgress, {
      phase: "cache",
      filesTotal: entries.length,
      filesDone: cachedFiles.size,
      message: `Cache loaded (${cachedFiles.size} file row(s))`,
    });
  }

  const reused: IndexedFile[] = [];
  const toAnalyze: FileInventoryEntry[] = [];

  for (const entry of entries) {
    const cached = cachedFiles.get(entry.path);
    // A row cached before a plugin claimed this file (or under another one)
    // is stale even when the content is unchanged (M-109).
    const pluginMoved =
      (cached?.status === "analyzed" ||
        cached?.status === "skipped_unsupported") &&
      cached.pluginId !==
        (analyzer.registry.resolveForPath(join(rootPath, entry.path))?.id ??
          null);
    if (!pluginMoved && canReuseCachedFile(entry.contentHash, cached)) {
      // Refresh hash/status from inventory for skip rows; keep analysis payload.
      reused.push({
        ...cached,
        contentHash: entry.contentHash,
        status:
          entry.status === "skipped_binary" ||
          entry.status === "skipped_oversized"
            ? entry.status
            : cached.status,
      });
    } else {
      toAnalyze.push(entry);
    }
  }

  emit(options.onProgress, {
    phase: "analyze",
    filesTotal: entries.length,
    filesDone: reused.length,
    message:
      toAnalyze.length === 0
        ? "Cache hit — skipping analyze"
        : `Analyzing ${toAnalyze.length} file(s)`,
  });

  let done = reused.length;
  const parseStarted = performance.now();
  const mapped = await mapPool(
    toAnalyze,
    concurrency,
    options.signal,
    async (entry) => {
      const file = await analyzeOne(rootPath, entry, analyzer);
      done += 1;
      emit(options.onProgress, {
        phase: "analyze",
        filesTotal: entries.length,
        filesDone: done,
        path: entry.path,
      });
      return file;
    },
  );
  trace(`index.parse ${toAnalyze.length} file(s)`, parseStarted);
  if (!mapped.ok) {
    cacheDb?.close();
    return mapped;
  }

  const files = [...reused, ...mapped.value]
    .slice()
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const filesIndexed = files.filter((f) => f.status === "analyzed").length;
  const filesSkipped = files.filter((f) => f.status !== "analyzed").length;
  const failed = files.filter((f) => f.status === "failed").length;
  if (failed > 0) {
    warnings.push(`${failed} file(s) failed analysis (recorded in snapshot)`);
  }

  const cacheStats: IndexCacheStats = {
    status: cacheStatus(reused.length, mapped.value.length, cacheEnabled),
    filesReused: reused.length,
    filesAnalyzed: mapped.value.length,
  };
  if (cacheStats.status === "hit") {
    warnings.push(
      `cache-hit: reused ${cacheStats.filesReused}/${entries.length} file(s)`,
    );
  }

  const indexedAt = new Date().toISOString();
  const snapshot: IndexSnapshot = {
    repoId: unsafeRepoId(`repo:${rootPath}`),
    rootPath,
    indexedAt,
    files,
    stats: {
      filesTotal: files.length,
      filesIndexed,
      filesSkipped,
      durationMs: Date.now() - started,
    },
    warnings,
    cache: cacheStats,
  };

  if (cacheDb) {
    try {
      // A partial index keeps the cached rows it did not visit.
      const saveStarted = performance.now();
      await saveSnapshot(cacheDb.db, snapshot, { prune: !partial });
      trace("index.save", saveStarted);
      emit(options.onProgress, {
        phase: "finalize",
        filesTotal: files.length,
        filesDone: files.length,
        message: "Index snapshot persisted to SQLite",
      });
    } catch (cause) {
      warnings.push(`cache write failed: ${String(cause)}`);
      emit(options.onProgress, {
        phase: "finalize",
        filesTotal: files.length,
        filesDone: files.length,
        message: "Index snapshot ready (cache write failed)",
      });
    } finally {
      cacheDb.close();
    }
  } else {
    emit(options.onProgress, {
      phase: "finalize",
      filesTotal: files.length,
      filesDone: files.length,
      message: "Index snapshot ready",
    });
  }

  return ok({
    ...snapshot,
    warnings,
  });
}

/** Derive the lightweight Core/MCP summary DTO from a full snapshot. */
export function snapshotToSummary(snapshot: IndexSnapshot) {
  return {
    repoId: snapshot.repoId,
    rootPath: snapshot.rootPath,
    indexedAt: snapshot.indexedAt,
    stats: snapshot.stats,
    warnings: [...snapshot.warnings],
  };
}

/**
 * A workspace over the last snapshot the index saved, without indexing
 * (M-101). The daemon's worker uses it to build the hook snapshot and the
 * repo map off the thread that answers requests; it never writes the cache.
 */
import { resolve } from "node:path";
import { loadCachedSnapshot, openIndexCache } from "@repo-prism/indexer";
import {
  type PrismError,
  PrismErrorCode,
  type Result,
  err,
  ok,
  prismError,
} from "@repo-prism/shared";
import { Prism } from "./prism.js";
import type { PrismWorkspace } from "./workspace.js";

export async function openCachedRepository(
  rootPath: string,
): Promise<Result<PrismWorkspace, PrismError>> {
  const root = resolve(rootPath);
  const cache = await openIndexCache(root);
  if (!cache.ok) return cache;
  let snapshot;
  try {
    snapshot = loadCachedSnapshot(cache.value.db, root);
  } finally {
    cache.value.close();
  }
  if (!snapshot)
    return err(
      prismError(PrismErrorCode.INDEX_REQUIRED, "No saved index for this root"),
    );
  const saved = snapshot;
  const opened = Prism.create({
    ports: {
      indexer: { id: "cached-snapshot", indexWorkspace: async () => ok(saved) },
    },
  }).openRepository(root);
  if (!opened.ok) return opened;
  const indexed = await opened.value.index();
  if (!indexed.ok) {
    opened.value.close();
    return err(indexed.error);
  }
  return opened;
}

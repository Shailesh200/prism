/**
 * One workspace per process, opened and indexed on first use (M-026).
 *
 * Indexing during `initialize` would make every handshake look slow — and a
 * slow handshake reads as a broken server — so the cost is paid on the first
 * tool call instead, and only once. An agent that calls six tools indexes once.
 *
 * Progress is optional: when provided, Core's index `onProgress` is forwarded
 * so MCP clients can show "indexing…" instead of looking hung.
 */

import { stat } from "node:fs/promises";
import { recordEvent } from "@repo-prism/shared/events";
import { Prism, type PrismWorkspace } from "@repo-prism/core";
import {
  PrismErrorCode,
  type IndexProgressEvent,
  type PrismError,
  type Result,
  err,
  ok,
  prismError,
} from "@repo-prism/shared";

export type WorkspaceSession = {
  /** The opened, indexed workspace. Indexes on the first call only. */
  ready(): Promise<Result<PrismWorkspace, PrismError>>;
  /** Whether the workspace has been opened yet (for tests and diagnostics). */
  isOpen(): boolean;
  close(): void;
};

/** How long a tool call waits for the first index before answering. */
const INDEX_ANSWER_MS = 2_000;

export const STILL_INDEXING =
  "Still indexing this repository. The index keeps running; call again in a moment.";

export type SessionOptions = {
  /** Absolute path, or a getter so MCP roots can rebind before first open. */
  readonly root: string | (() => string);
  /** Injectable for tests; defaults to the real Core client. */
  readonly openWorkspace?: (root: string) => Result<PrismWorkspace, PrismError>;
  /** Forwarded during the first index so clients can show progress. */
  readonly onIndexProgress?: (event: IndexProgressEvent) => void;
  /** Test override for how long `ready` waits on the first index. */
  readonly indexWaitMs?: number;
};

function defaultOpen(root: string): Result<PrismWorkspace, PrismError> {
  return Prism.create().openRepository(root);
}

/**
 * Create the session. Nothing happens until `ready()` is awaited — construction
 * must stay cheap because it runs before the client has finished connecting.
 */
export function createWorkspaceSession(
  options: SessionOptions,
): WorkspaceSession {
  const open = options.openWorkspace ?? defaultOpen;

  let workspace: PrismWorkspace | undefined;
  // Cached so that concurrent first calls await one index rather than racing
  // into several. Cleared on failure so a transient error is retryable.
  let pending: Promise<Result<PrismWorkspace, PrismError>> | undefined;

  function rootPath(): string {
    return typeof options.root === "function" ? options.root() : options.root;
  }

  async function openAndIndex(): Promise<Result<PrismWorkspace, PrismError>> {
    const root = rootPath();
    const directory = await assertDirectory(root);
    if (!directory.ok) return directory;

    const opened = open(root);
    if (!opened.ok) return opened;

    options.onIndexProgress?.({
      phase: "inventory",
      message: "Indexing workspace…",
    });

    const indexed = await opened.value.index({
      onProgress: (event) => options.onIndexProgress?.(event),
    });
    if (!indexed.ok) {
      opened.value.close();
      return err(indexed.error);
    }

    workspace = opened.value;
    // The snapshot and lens seed are for hooks. They used to run before the
    // first tool could answer, which held the agent until both finished.
    void import("./safety/snapshot.js")
      .then(({ refreshHookSnapshot }) => refreshHookSnapshot(opened.value))
      .catch((error: unknown) => {
        recordEvent({
          event: "session.snapshot",
          outcome: "degraded",
          reason: error instanceof Error ? error.message : String(error),
          workspace: opened.value.rootPath,
        });
      });
    void import("@repo-prism/shared/lens-store")
      .then(({ seedLenses }) => seedLenses(opened.value))
      .catch((error: unknown) => {
        recordEvent({
          event: "session.seed_lenses",
          outcome: "degraded",
          reason: error instanceof Error ? error.message : String(error),
          workspace: opened.value.rootPath,
        });
      });
    return ok(opened.value);
  }

  return {
    async ready() {
      if (workspace !== undefined) return ok(workspace);
      if (pending === undefined) {
        pending = openAndIndex().finally(() => {
          // Only keep the memo when it produced a workspace; a failed open
          // should not poison every later call in a long-lived process.
          if (workspace === undefined) pending = undefined;
        });
      }
      const waitMs = options.indexWaitMs ?? INDEX_ANSWER_MS;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const raced = await Promise.race([
        pending.then((result) => ({ kind: "done" as const, result })),
        new Promise<{ kind: "wait" }>((resolve) => {
          timer = setTimeout(() => resolve({ kind: "wait" }), waitMs);
        }),
      ]);
      clearTimeout(timer);
      if (raced.kind === "wait") {
        return err(prismError(PrismErrorCode.INDEX_REQUIRED, STILL_INDEXING));
      }
      return raced.result;
    },
    isOpen() {
      return workspace !== undefined;
    },
    close() {
      workspace?.close();
      workspace = undefined;
      pending = undefined;
    },
  };
}

async function assertDirectory(
  root: string,
): Promise<Result<true, PrismError>> {
  try {
    const stats = await stat(root);
    if (!stats.isDirectory()) {
      return err(
        prismError(
          PrismErrorCode.INVALID_PATH,
          `Workspace path is not a directory: ${root}`,
        ),
      );
    }
    return ok(true);
  } catch (cause) {
    return err(
      prismError(
        PrismErrorCode.INVALID_PATH,
        `Workspace path is not readable: ${root}`,
        { cause: String(cause) },
      ),
    );
  }
}

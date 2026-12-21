/**
 * Parallel agents (M-104 D2): which live session expects or edits which
 * files, per repository. Worktrees of one repository share a table, keyed by
 * the git common dir. A session idle for 30 minutes drops out. In memory in
 * the daemon only; nothing leaves the machine.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { canonicalRoot } from "@repo-prism/shared/prism-home";

export const CLAIM_IDLE_MS = 30 * 60 * 1000;

export type Claim = {
  readonly sessionId: string;
  /** The checkout the session works in. */
  readonly worktree: string;
  /** Files it expects to touch (prepare_change) or touched (edits). */
  readonly files: readonly string[];
  /** The subset it actually edited. */
  readonly edited: readonly string[];
  readonly since: number;
  readonly lastSeen: number;
};

export type ClaimConflict = {
  readonly file: string;
  readonly sessionId: string;
  readonly worktree: string;
  readonly edited: boolean;
  readonly since: number;
};

/**
 * The git common dir of `root`: `.git` itself, or for a linked worktree the
 * main repository's `.git` (read from the `gitdir:` file, no git spawn).
 */
export function gitCommonDir(root: string): string {
  const dotGit = join(root, ".git");
  try {
    if (statSync(dotGit).isDirectory()) return canonicalRoot(dotGit);
    const gitdir = /^gitdir:\s*(.+)$/m
      .exec(readFileSync(dotGit, "utf8"))?.[1]
      ?.trim();
    if (!gitdir) return canonicalRoot(root);
    const dir = isAbsolute(gitdir) ? gitdir : resolve(root, gitdir);
    try {
      const common = readFileSync(join(dir, "commondir"), "utf8").trim();
      return canonicalRoot(resolve(dir, common));
    } catch {
      return canonicalRoot(dirname(dirname(dir))); // `.git/worktrees/<name>`
    }
  } catch {
    return canonicalRoot(root); // not a git checkout: the folder is the key
  }
}

/**
 * Ids Prism makes up when the host gave none (`mcp-<pid>-…`) cannot be told
 * apart from the same agent's hook id, so they only count across worktrees.
 */
const fallbackId = (id: string) => id.startsWith("mcp-");

export function createClaimsTable(
  options: { readonly idleMs?: number; readonly now?: () => number } = {},
) {
  const idleMs = options.idleMs ?? CLAIM_IDLE_MS;
  const now = options.now ?? Date.now;
  const repos = new Map<string, Map<string, Claim>>();

  function live(repo: string): Map<string, Claim> {
    const table = repos.get(repo) ?? new Map<string, Claim>();
    repos.set(repo, table);
    for (const [id, claim] of table) {
      if (now() - claim.lastSeen > idleMs) table.delete(id);
    }
    return table;
  }

  return {
    /**
     * Record `files` (expected) and `edited` for this session, then list the
     * other live sessions holding any of them. `against: "edited"` compares
     * only with files others edited (guard_session).
     */
    claim(input: {
      readonly root: string;
      readonly sessionId: string;
      readonly files?: readonly string[];
      readonly edited?: readonly string[];
      readonly against?: "files" | "edited";
    }): ClaimConflict[] {
      const worktree = canonicalRoot(input.root);
      const table = live(gitCommonDir(worktree));
      const prior = table.get(input.sessionId);
      const edited = [
        ...new Set([...(prior?.edited ?? []), ...(input.edited ?? [])]),
      ];
      const mine = [
        ...new Set([
          ...(prior?.files ?? []),
          ...(input.files ?? []),
          ...edited,
        ]),
      ];
      const at = now();
      table.set(input.sessionId, {
        sessionId: input.sessionId,
        worktree,
        files: mine,
        edited,
        since: prior?.since ?? at,
        lastSeen: at,
      });
      const asked = new Set([...(input.files ?? []), ...(input.edited ?? [])]);
      const conflicts: ClaimConflict[] = [];
      for (const other of table.values()) {
        if (other.sessionId === input.sessionId) continue;
        if (
          other.worktree === worktree &&
          (fallbackId(other.sessionId) || fallbackId(input.sessionId))
        )
          continue;
        const theirs = input.against === "edited" ? other.edited : other.files;
        for (const file of theirs) {
          if (!asked.has(file)) continue;
          conflicts.push({
            file,
            sessionId: other.sessionId,
            worktree: other.worktree,
            edited: other.edited.includes(file),
            since: other.since,
          });
        }
      }
      return conflicts;
    },
    /** Live claims for `root`'s repository (every worktree). */
    list(root: string): Claim[] {
      return [...live(gitCommonDir(canonicalRoot(root))).values()];
    },
  };
}

export type ClaimsTable = ReturnType<typeof createClaimsTable>;

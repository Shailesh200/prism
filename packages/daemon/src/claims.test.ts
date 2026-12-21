import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClaimsTable, gitCommonDir } from "./claims.js";

/** A repository with a linked worktree, laid out the way git writes it. */
function repoWithWorktree() {
  // .native, like claims.ts: Windows short names (RUNNER~1) expand to the long form.
  const base = realpathSync.native(
    mkdtempSync(join(tmpdir(), "prism-claims-")),
  );
  const main = join(base, "main");
  const wt = join(base, "wt");
  mkdirSync(join(main, ".git", "worktrees", "wt"), { recursive: true });
  writeFileSync(join(main, ".git", "worktrees", "wt", "commondir"), "../..\n");
  mkdirSync(wt);
  writeFileSync(
    join(wt, ".git"),
    `gitdir: ${join(main, ".git", "worktrees", "wt")}\n`,
  );
  return { main, wt };
}

describe("claims table (M-104 parallel agents)", () => {
  it("keys worktrees of one repository by the git common dir", () => {
    const { main, wt } = repoWithWorktree();
    expect(gitCommonDir(wt)).toBe(gitCommonDir(main));
    expect(gitCommonDir(main)).toBe(join(main, ".git"));
  });

  it("warns a session about files another live session holds, across worktrees", () => {
    const { main, wt } = repoWithWorktree();
    const table = createClaimsTable({ now: () => 1_000 });
    expect(
      table.claim({ root: main, sessionId: "a", files: ["src/x.ts"] }),
    ).toEqual([]);
    const seen = table.claim({
      root: wt,
      sessionId: "b",
      files: ["src/x.ts", "src/y.ts"],
    });
    expect(seen).toEqual([
      {
        file: "src/x.ts",
        sessionId: "a",
        worktree: main,
        edited: false,
        since: 1_000,
      },
    ]);
  });

  it("guard compares only with files others edited", () => {
    const { main, wt } = repoWithWorktree();
    const table = createClaimsTable();
    table.claim({ root: main, sessionId: "a", files: ["src/x.ts"] });
    table.claim({ root: main, sessionId: "a", edited: ["src/y.ts"] });
    const out = table.claim({
      root: wt,
      sessionId: "mcp-1-1",
      edited: ["src/x.ts", "src/y.ts"],
      against: "edited",
    });
    expect(out.map((c) => [c.file, c.edited])).toEqual([["src/y.ts", true]]);
  });

  it("never flags a session against itself, nor a made-up id in its own checkout", () => {
    const { main } = repoWithWorktree();
    const table = createClaimsTable();
    table.claim({ root: main, sessionId: "host-1", edited: ["a.ts"] });
    expect(
      table.claim({ root: main, sessionId: "host-1", files: ["a.ts"] }),
    ).toEqual([]);
    // The same agent's MCP server has no host id: same checkout, no warning.
    expect(
      table.claim({ root: main, sessionId: "mcp-9-9", files: ["a.ts"] }),
    ).toEqual([]);
    // Two host sessions in one checkout do conflict.
    expect(
      table.claim({ root: main, sessionId: "host-2", files: ["a.ts"] }),
    ).toHaveLength(1);
  });

  it("drops a session idle for 30 minutes", () => {
    const { main, wt } = repoWithWorktree();
    let now = 0;
    const table = createClaimsTable({ now: () => now });
    table.claim({ root: main, sessionId: "a", files: ["a.ts"] });
    now = 30 * 60 * 1000 + 1;
    expect(table.claim({ root: wt, sessionId: "b", files: ["a.ts"] })).toEqual(
      [],
    );
    expect(table.list(main).map((c) => c.sessionId)).toEqual(["b"]);
  });
});

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeReceipt } from "@repo-prism/shared";
import { recordLensReviews } from "@repo-prism/shared/lens-store";
import { workspacePrismDir } from "@repo-prism/shared/prism-home";
import { writeStoredReceipt } from "@repo-prism/shared/receipt-store";
import { describe, expect, it } from "vitest";
import { latestHandoff, writeHandoffNote } from "./handoff.js";

function fresh() {
  const home = mkdtempSync(join(tmpdir(), "prism-handoff-home-"));
  const root = mkdtempSync(join(tmpdir(), "prism-handoff-repo-"));
  return { root, env: { PRISM_HOME: home } as NodeJS.ProcessEnv };
}

const receipt = (over: Partial<ChangeReceipt>): ChangeReceipt => ({
  id: "abcdef1234",
  diffHash: "h",
  generatedAt: new Date().toISOString(),
  verdict: "not_proven",
  reason: "untested",
  checksState: "done",
  touched: {
    files: ["src/a.ts"],
    totalFiles: 1,
    dependents: 2,
    truncated: false,
  },
  checks: [],
  testMode: "none",
  testFiles: [],
  notProven: [{ path: "src/a.ts", reason: "no test reaches it" }],
  unsupported: [],
  flags: [],
  proof: {
    command: "npx vitest run src/a.test.ts",
    cwd: ".",
    proves: ["src/a.ts"],
  },
  sessionId: "sess-1",
  durationMs: 5,
  ...over,
});

describe("handoff notes (M-104 D3)", () => {
  it("writes changed files, the verdict, what is unproven, decisions and the next step", async () => {
    const { root, env } = fresh();
    const dir = join(workspacePrismDir(root, env), "hooks");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "session.json"),
      JSON.stringify({
        sessionId: "sess-1",
        startedAt: "2000-01-01T00:00:00.000Z",
        dirty: [],
      }),
    );
    writeStoredReceipt(root, receipt({}), env);
    await recordLensReviews(
      root,
      "session diff",
      [],
      [
        {
          lens: "architect",
          verdict: "pass",
          reasoning: "Keeps the boundary.",
        },
      ],
      env,
    ).catch(() => []);
    const note = await writeHandoffNote(root, { env });
    expect(note.sessionId).toBe("sess-1");
    expect(note.path).toBe(
      join(workspacePrismDir(root, env), "handoff", "sess-1.md"),
    );
    const text = readFileSync(note.path, "utf8");
    expect(text).toContain("## Changed files\n\n- src/a.ts");
    expect(text).toContain("NOT PROVEN (untested) (receipt abcdef1234)");
    expect(text).toContain("- src/a.ts: no test reaches it");
    expect(text).toContain(
      "Run `npx vitest run src/a.test.ts` to prove src/a.ts.",
    );
    expect(latestHandoff(root, env)).toEqual({
      path: note.path,
      verdict: "NOT PROVEN (untested) (receipt abcdef1234)",
    });
    // The session's own note is not "the last session's".
    expect(latestHandoff(root, env, "sess-1")).toBeNull();
  });

  it("--out writes where the user picks", async () => {
    const { root, env } = fresh();
    const out = join(root, "share", "handoff.md");
    const note = await writeHandoffNote(root, { env, out, sessionId: "x/y" });
    expect(note.path).toBe(out);
    expect(readFileSync(out, "utf8")).toContain("Session x/y");
    expect(readFileSync(out, "utf8")).toContain("No receipt yet.");
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangeReceipt } from "@repo-prism/shared";
import { readLensStore } from "@repo-prism/shared/lens-store";
import { writeStoredReceipt } from "@repo-prism/shared/receipt-store";
import { Prism } from "../prism.js";
import { pastMissReasons, readDiffRanges, scanOutcomes } from "./outcomes.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "prism-outcomes-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  git(root, "config", "commit.gpgsign", "false");
  const lines = Array.from(
    { length: 20 },
    (_, i) => `export const v${i} = ${i};`,
  );
  writeFileSync(join(root, "a.ts"), `${lines.join("\n")}\n`);
  writeFileSync(
    join(root, "b.ts"),
    'import { v1 } from "./a";\nexport const b = v1;\n',
  );
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "init");
  return root;
}

function shipReceipt(
  id: string,
  ranges: NonNullable<ChangeReceipt["touched"]["ranges"]>,
  head: string,
  at: Date,
): ChangeReceipt {
  return {
    id,
    diffHash: "d",
    generatedAt: at.toISOString(),
    verdict: "proven",
    checksState: "done",
    touched: {
      files: ["a.ts"],
      totalFiles: 1,
      dependents: 0,
      truncated: false,
      ranges,
    },
    head,
    checks: [],
    testMode: "scoped",
    testFiles: [],
    notProven: [],
    unsupported: [],
    flags: [],
    lenses: [{ lens: "dev", verdict: "pass", summary: "ok" }],
    durationMs: 1,
  };
}

function edit(root: string, line: number, text: string): void {
  const path = join(root, "a.ts");
  const lines = execFileSync("cat", [path], { encoding: "utf8" }).split("\n");
  lines[line - 1] = text;
  writeFileSync(path, lines.join("\n"));
}

describe("learning from outcomes (M-105)", () => {
  it("records a fix commit on lines a SHIP receipt covered, once, and feeds prepare and review", async () => {
    const root = repo();
    const head = git(root, "rev-parse", "HEAD").trim();
    // The agent's change, before it is committed: the receipt keeps its lines.
    edit(root, 5, "export const v4 = 40;");
    const diff = readDiffRanges(root, ["a.ts"]);
    expect(diff?.head).toBe(head);
    expect(diff?.ranges).toEqual([{ path: "a.ts", start: 5, end: 5 }]);
    writeStoredReceipt(
      root,
      shipReceipt(
        "aaaaaaaa11111111",
        diff!.ranges,
        head,
        new Date(Date.now() - 60_000),
      ),
    );
    git(root, "commit", "-q", "-am", "feat: change v4");
    // Unrelated fix elsewhere, then a non-fix commit on the same line: no miss.
    edit(root, 18, "export const v17 = 170;");
    git(root, "commit", "-q", "-am", "fix: v17");
    edit(root, 5, "export const v4 = 41;");
    git(root, "commit", "-q", "-am", "chore: tweak v4");
    // The fix that touches the SHIP-covered line.
    edit(root, 5, "export const v4 = 4;");
    git(root, "commit", "-q", "-am", "fix(a): v4 was wrong");
    const fix = git(root, "rev-parse", "HEAD").trim();

    const first = await scanOutcomes(root);
    expect(first.misses).toHaveLength(1);
    expect(first.misses[0]).toMatchObject({
      commit: fix.slice(0, 12),
      kind: "fix",
      path: "a.ts",
      lenses: ["dev"],
      receiptId: "aaaaaaaa11111111",
    });
    expect((await scanOutcomes(root)).misses).toEqual([]);
    const store = await readLensStore(root);
    expect(store.misses).toHaveLength(1);
    expect(store.learnedThrough).toBe(fix);

    const reasons = await pastMissReasons(root);
    expect(reasons.get("a.ts")).toBe(
      `past miss: ${fix.slice(0, 7)} fixed a change Prism passed`,
    );

    const opened = Prism.create().openRepository(root);
    if (!opened.ok) throw new Error(opened.error.message);
    await opened.value.index();
    const prep = await opened.value.prepareChange({
      task: "change v4 in a.ts",
    });
    if (!prep.ok) throw new Error(prep.error.message);
    const file = prep.value.pack.files.find((f) => f.path === "a.ts");
    expect(file?.why).toContain(reasons.get("a.ts"));
    const review = await opened.value.reviewChanges({
      paths: ["a.ts", "b.ts"],
    });
    if (!review.ok) throw new Error(review.error.message);
    const blast = await opened.value.blastRadius({ kind: "file", id: "a.ts" });
    if (!blast.ok) throw new Error(blast.error.message);
    const a = review.value.items.find((i) => i.path === "a.ts");
    const b = review.value.items.find((i) => i.path === "b.ts");
    expect(a?.risk).toBe(Math.min(100, blast.value.risk + 20));
    const blastB = await opened.value.blastRadius({ kind: "file", id: "b.ts" });
    if (!blastB.ok) throw new Error(blastB.error.message);
    expect(b?.risk).toBe(blastB.value.risk);
    opened.value.close();
  });

  it("records a revert, and ignores a receipt older than 30 days", async () => {
    const root = repo();
    const head = git(root, "rev-parse", "HEAD").trim();
    edit(root, 3, "export const v2 = 20;");
    const diff = readDiffRanges(root, ["a.ts"])!;
    writeStoredReceipt(
      root,
      shipReceipt(
        "bbbbbbbb22222222",
        diff.ranges,
        head,
        new Date(Date.now() - 60_000),
      ),
    );
    writeStoredReceipt(
      root,
      shipReceipt(
        "cccccccc33333333",
        diff.ranges,
        "0".repeat(40),
        new Date(Date.now() - 40 * 86_400_000),
      ),
    );
    git(root, "commit", "-q", "-am", "feat: v2");
    git(root, "revert", "--no-edit", "HEAD");
    const scan = await scanOutcomes(root);
    expect(scan.misses.map((m) => [m.kind, m.receiptId])).toEqual([
      ["revert", "bbbbbbbb22222222"],
    ]);
  });
});

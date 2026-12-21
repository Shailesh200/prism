import { describe, expect, it } from "vitest";
import { outcomeKind, parseUnifiedHunks } from "./outcomes.js";

describe("parseUnifiedHunks (M-105)", () => {
  it("reads old and new ranges per file, including pure inserts and deletions", () => {
    const text = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -3,2 +3,3 @@ x",
      "@@ -10,0 +12 @@",
      "diff --git a/gone.ts b/gone.ts",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1,4 +0,0 @@",
      "--- /dev/null",
      "+++ b/new.ts",
      "@@ -0,0 +1,2 @@",
    ].join("\n");
    const files = parseUnifiedHunks(text);
    expect(files.get("src/a.ts")).toEqual({
      old: [
        [3, 4],
        [10, 10],
      ],
      new: [
        [3, 5],
        [12, 12],
      ],
    });
    expect(files.get("gone.ts")?.old).toEqual([[1, 4]]);
    expect(files.get("new.ts")?.new).toEqual([[1, 2]]);
  });
});

describe("outcomeKind (M-105)", () => {
  it("tells reverts and fixes from other commits", () => {
    expect(outcomeKind('Revert "feat: x"', "")).toBe("revert");
    expect(outcomeKind("undo", "This reverts commit 1234567abc.")).toBe(
      "revert",
    );
    expect(outcomeKind("fix: off by one", "")).toBe("fix");
    expect(outcomeKind("fix(core)!: x", "")).toBe("fix");
    expect(outcomeKind("Hotfix for login", "")).toBe("fix");
    expect(outcomeKind("bug in parser", "")).toBe("fix");
    expect(outcomeKind("feat: prefix fixture", "")).toBeNull();
    expect(outcomeKind("debug logging", "")).toBeNull();
  });
});

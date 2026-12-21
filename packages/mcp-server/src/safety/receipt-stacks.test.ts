import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VerifyRunner } from "@repo-prism/checks";
import { renderReceipt, type ChangeReceipt } from "@repo-prism/shared";
import { afterEach, describe, expect, it } from "vitest";
import { completeReceipt, receiptVerdict } from "./receipt.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function structural(): ChangeReceipt {
  return {
    id: "r1",
    diffHash: "h",
    generatedAt: new Date().toISOString(),
    verdict: "not_proven",
    reason: "still_running",
    checksState: "pending",
    touched: { files: [], totalFiles: 0, dependents: 0, truncated: false },
    checks: [],
    testMode: "none",
    testFiles: ["tests/test_foo.py"],
    notProven: [],
    unsupported: ["app/foo.py"],
    flags: [],
    durationMs: 1,
  };
}

function plan(root: string) {
  return {
    root,
    files: [],
    sessionPaths: ["app/foo.py", "Dockerfile"],
    tests: [],
    sourcesWithoutTests: [],
    proofCandidates: null,
    stacks: [
      {
        stack: "pytest" as const,
        cwd: "",
        files: ["app/foo.py"],
        tests: ["tests/test_foo.py"],
        testMode: "scoped" as const,
        steps: [
          {
            name: "test (pytest)",
            kind: "argv" as const,
            argv: ["python3", "-m", "pytest", "-q", "tests/test_foo.py"] as [
              string,
              ...string[],
            ],
          },
        ],
        skipped: [],
      },
      {
        stack: "hadolint" as const,
        cwd: "",
        files: ["Dockerfile"],
        tests: [],
        testMode: "none" as const,
        steps: [],
        skipped: [{ name: "hadolint", reason: "hadolint not on PATH" }],
      },
    ],
  };
}

describe("receipt: proof for other stacks (M-108 C5)", () => {
  it("a passing scoped pytest proves the Python file; a skipped check is shown with its reason", async () => {
    const root = mkdtempSync(join(tmpdir(), "prism-receipt-stacks-"));
    dirs.push(root);
    const run: VerifyRunner = async () => ({ ok: true, output: "" });
    const done = await completeReceipt(
      { receipt: structural(), plan: plan(root) },
      { run, baseline: false },
    );
    expect(done.verdict).toBe("proven");
    expect(done.testMode).toBe("scoped");
    expect(done.checks.map((c) => [c.name, c.status, c.detail])).toEqual([
      ["test (pytest)", "passed", ""],
      ["hadolint", "skipped", "hadolint not on PATH"],
    ]);
    expect(renderReceipt(done)).toContain(
      "Skipped         hadolint — hadolint not on PATH",
    );
  });

  it("a failing stack test blocks", async () => {
    const root = mkdtempSync(join(tmpdir(), "prism-receipt-stacks-"));
    dirs.push(root);
    const run: VerifyRunner = async () => ({
      ok: false,
      output: "FAILED tests/test_foo.py::test_x - AssertionError",
    });
    const done = await completeReceipt(
      { receipt: structural(), plan: plan(root) },
      { run, baseline: false },
    );
    expect(done.verdict).toBe("failed");
  });

  it("while stack checks are queued the structural verdict waits", () => {
    expect(
      receiptVerdict({
        checks: [],
        checksState: "pending",
        testMode: "skipped",
        supportedChanged: 0,
        unsupported: 1,
        selectedTests: 0,
        sourcesWithoutTests: 0,
        missingDependencies: false,
        stackPending: true,
      }),
    ).toEqual({ verdict: "not_proven", reason: "still_running" });
  });
});

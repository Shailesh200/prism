/**
 * M-109: DevOps soft edges, SFC parsing and the text fallback, end to end
 * through Core on a fixture with known edges.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BlastRadiusReportSchema } from "@repo-prism/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prism } from "./prism.js";
import type { PrismWorkspace } from "./workspace.js";

const fixture = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "intelligence",
  "fixtures",
  "m109-devops",
);

let ws: PrismWorkspace;

beforeAll(async () => {
  const opened = Prism.create().openRepository(fixture);
  if (!opened.ok) throw new Error(opened.error.message);
  ws = opened.value;
  const indexed = await ws.index();
  if (!indexed.ok) throw new Error(indexed.error.message);
});

afterAll(() => ws.close());

async function affected(path: string) {
  const res = await ws.blastRadius({ kind: "file", id: path });
  if (!res.ok) throw new Error(res.error.message);
  expect(BlastRadiusReportSchema.safeParse(res.value).success).toBe(true);
  return res.value;
}

describe("M-109 DevOps, SFC and text fallback through Core", () => {
  it("a script run by a GitHub workflow names the workflow in blast_radius", async () => {
    const report = await affected("scripts/deploy.sh");
    expect(report.affectedFiles.map((f) => f.path)).toContain(
      ".github/workflows/deploy.yml",
    );
  });

  it("changing a Terraform module names its caller", async () => {
    const report = await affected("infra/modules/net/main.tf");
    expect(report.affectedFiles.map((f) => f.path)).toContain("infra/main.tf");
    expect(report.confidence).toBe("parsed");
  });

  it("a sourced shell library is a text-confidence import of its script", async () => {
    const report = await affected("scripts/lib.sh");
    expect(report.affectedFiles.map((f) => f.path)).toContain(
      "scripts/deploy.sh",
    );
    expect(report.confidence).toBe("text");
    expect(report.coverageLimitations?.at(-1)).toMatch(
      /^Text-only .*scripts\/deploy\.sh/,
    );
  });

  it("Python relative imports resolve, parsed since M-106", async () => {
    const report = await affected("tools/helpers.py");
    expect(report.affectedFiles.map((f) => f.path)).toContain("tools/gen.py");
    expect(report.confidence).toBe("parsed");
  });

  it("SFC imports resolve both ways: TS → .vue → .vue and .svelte/.astro → TS", async () => {
    expect(
      (await affected("src/components/MyButton.vue")).affectedFiles.map(
        (f) => f.path,
      ),
    ).toEqual(expect.arrayContaining(["src/App.vue", "src/index.ts"]));
    expect(
      (await affected("lib/util.ts")).affectedFiles.map((f) => f.path),
    ).toEqual(
      expect.arrayContaining([
        "src/App.vue",
        "src/Widget.svelte",
        "src/pages/index.astro",
      ]),
    );
  });

  it("a stylesheet imported from TS and @use'd by Sass names both importers", async () => {
    expect(
      (await affected("styles/main.scss")).affectedFiles.map((f) => f.path),
    ).toContain("src/index.ts");
    expect(
      (await affected("styles/_base.scss")).affectedFiles.map((f) => f.path),
    ).toContain("styles/main.scss");
  });

  it("the setup report names each language with its parse confidence (F4)", async () => {
    const setup = await ws.getSetupReport();
    if (!setup.ok) throw new Error(setup.error.message);
    const byLanguage = new Map(
      setup.value.languages.map((l) => [l.language, l.confidence]),
    );
    expect(byLanguage.get("Vue")).toBe("parsed");
    expect(byLanguage.get("Terraform")).toBe("parsed");
    expect(byLanguage.get("Python")).toBe("parsed"); // tree-sitter (M-106)
    expect(byLanguage.get("Shell")).toBe("text");
    // No scripts in the fixture's package.json: said, not invented.
    expect(setup.value.missingChecks.map((c) => c.name)).toContain("test");
  });

  it("graph find reports DevOps symbols and the confidence of their files", async () => {
    const tf = await ws.graph({ mode: "find", name: "module.net" });
    if (!tf.ok) throw new Error(tf.error.message);
    expect(tf.value.nodes.map((n) => n.path)).toContain("infra/main.tf");
    expect(tf.value.confidence).toBe("parsed");
    const py = await ws.graph({ mode: "find", name: "Generator" });
    if (!py.ok) throw new Error(py.error.message);
    expect(py.value.nodes.map((n) => n.path)).toContain("tools/gen.py");
    expect(py.value.confidence).toBe("parsed"); // tree-sitter (M-106)
  });
});

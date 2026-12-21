import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addManualGuideline,
  detectGuidelineHost,
  guidelineEntries,
  guidelinesForMode,
  readManualGuidelines,
  readSetupGuidance,
  removeManualGuideline,
  skillInstalled,
  tagSection,
} from "./collect.js";
import { discoverGuidelineFiles, splitSections } from "./discover.js";

let root: string;
let home: string;
let env: NodeJS.ProcessEnv;

function put(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "prism-guidelines-"));
  home = mkdtempSync(join(tmpdir(), "prism-guidelines-home-"));
  env = { PRISM_HOME: join(home, ".prism"), HOME: home };
  put(
    "CONTRIBUTING.md",
    "# Contributing\n\nBe kind.\n\n## Tests\n\nEvery fix ships with a regression test.\n\n## Naming\n\nUse camelCase for functions.\n",
  );
  put("CLAUDE.md", "# Rules\n\n## Do not\n\nNever push to main.\n");
  put("AGENTS.md", "# Agents\n\n## Layering\n\nCLI calls Core only.\n");
  put(
    ".cursor/rules/style.mdc",
    "---\nglobs: '*.ts'\n---\nPrefer early returns.\n",
  );
  put("docs/guides/style-guide.md", "# Style\n\nTwo spaces.\n");
  put(
    "docs/adr/0001-core.md",
    "# ADR-0001 Core is the only entry\n\n## Context\n\nx\n\n## Decision\n\nSurfaces call Core.\n",
  );
  put(".eslintrc.json", "{}");
  put("biome.json", "{}");
  put("pyproject.toml", "[tool.ruff]\nline-length = 100\n");
  put(".editorconfig", "[*.kt]\nktlint_standard = enabled\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe("discovery", () => {
  it("finds guides, rule files, ADRs, style docs and lint configs", () => {
    const found = discoverGuidelineFiles(root);
    const docs = found.filter((f) => f.kind === "doc").map((f) => f.path);
    expect(docs).toEqual(
      expect.arrayContaining([
        "CONTRIBUTING.md",
        "CLAUDE.md",
        "AGENTS.md",
        ".cursor/rules/style.mdc",
        "docs/guides/style-guide.md",
        "docs/adr/0001-core.md",
      ]),
    );
    const tools = found.flatMap((f) => (f.kind === "config" ? [f.tool] : []));
    expect(tools).toEqual(
      expect.arrayContaining([
        "eslint",
        "biome",
        "ruff",
        "editorconfig",
        "ktlint",
      ]),
    );
  });

  it("splits at headings, not inside code fences, and drops frontmatter", () => {
    const sections = splitSections(
      "---\na: 1\n---\nintro\n# A\none\n```\n# not\n```\n## B\ntwo\n",
    );
    expect(sections.map((s) => s.heading)).toEqual(["", "A", "B"]);
    expect(sections[1]?.body).toContain("# not");
  });

  it("tags sections by keyword", () => {
    expect(tagSection("Tests", "")).toEqual(["qa"]);
    expect(tagSection("Layering", "")).toEqual(["architect"]);
    expect(tagSection("Naming", "")).toEqual(["dev"]);
    expect(tagSection("Misc", "nothing here")).toEqual([]);
  });
});

describe("per mode", () => {
  it("gives each mode its sections and a review all of them", () => {
    const entries = guidelineEntries(root, { env });
    const qa = guidelinesForMode(entries, "qa").lines;
    expect(qa).toContain(
      "CONTRIBUTING.md § Tests: Every fix ships with a regression test.",
    );
    expect(qa.some((l) => l.includes("camelCase"))).toBe(false);
    const architect = guidelinesForMode(entries, "architect").lines;
    expect(
      architect.some((l) => l.startsWith("docs/adr/0001-core.md § ADR-0001")),
    ).toBe(true);
    expect(architect.some((l) => l.includes("Surfaces call Core."))).toBe(true);
    const dev = guidelinesForMode(entries, "dev").lines;
    expect(dev).toContain(
      ".eslintrc.json: enforced by eslint; run it, do not restate its rules",
    );
    const review = guidelinesForMode(entries, "review").lines;
    expect(review.length).toBeGreaterThan(qa.length);
  });

  it("points to files the host already loads instead of copying them", () => {
    const claude = guidelinesForMode(
      guidelineEntries(root, { host: "claude-code", env }),
      "review",
    ).lines;
    expect(claude).toContain("follow CLAUDE.md § Do not");
    expect(claude.some((l) => l.includes("Never push to main"))).toBe(false);
    expect(claude.some((l) => l.includes("CLI calls Core only."))).toBe(true);
    const codex = guidelinesForMode(
      guidelineEntries(root, { host: "codex", env }),
      "review",
    ).lines;
    expect(codex).toContain("follow AGENTS.md § Layering");
    const cursor = guidelinesForMode(
      guidelineEntries(root, { host: "cursor", env }),
      "review",
    ).lines;
    expect(cursor).toContain("follow .cursor/rules/style.mdc");
  });

  it("keeps within the budget, the owner's words first", () => {
    addManualGuideline(
      root,
      { text: "Money is integer cents.", modes: ["dev"] },
      env,
    );
    const entries = guidelineEntries(root, { env });
    const digest = guidelinesForMode(entries, "dev", 20);
    expect(digest.lines[0]).toBe("Money is integer cents.");
    expect(digest.lines.join(" ").length / 4).toBeLessThanOrEqual(20);
    expect(digest.dropped).toBeGreaterThan(0);
  });
});

describe("manual guidelines and prism.setup.json", () => {
  it("adds, lists and removes in guidelines.json", () => {
    addManualGuideline(root, { text: "a" }, env);
    addManualGuideline(root, { path: "CONTRIBUTING.md", modes: ["qa"] }, env);
    expect(readManualGuidelines(root, env)).toHaveLength(2);
    expect(removeManualGuideline(root, 1, env)).toEqual([
      { path: "CONTRIBUTING.md", modes: ["qa"] },
    ]);
    expect(() => removeManualGuideline(root, 5, env)).toThrow(
      /No saved guideline 5/,
    );
  });

  it("reads guidelines and review add-ons, each key on its own", () => {
    put(
      "prism.setup.json",
      JSON.stringify({
        version: 1,
        guidelines: [{ text: "From setup", modes: ["review"] }],
        review: { addons: [{ skill: "llm-council", when: "risk:high" }] },
      }),
    );
    const read = readSetupGuidance(root);
    expect(read.guidelines).toHaveLength(1);
    expect(read.addons[0]?.skill).toBe("llm-council");
    put(
      "prism.setup.json",
      JSON.stringify({
        guidelines: [{ text: "ok" }],
        review: { addons: [{ when: "always" }] },
      }),
    );
    const bad = readSetupGuidance(root);
    expect(bad.guidelines).toHaveLength(1);
    expect(bad.addons).toHaveLength(0);
    expect(bad.problems[0]).toContain("review.addons");
  });
});

describe("hosts and skills", () => {
  it("reads the host from its env", () => {
    expect(detectGuidelineHost({ CLAUDECODE: "1" })).toBe("claude-code");
    expect(detectGuidelineHost({ CODEX_HOME: "/x" })).toBe("codex");
    expect(detectGuidelineHost({})).toBeUndefined();
  });

  it("knows an installed Claude skill, and says unknown for others", () => {
    mkdirSync(join(root, ".claude", "skills", "llm-council"), {
      recursive: true,
    });
    expect(skillInstalled(root, "llm-council", { env })).toBe(true);
    expect(skillInstalled(root, "missing", { host: "claude-code", env })).toBe(
      false,
    );
    expect(skillInstalled(root, "missing", { env })).toBeUndefined();
    expect(
      skillInstalled(root, "plugin:skill", { host: "claude-code", env }),
    ).toBeUndefined();
  });
});

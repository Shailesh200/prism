/**
 * Find the files a repository writes its rules in (M-103 C2): contributor
 * guides, agent rule files, ADRs, style docs, and lint / format configs.
 * Local reads only. Config files are named with their tool, never pasted.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type GuidelineSource =
  | { readonly kind: "doc"; readonly path: string; readonly adr?: true }
  | { readonly kind: "config"; readonly path: string; readonly tool: string };

const MAX_FILES = 200;
const MAX_DEPTH = 4;
const DOC_EXT = /\.(md|mdx|mdc|txt)$/i;

/** Root (or `.github/`, `docs/`) files read as prose. */
const ROOT_DOCS = /^(CONTRIBUTING(\..+)?|CLAUDE\.md|AGENTS\.md|GEMINI\.md)$/i;
/** Folders whose every text file is a guideline. */
const RULE_DIRS = [".cursor/rules", ".windsurf/rules", ".clinerules"];
const ADR_DIRS = [
  "docs/adr",
  "docs/adrs",
  "docs/decisions",
  "doc/adr",
  "adr",
  "adrs",
  "plans/adr",
  "architecture/decisions",
];

const CONFIGS: readonly (readonly [RegExp, string])[] = [
  [/^\.eslintrc(\..+)?$|^eslint\.config\.[cm]?[jt]s$/, "eslint"],
  [/^biome\.jsonc?$/, "biome"],
  [/^\.prettierrc(\..+)?$|^prettier\.config\.[cm]?[jt]s$/, "prettier"],
  [/^\.?ruff\.toml$/, "ruff"],
  [/^\.golangci\.(ya?ml|toml|json)$/, "golangci-lint"],
  [/^\.rubocop\.ya?ml$/, "rubocop"],
  [/^checkstyle.*\.xml$/i, "checkstyle"],
  [/^\.oxlintrc\.json$/, "oxlint"],
  [/^\.globalconfig$|\.ruleset$/, ".NET analyzers"],
  [/^\.editorconfig$/, "editorconfig"],
];

function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function text(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** Text files under `dir`, depth-limited, never inside node_modules. */
function walk(
  root: string,
  dir: string,
  depth: number,
  keep: (name: string) => boolean,
  out: string[],
): void {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
  for (const name of list(join(root, dir))) {
    if (name === "node_modules" || name.startsWith(".git")) continue;
    const rel = `${dir}/${name}`;
    if (isFile(join(root, rel))) {
      if (keep(name) && out.length < MAX_FILES) out.push(rel);
    } else {
      walk(root, rel, depth + 1, keep, out);
    }
  }
}

export function discoverGuidelineFiles(root: string): GuidelineSource[] {
  const found: GuidelineSource[] = [];
  const seen = new Set<string>();
  const add = (source: GuidelineSource) => {
    // One file can feed two tools (.editorconfig: editorconfig and ktlint).
    const key = `${source.path}\0${source.kind === "config" ? source.tool : ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push(source);
  };

  for (const dir of ["", ".github", "docs"]) {
    for (const name of list(join(root, dir))) {
      const rel = dir ? `${dir}/${name}` : name;
      if (ROOT_DOCS.test(name) && isFile(join(root, rel))) {
        add({ kind: "doc", path: rel });
      }
    }
  }
  const copilot = ".github/copilot-instructions.md";
  if (isFile(join(root, copilot))) add({ kind: "doc", path: copilot });

  for (const dir of RULE_DIRS) {
    if (isFile(join(root, dir))) {
      add({ kind: "doc", path: dir });
      continue;
    }
    const files: string[] = [];
    walk(root, dir, 0, (name) => DOC_EXT.test(name), files);
    for (const path of files) add({ kind: "doc", path });
  }

  const styles: string[] = [];
  walk(
    root,
    "docs",
    0,
    (name) => /^style/i.test(name) && DOC_EXT.test(name),
    styles,
  );
  for (const path of styles) add({ kind: "doc", path });

  for (const dir of ADR_DIRS) {
    const files: string[] = [];
    walk(
      root,
      dir,
      0,
      (name) => /\.(md|mdx)$/i.test(name) && !/^(index|readme)\./i.test(name),
      files,
    );
    // Newest decision first: ADR files are numbered.
    for (const path of files.reverse()) add({ kind: "doc", path, adr: true });
  }

  for (const name of list(root)) {
    if (!isFile(join(root, name))) continue;
    for (const [pattern, tool] of CONFIGS) {
      if (pattern.test(name)) add({ kind: "config", path: name, tool });
    }
    if (name === ".editorconfig" && /ktlint/i.test(text(join(root, name)))) {
      add({ kind: "config", path: name, tool: "ktlint" });
    }
    if (
      name === "pyproject.toml" &&
      /^\[tool\.ruff/m.test(text(join(root, name)))
    ) {
      add({ kind: "config", path: name, tool: "ruff" });
    }
    if (
      name === "Directory.Build.props" &&
      /AnalysisLevel|AnalysisMode|EnforceCodeStyleInBuild/.test(
        text(join(root, name)),
      )
    ) {
      add({ kind: "config", path: name, tool: ".NET analyzers" });
    }
  }
  for (const name of list(join(root, "config", "checkstyle"))) {
    if (/\.xml$/i.test(name)) {
      add({
        kind: "config",
        path: `config/checkstyle/${name}`,
        tool: "checkstyle",
      });
    }
  }
  return found;
}

export type GuidelineSection = {
  /** Heading text; empty for text before the first heading. */
  readonly heading: string;
  readonly body: string;
};

/** Markdown split at headings. Frontmatter (Cursor `.mdc`) is dropped. */
export function splitSections(markdown: string): GuidelineSection[] {
  const source = markdown.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const sections: GuidelineSection[] = [];
  let heading = "";
  let body: string[] = [];
  let fenced = false;
  const flush = () => {
    const text = body.join("\n").trim();
    if (text || heading) sections.push({ heading, body: text });
  };
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      flush();
      heading = match[1]!;
      body = [];
    } else {
      body.push(line);
    }
  }
  flush();
  return sections;
}

export function readGuidelineText(root: string, path: string): string {
  return existsSync(join(root, path)) ? text(join(root, path)) : "";
}

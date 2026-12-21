import {
  PrismErrorCode,
  type PrismError,
  type Result,
  err,
  ok,
  prismError,
} from "@repo-prism/shared";
import { ANALYZER_SPI_VERSION } from "./spi-version.js";
import type { ExtractedSymbol, LanguagePlugin, ParseResult } from "./types.js";

export const DEVOPS_PLUGIN_ID = "devops" as const;

type DevopsKind =
  | "dockerfile"
  | "compose"
  | "terraform"
  | "workflow"
  | "gitlab"
  | "values"
  | "kubernetes";

const K8S_DIR =
  /(?:^|\/)(?:k8s|kubernetes|manifests|deploy|deployment|deployments|helm|charts|kustomize|overlays|templates)\//i;

/** Which DevOps file this is, from its path alone (no content needed). */
export function devopsKindOf(path: string): DevopsKind | null {
  const p = path.replace(/\\/g, "/");
  const base = p.slice(p.lastIndexOf("/") + 1);
  if (
    /^(?:Dockerfile|Containerfile)(?:\..+)?$/i.test(base) ||
    /\.dockerfile$/i.test(base)
  )
    return "dockerfile";
  if (/\.(?:tf|hcl)$/i.test(base)) return "terraform";
  if (!/\.ya?ml$/i.test(base)) return null;
  if (/(?:^|\/)\.github\/workflows\//.test(p)) return "workflow";
  if (/^\.gitlab-ci\.ya?ml$/i.test(base)) return "gitlab";
  if (/^(?:docker-)?compose(?:[.-].*)?\.ya?ml$/i.test(base)) return "compose";
  if (/^values(?:[.-].*)?\.ya?ml$/i.test(base)) return "values";
  if (/^(?:kustomization|chart)\.ya?ml$/i.test(base) || K8S_DIR.test(p))
    return "kubernetes";
  return null;
}

type Line = { text: string; start: number };

function linesOf(content: string): Line[] {
  const out: Line[] = [];
  let offset = 0;
  for (const text of content.split("\n")) {
    out.push({ text: text.replace(/\r$/, ""), start: offset });
    offset += text.length + 1;
  }
  return out;
}

function symbolAt(
  line: Line,
  name: string,
  kind: string,
  needle = name,
): ExtractedSymbol {
  const at = line.start + Math.max(0, line.text.indexOf(needle));
  return { name, kind, start: at, end: at + needle.length };
}

/** Keys one level under a top-level `section:` key (`services:`, `jobs:`). */
function childKeys(lines: Line[], section: string, kind: string) {
  const out: ExtractedSymbol[] = [];
  let inside = false;
  let indent = -1;
  for (const line of lines) {
    if (/^\S/.test(line.text)) {
      inside = new RegExp(`^${section}\\s*:`).test(line.text);
      indent = -1;
      continue;
    }
    if (!inside || /^\s*(?:#|$)/.test(line.text)) continue;
    const m = /^(\s+)(["']?)([\w.-]+)\2\s*:/.exec(line.text);
    if (!m) continue;
    if (indent < 0) indent = m[1]!.length;
    if (m[1]!.length === indent) out.push(symbolAt(line, m[3]!, kind));
  }
  return out;
}

const GITLAB_RESERVED = new Set([
  "stages",
  "variables",
  "include",
  "default",
  "workflow",
  "image",
  "services",
  "before_script",
  "after_script",
  "cache",
  "pages",
]);

/**
 * shortcut: HCL and YAML are read line by line (top-level blocks, first
 * indent level), not parsed; nested or generated blocks are missed. Upgrade
 * to a grammar if symbols inside modules are needed.
 */
export function devopsSymbols(
  path: string,
  content: string,
): ExtractedSymbol[] {
  const lines = linesOf(content);
  const out: ExtractedSymbol[] = [];
  switch (devopsKindOf(path)) {
    case "dockerfile":
      for (const line of lines) {
        const m = /^\s*FROM\s+\S+\s+AS\s+([\w.-]+)/i.exec(line.text);
        if (m) out.push(symbolAt(line, m[1]!, "stage"));
      }
      return out;
    case "terraform": {
      let inLocals = false;
      for (const line of lines) {
        if (inLocals) {
          if (line.text.startsWith("}")) inLocals = false;
          const m = /^\s{1,4}([\w-]+)\s*=/.exec(line.text);
          if (m) out.push(symbolAt(line, `local.${m[1]}`, "local", m[1]));
          continue;
        }
        if (/^locals\s*\{/.test(line.text)) {
          inLocals = true;
          continue;
        }
        const rd = /^(resource|data)\s+"([\w-]+)"\s+"([\w-]+)"/.exec(line.text);
        if (rd) {
          const name = `${rd[1] === "data" ? "data." : ""}${rd[2]}.${rd[3]}`;
          out.push(symbolAt(line, name, rd[1]!, rd[3]));
          continue;
        }
        const block = /^(module|variable|output|provider)\s+"([\w-]+)"/.exec(
          line.text,
        );
        if (block) {
          const prefix =
            block[1] === "module"
              ? "module."
              : block[1] === "variable"
                ? "var."
                : "";
          out.push(symbolAt(line, `${prefix}${block[2]}`, block[1]!, block[2]));
        }
      }
      return out;
    }
    case "compose":
      return childKeys(lines, "services", "service");
    case "workflow":
      return childKeys(lines, "jobs", "job");
    case "gitlab":
      for (const line of lines) {
        const m = /^([\w][\w .-]*?)\s*:/.exec(line.text);
        if (m && !GITLAB_RESERVED.has(m[1]!))
          out.push(symbolAt(line, m[1]!, "job"));
      }
      return out;
    case "values":
      for (const line of lines) {
        const m = /^([\w-]+)\s*:/.exec(line.text);
        if (m) out.push(symbolAt(line, m[1]!, "value"));
      }
      return out;
    case "kubernetes": {
      // One resource per `---` document: `kind:` plus `metadata.name`.
      let kind: Line | null = null;
      let inMeta = false;
      for (const line of lines) {
        if (line.text.startsWith("---")) {
          kind = null;
          inMeta = false;
          continue;
        }
        const k = /^kind\s*:\s*([\w]+)/.exec(line.text);
        if (k) kind = line;
        if (/^\S/.test(line.text)) inMeta = /^metadata\s*:/.test(line.text);
        const n = inMeta
          ? /^\s+name\s*:\s*["']?([^\s"'#{}]+)/.exec(line.text)
          : null;
        if (n && kind) {
          const kindName = /^kind\s*:\s*([\w]+)/.exec(kind.text)![1]!;
          out.push(symbolAt(line, `${kindName}/${n[1]}`, "resource", n[1]));
          inMeta = false;
        }
      }
      return out;
    }
    default:
      return out;
  }
}

function ensureOwnParse(
  parseResult: ParseResult,
): Result<ExtractedSymbol[], PrismError> {
  if (parseResult.pluginId !== DEVOPS_PLUGIN_ID) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        "devops extractors only accept devops ParseResult",
        { pluginId: parseResult.pluginId },
      ),
    );
  }
  return ok(parseResult.ast as ExtractedSymbol[]);
}

/**
 * Dockerfile stages, compose services, Terraform blocks, workflow / GitLab
 * jobs, Helm values keys and Kubernetes resources as symbols (M-109). Their
 * file-to-file edges are soft-impact edges in `@repo-prism/intelligence`.
 */
export function createDevopsPlugin(): LanguagePlugin {
  return {
    id: DEVOPS_PLUGIN_ID,
    spiVersion: ANALYZER_SPI_VERSION,
    extensions: [],
    fallback: true,
    capabilities: {
      detect: true,
      parse: true,
      extractSymbols: true,
      extractImports: false,
      extractExports: false,
      extractReferences: false,
    },
    detect: (input) => devopsKindOf(input.path) !== null,
    async parse(input) {
      return ok({
        pluginId: DEVOPS_PLUGIN_ID,
        path: input.path,
        ast: devopsSymbols(input.path, input.content),
        diagnostics: [],
      });
    },
    extractSymbols(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ok({ symbols: gate.value }) : gate;
    },
    extractImports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ok({ imports: [] }) : gate;
    },
    extractExports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ok({ exports: [] }) : gate;
    },
    extractReferences(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ok({ references: [] }) : gate;
    },
  };
}

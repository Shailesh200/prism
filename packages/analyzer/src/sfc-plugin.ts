import {
  PrismErrorCode,
  type PrismError,
  type Result,
  err,
  ok,
  prismError,
} from "@repo-prism/shared";
import { ANALYZER_SPI_VERSION } from "./spi-version.js";
import {
  createTypescriptPlugin,
  parseOxcSource,
} from "./typescript-plugin.js";
import type { LanguagePlugin, ParseResult } from "./types.js";

export const SFC_PLUGIN_ID = "sfc" as const;

const EXTENSIONS = [".vue", ".svelte", ".astro"] as const;

type Lang = "js" | "ts" | "jsx" | "tsx";

type SfcAst = {
  readonly inner: ParseResult;
  /** Component tag names used outside the script blocks, with offsets. */
  readonly tags: readonly { name: string; start: number; end: number }[];
};

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const ASTRO_FRONTMATTER = /^(\s*---\r?\n)([\s\S]*?)\r?\n---/;
const TAG = /<([A-Z][\w]*|[a-z][\w]*(?:-[\w]+)+)\b/g;

function langOf(attrs: string, fallback: Lang): Lang {
  const lang = /\blang\s*=\s*["']?([\w]+)/i.exec(attrs)?.[1]?.toLowerCase();
  if (lang === "ts" || lang === "typescript") return "ts";
  if (lang === "tsx" || lang === "jsx") return lang;
  return fallback;
}

/** Widest of two langs: TS and JSX are supersets of JS. */
function widen(a: Lang, b: Lang): Lang {
  const ts = a.startsWith("ts") || b.startsWith("ts");
  const jsx = a.endsWith("x") || b.endsWith("x");
  return `${ts ? "ts" : "js"}${jsx ? "x" : ""}` as Lang;
}

/**
 * Blank everything but the script blocks (and Astro frontmatter) with spaces,
 * keeping newlines, so Oxc offsets are offsets into the original file.
 */
export function maskSfc(
  path: string,
  content: string,
): { masked: string; lang: Lang; kept: [number, number][] } {
  const kept: [number, number][] = [];
  const astro = path.toLowerCase().endsWith(".astro");
  let lang: Lang = "js";
  if (astro) {
    const fm = ASTRO_FRONTMATTER.exec(content);
    if (fm) {
      const start = fm[1]!.length;
      kept.push([start, start + fm[2]!.length]);
      lang = "ts";
    }
  }
  for (const m of content.matchAll(SCRIPT)) {
    const attrs = m[1] ?? "";
    const type = /\btype\s*=\s*["']([^"']+)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && !/module|javascript|typescript|^text\/ts$/.test(type)) continue;
    const start = m.index! + m[0].indexOf(">") + 1;
    kept.push([start, start + (m[2] ?? "").length]);
    lang = widen(lang, langOf(attrs, astro ? "ts" : "js"));
  }
  const out = content.replace(/[^\n]/g, " ").split("");
  for (const [start, end] of kept) {
    for (let i = start; i < end; i++) out[i] = content[i]!;
  }
  return { masked: out.join(""), lang, kept };
}

function pascal(tag: string): string {
  return tag
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function ensureOwnParse(parseResult: ParseResult): Result<SfcAst, PrismError> {
  if (parseResult.pluginId !== SFC_PLUGIN_ID) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        "sfc extractors only accept sfc ParseResult",
        { pluginId: parseResult.pluginId },
      ),
    );
  }
  return ok(parseResult.ast as SfcAst);
}

function extensionOk(path: string): boolean {
  const lower = path.toLowerCase();
  return EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Vue / Svelte / Astro single-file components (M-109): the script blocks go
 * through the Oxc TypeScript plugin; template tags that name an imported
 * binding count as references.
 */
export function createSfcPlugin(): LanguagePlugin {
  const ts = createTypescriptPlugin();
  return {
    id: SFC_PLUGIN_ID,
    spiVersion: ANALYZER_SPI_VERSION,
    extensions: [...EXTENSIONS],
    capabilities: { ...ts.capabilities },
    detect: (input) => extensionOk(input.path),
    async parse(input) {
      if (!extensionOk(input.path)) {
        return err(
          prismError(
            PrismErrorCode.ANALYZER_FAILED,
            `sfc plugin does not handle path: ${input.path}`,
            { path: input.path },
          ),
        );
      }
      const { masked, lang, kept } = maskSfc(input.path, input.content);
      const inner = parseOxcSource(input.path, masked, lang);
      if (!inner.ok) return inner;
      const inScript = (i: number) => kept.some(([s, e]) => i >= s && i < e);
      const tags = [...input.content.matchAll(TAG)]
        .filter((m) => !inScript(m.index!))
        .map((m) => ({
          name: m[1]!,
          start: m.index! + 1,
          end: m.index! + 1 + m[1]!.length,
        }));
      return ok({
        pluginId: SFC_PLUGIN_ID,
        path: input.path,
        ast: { inner: inner.value, tags } satisfies SfcAst,
        diagnostics: inner.value.diagnostics ?? [],
      });
    },
    extractSymbols(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ts.extractSymbols(gate.value.inner) : gate;
    },
    extractImports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ts.extractImports(gate.value.inner) : gate;
    },
    extractExports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      if (!gate.ok) return gate;
      const inner = ts.extractExports(gate.value.inner);
      if (!inner.ok) return inner;
      const exports = inner.value.exports;
      // The compiler gives every component a default export.
      return ok({
        exports: exports.some((e) => e.name === "default")
          ? exports
          : [...exports, { name: "default", kind: "component" }],
      });
    },
    extractReferences(parseResult) {
      const gate = ensureOwnParse(parseResult);
      if (!gate.ok) return gate;
      const inner = ts.extractReferences(gate.value.inner);
      const imports = ts.extractImports(gate.value.inner);
      if (!inner.ok) return inner;
      if (!imports.ok) return imports;
      const bound = new Set(imports.value.imports.flatMap((i) => i.specifiers));
      const used = gate.value.tags
        .map((tag) => ({ ...tag, name: pascal(tag.name) }))
        .filter((tag) => bound.has(tag.name))
        .map((tag) => ({ ...tag, kind: "call" }));
      return ok({ references: [...inner.value.references, ...used] });
    },
  };
}

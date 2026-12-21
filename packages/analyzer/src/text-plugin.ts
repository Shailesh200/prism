import {
  PrismErrorCode,
  TEXT_PLUGIN_ID,
  type PrismError,
  type Result,
  err,
  ok,
  prismError,
  sourceLanguageOf,
} from "@repo-prism/shared";
import { ANALYZER_SPI_VERSION } from "./spi-version.js";
import type {
  ExtractedImport,
  ExtractedSymbol,
  LanguagePlugin,
  ParseResult,
} from "./types.js";

/** Source files a text scan is worth doing for, beyond `sourceLanguageOf`. */
const EXTRA_SOURCE =
  /\.(?:sh|bash|zsh|ksh|pl|pm|r|jl|groovy|gradle|m|mm|hs|ml|mli|clj|cljs|erl|hrl|fs|fsx|vb|nim|zig|v|sv|vhd|tcl|ps1|psm1|cr|elm|ex|exs)$/i;

const SHELL = /\.(?:sh|bash|zsh|ksh)$/i;

const DEFINITION =
  /^[ \t]*(?:(?:export|public|private|protected|internal|static|abstract|final|async|override|open|sealed|data|inline|extern|unsafe|virtual|partial|pub(?:\([^)]*\))?|local)\s+)*(def|defp|defmodule|function|func|fn|sub|proc|class|struct|interface|trait|enum|object|record|module|namespace|impl|type)\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/;

const SHELL_FUNCTION =
  /^[ \t]*(?:function\s+([A-Za-z_][\w-]*)|([A-Za-z_][\w-]*)\s*\(\s*\))/;

const KIND: Record<string, string> = {
  def: "function",
  defp: "function",
  function: "function",
  func: "function",
  fn: "function",
  sub: "function",
  proc: "function",
  defmodule: "module",
  module: "module",
  namespace: "module",
  impl: "impl",
};

const IMPORTS: readonly RegExp[] = [
  /^[ \t]*from\s+(\.+[\w.]*)\s+import\b/, // Python relative
  /^[ \t]*import\s+(?:[\w.]+\s+)?"([^"]+)"/, // Go single
  /^[ \t]*(?:from|import)\s+([A-Za-z_][\w.]*)/, // Python, Java, Kotlin, Scala
  /\brequire_relative\s*\(?\s*['"]([^'"]+)['"]/, // Ruby
  /^[ \t]*(?:require|include|require_once|include_once|load|dofile)\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/, // Ruby, PHP, Lua
  /^[ \t]*#\s*include\s*([<"][^>"]+[>"])/, // C, C++
  /^[ \t]*(?:use|using)\s+([\w:\\.]+)/, // Rust, PHP, Perl, C#
  /^[ \t]*(?:source|\.)\s+([^;#\n]+)/, // Shell
];

function extOf(path: string): string {
  return /\.[^./]+$/.exec(path)?.[0] ?? "";
}

/**
 * Turn a path-like import into a `./` specifier the shared resolver follows.
 * shortcut: one rule per syntax, no per-language search paths; upgrade with
 * a real parser for the language (M-106).
 */
function relativeSpecifier(raw: string, path: string, re: number): string {
  const ext = extOf(path);
  const withExt = (p: string) => (extOf(p) ? p : `${p}${ext}`);
  if (re === 0) {
    const dots = /^\.+/.exec(raw)![0].length;
    const rest = raw.slice(dots).replace(/\./g, "/");
    if (!rest) return raw;
    return withExt(`${dots === 1 ? "./" : "../".repeat(dots - 1)}${rest}`);
  }
  if (re === 5) {
    if (raw.startsWith("<")) return raw.slice(1, -1);
    return `./${raw.slice(1, -1)}`;
  }
  // `require "json"` / `require "a.b"` name a package or module, not a file.
  if (re === 4 && !raw.startsWith(".") && !/\.(?:php|rb|lua|inc)$/i.test(raw)) {
    return raw;
  }
  if (re === 3 || re === 4 || re === 7) {
    // Shell `$(dirname "$0")/x`, `$DIR/x`, `${BASH_SOURCE%/*}/x` → `./x`.
    const cleaned = raw
      .replace(/["']/g, "")
      .trim()
      .replace(/^(?:\$\([^)]*\)|\$\{[^}]*\}|\$\w+)\/?/, "");
    if (/^[\w./-]+$/.test(cleaned) && !cleaned.startsWith("/")) {
      const rel = cleaned.startsWith(".") ? cleaned : `./${cleaned}`;
      return re === 3 ? withExt(rel) : rel;
    }
  }
  return raw;
}

type TextAst = {
  readonly symbols: ExtractedSymbol[];
  readonly imports: ExtractedImport[];
};

export function scanText(path: string, content: string): TextAst {
  const symbols: ExtractedSymbol[] = [];
  const imports: ExtractedImport[] = [];
  const shell = SHELL.test(path);
  let offset = 0;
  let goBlock = false;
  for (const line of content.split("\n")) {
    const start = offset;
    offset += line.length + 1;
    if (goBlock) {
      if (/^\s*\)/.test(line)) goBlock = false;
      const spec = /^\s*(?:[\w.]+\s+)?"([^"]+)"/.exec(line)?.[1];
      if (spec)
        imports.push({ source: spec, specifiers: [], start, end: offset - 1 });
      continue;
    }
    if (/^\s*import\s*\($/.test(line)) {
      goBlock = true;
      continue;
    }
    const def = shell ? null : DEFINITION.exec(line);
    const fn = shell ? SHELL_FUNCTION.exec(line) : null;
    if (def) {
      const kind = KIND[def[1]!] ?? def[1]!;
      const at = start + line.indexOf(def[2]!, def.index + def[1]!.length);
      symbols.push({
        name: def[2]!,
        kind,
        start: at,
        end: at + def[2]!.length,
      });
      continue;
    }
    const fnName = fn ? (fn[1] ?? fn[2]!) : null;
    if (fnName && !/^(?:if|for|while|case|then|do|else)$/.test(fnName)) {
      const at = start + line.indexOf(fnName);
      symbols.push({
        name: fnName,
        kind: "function",
        start: at,
        end: at + fnName.length,
      });
      continue;
    }
    for (let i = 0; i < IMPORTS.length; i++) {
      if ((i === 7) !== shell) continue;
      const m = IMPORTS[i]!.exec(line);
      if (!m) continue;
      imports.push({
        source: relativeSpecifier(m[1]!, path, i),
        specifiers: [],
        kind: "import",
        start,
        end: offset - 1,
      });
      break;
    }
  }
  return { symbols, imports };
}

export function isTextFallbackPath(path: string): boolean {
  const language = sourceLanguageOf(path);
  return (
    (language !== null && language !== "TypeScript/JavaScript") ||
    EXTRA_SOURCE.test(path)
  );
}

function ensureOwnParse(parseResult: ParseResult): Result<TextAst, PrismError> {
  if (parseResult.pluginId !== TEXT_PLUGIN_ID) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        "text extractors only accept text ParseResult",
        { pluginId: parseResult.pluginId },
      ),
    );
  }
  return ok(parseResult.ast as TextAst);
}

/**
 * Last-resort plugin for source files no parser claims (M-109, F3):
 * definition-like and import-like lines. Answers built on it say
 * `confidence: "text"`; it never claims precision. Register it last.
 */
export function createTextPlugin(): LanguagePlugin {
  return {
    id: TEXT_PLUGIN_ID,
    spiVersion: ANALYZER_SPI_VERSION,
    extensions: [],
    fallback: true,
    capabilities: {
      detect: true,
      parse: true,
      extractSymbols: true,
      extractImports: true,
      extractExports: false,
      extractReferences: false,
    },
    detect: (input) => isTextFallbackPath(input.path),
    async parse(input) {
      return ok({
        pluginId: TEXT_PLUGIN_ID,
        path: input.path,
        ast: scanText(input.path, input.content),
        diagnostics: [],
      });
    },
    extractSymbols(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ok({ symbols: gate.value.symbols }) : gate;
    },
    extractImports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      return gate.ok ? ok({ imports: gate.value.imports }) : gate;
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

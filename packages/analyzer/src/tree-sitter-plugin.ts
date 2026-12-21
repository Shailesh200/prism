/**
 * Tree-sitter language plugins (M-106 / ADR-0072).
 *
 * One generic plugin, many languages. Each language is a folder under
 * `languages/<id>/` holding the grammar (`grammar.wasm`, shipped in the
 * package, never fetched), `language.json` (extensions + visibility rule) and
 * three query files. Adding a language is adding a folder.
 *
 * Query capture conventions:
 * - symbols.scm    `@definition.<kind>` on the definition node, `@name` on its
 *                  name. Kinds `package` / `namespace` mark the file's scope.
 * - imports.scm    `@import.source` module text; `@import.relative` same, but
 *                  relative to the file; `@import.module` a child module
 *                  declaration (`self::<name>`); `@import.name` bound names;
 *                  `@import.prefix` joined before the source (group imports);
 *                  `@import.wildcard` marks `.*`; `@import` groups one statement.
 * - references.scm `@reference.<kind>`; `@reference.member` is a call via a
 *                  receiver (`obj.m()`).
 */
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser, Query, type Node as TsNode } from "web-tree-sitter";
import {
  PrismErrorCode,
  type PrismError,
  type Result,
  err,
  ok,
  prismError,
} from "@repo-prism/shared";
import { ANALYZER_SPI_VERSION } from "./spi-version.js";
import type {
  ExtractedExport,
  ExtractedImport,
  ExtractedReference,
  ExtractedSymbol,
  LanguagePlugin,
  ParseInput,
  ParseResult,
} from "./types.js";

/** `languages/` beside `src/` (tests) and `dist/` (published package). */
export const LANGUAGES_DIR = fileURLToPath(
  new URL("../languages/", import.meta.url),
);

export type ExportRule = {
  /** Regex the text before the name (modifiers) must match, e.g. `\bpub\b`. */
  readonly headerMatches?: string;
  readonly headerNotMatches?: string;
  readonly nameMatches?: string;
  readonly nameNotMatches?: string;
};

export type LanguageSpec = {
  readonly id: string;
  readonly name: string;
  readonly extensions: readonly string[];
  readonly exported?: ExportRule;
  /** Joins `@import.prefix` and `@import.source` (`\` in PHP). */
  readonly importSeparator?: string;
};

type Extracted = {
  readonly symbols: ExtractedSymbol[];
  readonly imports: ExtractedImport[];
  readonly exports: ExtractedExport[];
  readonly references: ExtractedReference[];
};

type Loaded = {
  readonly parser: Parser;
  readonly symbols: Query;
  readonly imports: Query;
  readonly references: Query;
};

const SCOPE_KINDS = new Set(["package", "namespace"]);

let runtime: Promise<void> | undefined;

function compileRule(rule: ExportRule | undefined) {
  const re = (s: string | undefined) => (s ? new RegExp(s) : undefined);
  const hm = re(rule?.headerMatches);
  const hn = re(rule?.headerNotMatches);
  const nm = re(rule?.nameMatches);
  const nn = re(rule?.nameNotMatches);
  return (header: string, name: string): boolean =>
    (!hm || hm.test(header)) &&
    (!hn || !hn.test(header)) &&
    (!nm || nm.test(name)) &&
    (!nn || !nn.test(name));
}

function unquote(text: string): string {
  return text.replace(/^["'`<]+|["'`>;]+$/g, "").trim();
}

function extract(
  root: TsNode,
  source: string,
  q: Loaded,
  spec: LanguageSpec,
  isExported: (header: string, name: string) => boolean,
): Extracted {
  // One symbol per name node; the earliest (most specific) pattern wins.
  const byName = new Map<
    number,
    { pattern: number; symbol: ExtractedSymbol }
  >();
  for (const m of q.symbols.matches(root)) {
    const def = m.captures.find((c) => c.name.startsWith("definition."));
    const name = m.captures.find((c) => c.name === "name");
    if (!def || !name) continue;
    const prior = byName.get(name.node.startIndex);
    if (prior && prior.pattern <= m.patternIndex) continue;
    const kind = def.name.slice("definition.".length);
    const header = source.slice(def.node.startIndex, name.node.startIndex);
    byName.set(name.node.startIndex, {
      pattern: m.patternIndex,
      symbol: {
        name: name.node.text,
        kind,
        start: def.node.startIndex,
        end: def.node.endIndex,
        exported: !SCOPE_KINDS.has(kind) && isExported(header, name.node.text),
      },
    });
  }
  const nameStarts = new Set(byName.keys());
  const symbols = [...byName.values()]
    .map((v) => v.symbol)
    .sort((a, b) => a.start - b.start);

  // One statement (`@import`, else the source node) is one import row.
  const byStatement = new Map<
    string,
    { row: ExtractedImport; names: Set<string> }
  >();
  for (const m of q.imports.matches(root)) {
    let source: string | undefined;
    let prefix: string | undefined;
    let wildcard = false;
    let anchor: TsNode | undefined;
    const names: string[] = [];
    for (const c of m.captures) {
      const text = c.node.text;
      if (c.name === "import") anchor = c.node;
      else if (c.name === "import.source") source = unquote(text);
      else if (c.name === "import.relative") {
        const t = unquote(text);
        source = t.startsWith(".") ? t : `./${t}`;
      } else if (c.name === "import.module") source = `self::${text}`;
      else if (c.name === "import.prefix") prefix = unquote(text);
      else if (c.name === "import.name") names.push(text);
      else if (c.name === "import.wildcard") wildcard = true;
    }
    if (!source) continue;
    if (prefix) source = `${prefix}${spec.importSeparator ?? "."}${source}`;
    if (wildcard) source = `${source}${spec.importSeparator ?? "."}*`;
    const at =
      anchor ??
      m.captures.find((c) => c.name.startsWith("import."))?.node ??
      root;
    const key = `${at.startIndex}\0${source}`;
    const prior = byStatement.get(key);
    if (prior) {
      for (const n of names) prior.names.add(n);
      continue;
    }
    byStatement.set(key, {
      row: { source, specifiers: [], start: at.startIndex, end: at.endIndex },
      names: new Set(names),
    });
  }
  const imports = [...byStatement.values()].map(({ row, names }) =>
    names.size > 0
      ? { ...row, specifiers: [...names], imported: [...names] }
      : row,
  );

  const references: ExtractedReference[] = [];
  const seenRefs = new Set<number>();
  for (const c of q.references.captures(root)) {
    if (!c.name.startsWith("reference.")) continue;
    if (nameStarts.has(c.node.startIndex)) continue; // a definition's own name
    // One reference per node; references.scm lists specific patterns first.
    if (seenRefs.has(c.node.startIndex)) continue;
    seenRefs.add(c.node.startIndex);
    const kind = c.name.slice("reference.".length);
    references.push({
      name: c.node.text,
      kind: kind === "member" ? "call" : kind,
      start: c.node.startIndex,
      end: c.node.endIndex,
      ...(kind === "member" ? { via: "member" as const } : {}),
    });
  }

  const exports: ExtractedExport[] = symbols
    .filter((s) => s.exported)
    .map((s) => ({ name: s.name, kind: s.kind, start: s.start, end: s.end }));
  return { symbols, imports, exports, references };
}

function readSpecs(dir: string): LanguageSpec[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const specs: LanguageSpec[] = [];
  for (const entry of entries.sort()) {
    try {
      specs.push(
        JSON.parse(
          readFileSync(join(dir, entry, "language.json"), "utf8"),
        ) as LanguageSpec,
      );
    } catch {
      // Not a language folder.
    }
  }
  return specs;
}

function extensionOf(path: string): string {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot).toLowerCase();
}

function failure(
  message: string,
  details: Record<string, unknown>,
): PrismError {
  return prismError(PrismErrorCode.ANALYZER_FAILED, message, details);
}

/** One plugin for one language folder. The grammar loads on first parse. */
export function createTreeSitterPlugin(
  spec: LanguageSpec,
  dir: string = join(LANGUAGES_DIR, spec.id),
): LanguagePlugin {
  const extensions = spec.extensions.map((e) => e.toLowerCase());
  const isExported = compileRule(spec.exported);
  let loading: Promise<Loaded> | undefined;
  const load = (): Promise<Loaded> => {
    loading ??= (async () => {
      runtime ??= Parser.init();
      await runtime;
      const language = await Language.load(join(dir, "grammar.wasm"));
      const parser = new Parser();
      parser.setLanguage(language);
      const query = (file: string) =>
        new Query(language, readFileSync(join(dir, file), "utf8"));
      return {
        parser,
        symbols: query("symbols.scm"),
        imports: query("imports.scm"),
        references: query("references.scm"),
      };
    })();
    // A failed load is retried on the next file, not cached forever.
    loading.catch(() => {
      loading = undefined;
    });
    return loading;
  };

  const own = (parseResult: ParseResult): Result<Extracted, PrismError> =>
    parseResult.pluginId === spec.id && parseResult.ast
      ? ok(parseResult.ast as Extracted)
      : err(
          prismError(
            PrismErrorCode.VALIDATION,
            `${spec.id} extractors only accept ${spec.id} ParseResult`,
            { pluginId: parseResult.pluginId },
          ),
        );

  return {
    id: spec.id,
    spiVersion: ANALYZER_SPI_VERSION,
    extensions,
    capabilities: {
      detect: true,
      parse: true,
      extractSymbols: true,
      extractImports: true,
      extractExports: true,
      extractReferences: true,
    },
    detect(input) {
      return extensions.includes(extensionOf(input.path));
    },
    async parse(input: ParseInput) {
      let loaded: Loaded;
      try {
        loaded = await load();
      } catch (cause) {
        return err(
          failure(`Could not load the ${spec.name} grammar`, {
            path: input.path,
            cause: String(cause),
          }),
        );
      }
      const tree = loaded.parser.parse(input.content);
      if (!tree) {
        return err(failure(`${spec.name} parse failed`, { path: input.path }));
      }
      try {
        const ast = extract(
          tree.rootNode,
          input.content,
          loaded,
          spec,
          isExported,
        );
        return ok({
          pluginId: spec.id,
          path: input.path,
          ast,
          diagnostics: tree.rootNode.hasError
            ? [
                {
                  severity: "warning" as const,
                  message: "Syntax errors; extraction is partial",
                },
              ]
            : [],
        });
      } finally {
        tree.delete(); // WASM memory is not garbage-collected.
      }
    },
    extractSymbols(r) {
      const v = own(r);
      return v.ok ? ok({ symbols: v.value.symbols }) : v;
    },
    extractImports(r) {
      const v = own(r);
      return v.ok ? ok({ imports: v.value.imports }) : v;
    },
    extractExports(r) {
      const v = own(r);
      return v.ok ? ok({ exports: v.value.exports }) : v;
    },
    extractReferences(r) {
      const v = own(r);
      return v.ok ? ok({ references: v.value.references }) : v;
    },
  };
}

/** Every language folder shipped in `languages/`, as plugins. */
export function createTreeSitterPlugins(
  dir: string = LANGUAGES_DIR,
): LanguagePlugin[] {
  return readSpecs(dir).map((spec) =>
    createTreeSitterPlugin(spec, join(dir, spec.id)),
  );
}

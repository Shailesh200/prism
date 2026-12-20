import { basename } from "node:path";
import { parseSync, type ParserOptions } from "oxc-parser";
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
  ExportExtraction,
  ImportExtraction,
  LanguagePlugin,
  ParseDiagnostic,
  ParseInput,
  ParseResult,
  ReferenceExtraction,
  SymbolExtraction,
} from "./types.js";

export const TYPESCRIPT_PLUGIN_ID = "typescript" as const;

const EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
] as const;

type OxcAst = {
  readonly program: unknown;
  readonly module: unknown;
  readonly diagnostics: readonly ParseDiagnostic[];
};

type PosNode = {
  readonly type?: string;
  readonly start?: number;
  readonly end?: number;
  readonly name?: string;
  readonly id?: PosNode | null;
  readonly declaration?: PosNode | null;
  readonly declarations?: readonly PosNode[];
  readonly specifiers?: readonly PosNode[];
  readonly exported?: PosNode;
  readonly local?: PosNode;
  readonly body?:
    | PosNode
    | readonly PosNode[]
    | { readonly body?: readonly PosNode[] };
  readonly callee?: PosNode;
  readonly key?: PosNode;
  readonly static?: boolean;
  readonly kind?: string; // MethodDefinition kind: "method" | "constructor" | …
  readonly object?: PosNode;
  readonly property?: PosNode;
  readonly expression?: PosNode;
  readonly argument?: PosNode;
  readonly arguments?: readonly PosNode[];
  readonly init?: PosNode | null;
  /** Object property value, or string/number literal value. */
  readonly value?: PosNode | string | number | boolean | null;
  readonly elements?: readonly (PosNode | null)[];
  readonly properties?: readonly PosNode[];
  readonly params?: readonly PosNode[];
  readonly cases?: readonly PosNode[];
  readonly consequent?: PosNode | readonly PosNode[];
  readonly alternate?: PosNode | null;
  readonly block?: PosNode;
  readonly handler?: PosNode | null;
  readonly finalizer?: PosNode | null;
  readonly discriminant?: PosNode;
  readonly test?: PosNode | null;
  readonly left?: PosNode;
  readonly right?: PosNode;
  readonly superClass?: PosNode | null;
  readonly implements?: readonly PosNode[];
  readonly extends?: readonly PosNode[] | PosNode | null;
  readonly source?: PosNode | null;
  readonly computed?: boolean;
  readonly optional?: boolean;
};

function extensionOf(path: string): string {
  const base = basename(path);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot).toLowerCase();
}

function langForPath(path: string): NonNullable<ParserOptions["lang"]> {
  switch (extensionOf(path)) {
    case ".tsx":
      return "tsx";
    case ".jsx":
      return "jsx";
    case ".ts":
    case ".mts":
    case ".cts":
      return "ts";
    default:
      return "js";
  }
}

function ensureOwnParse(parseResult: ParseResult): Result<OxcAst, PrismError> {
  if (parseResult.pluginId !== TYPESCRIPT_PLUGIN_ID) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        "typescript extractors only accept typescript ParseResult",
        { pluginId: parseResult.pluginId },
      ),
    );
  }
  const ast = parseResult.ast as OxcAst | null;
  if (!ast || typeof ast !== "object" || !("program" in ast)) {
    return err(
      prismError(
        PrismErrorCode.ANALYZER_FAILED,
        "typescript ParseResult is missing Oxc AST payload",
        { path: parseResult.path },
      ),
    );
  }
  return ok(ast);
}

function range(node: PosNode | null | undefined): {
  start: number;
  end: number;
} {
  return {
    start: typeof node?.start === "number" ? node.start : 0,
    end: typeof node?.end === "number" ? node.end : 0,
  };
}

function pushSymbol(
  out: ExtractedSymbol[],
  name: string | undefined,
  kind: string,
  node: PosNode | null | undefined,
  exported: boolean,
): void {
  if (!name) return;
  const { start, end } = range(node);
  out.push({ name, kind, start, end, exported });
}

function classBodyMembers(decl: PosNode): readonly PosNode[] {
  const body = decl.body;
  if (!body || typeof body !== "object") return [];
  if (Array.isArray(body)) return body;
  if ("body" in body && Array.isArray(body.body)) return body.body;
  return [];
}

function collectClassMethods(
  decl: PosNode,
  exported: boolean,
  out: ExtractedSymbol[],
): void {
  for (const member of classBodyMembers(decl)) {
    if (
      member.type !== "MethodDefinition" &&
      member.type !== "TSMethodDefinition" &&
      member.type !== "PropertyDefinition"
    ) {
      continue;
    }
    // Skip constructors and computed keys
    if (member.kind === "constructor") continue;
    if (member.computed === true) continue;
    const key = member.key;
    if (key?.type === "Identifier" && key.name) {
      const kind = member.type === "PropertyDefinition" ? "property" : "method";
      pushSymbol(out, key.name, kind, member, exported);
    }
  }
}

function collectFromDeclaration(
  decl: PosNode | null | undefined,
  exported: boolean,
  out: ExtractedSymbol[],
): void {
  if (!decl?.type) return;
  switch (decl.type) {
    case "FunctionDeclaration":
      pushSymbol(out, decl.id?.name, "function", decl, exported);
      break;
    case "ClassDeclaration":
      pushSymbol(out, decl.id?.name, "class", decl, exported);
      collectClassMethods(decl, exported, out);
      break;
    case "TSInterfaceDeclaration":
      pushSymbol(out, decl.id?.name, "interface", decl, exported);
      break;
    case "TSTypeAliasDeclaration":
      pushSymbol(out, decl.id?.name, "type", decl, exported);
      break;
    case "TSEnumDeclaration":
      pushSymbol(out, decl.id?.name, "enum", decl, exported);
      break;
    case "VariableDeclaration":
      for (const d of decl.declarations ?? []) {
        if (d.id?.type === "Identifier") {
          pushSymbol(out, d.id.name, "variable", d, exported);
        }
      }
      break;
    default:
      break;
  }
}

function extractSymbolsFromProgram(program: unknown): ExtractedSymbol[] {
  const body = (program as { body?: readonly PosNode[] } | null)?.body ?? [];
  const out: ExtractedSymbol[] = [];

  for (const node of body) {
    switch (node.type) {
      case "FunctionDeclaration":
      case "ClassDeclaration":
      case "TSInterfaceDeclaration":
      case "TSTypeAliasDeclaration":
      case "TSEnumDeclaration":
      case "VariableDeclaration":
        collectFromDeclaration(node, false, out);
        break;
      case "ExportNamedDeclaration":
        if (node.declaration) {
          collectFromDeclaration(node.declaration, true, out);
        }
        for (const spec of node.specifiers ?? []) {
          const name = spec.exported?.name ?? spec.local?.name;
          pushSymbol(out, name, "export", spec, true);
        }
        break;
      case "ExportDefaultDeclaration": {
        const decl = node.declaration;
        if (
          decl &&
          (decl.type === "FunctionDeclaration" ||
            decl.type === "ClassDeclaration") &&
          decl.id?.name
        ) {
          pushSymbol(out, decl.id.name, "default", decl, true);
        } else {
          pushSymbol(out, "default", "default", node, true);
        }
        break;
      }
      default:
        break;
    }
  }

  return out;
}

type StaticImport = {
  readonly start?: number;
  readonly end?: number;
  readonly moduleRequest?: { readonly value?: string };
  readonly entries?: readonly {
    readonly localName?: { readonly value?: string };
    readonly importName?: { readonly kind?: string; readonly name?: string };
    /** `import type { X }` or `import { type X }` (oxc). */
    readonly isType?: boolean;
  }[];
};

type StaticExport = {
  readonly start?: number;
  readonly end?: number;
  readonly entries?: readonly {
    readonly start?: number;
    readonly end?: number;
    readonly moduleRequest?: { readonly value?: string } | null;
    readonly exportName?: { readonly kind?: string; readonly name?: string };
    readonly localName?: { readonly kind?: string; readonly name?: string };
    readonly importName?: { readonly kind?: string; readonly name?: string };
    /** `export type { X } from` (oxc). */
    readonly isType?: boolean;
  }[];
};

/**
 * Members read through each namespace binding (`import * as ns`): `ns.a`,
 * `ns["a"]`, and type positions `ns.A`. A binding that escapes — used bare
 * (passed, spread, assigned) or with a computed non-literal key — maps to
 * null, meaning "all exports". Import declarations themselves are skipped.
 */
export function namespaceMemberUses(
  program: unknown,
  locals: ReadonlySet<string>,
): Map<string, Set<string> | null> {
  const out = new Map<string, Set<string> | null>();
  for (const l of locals) out.set(l, new Set());
  if (locals.size === 0) return out;
  const add = (local: string, member: string | null) => {
    const cur = out.get(local);
    if (cur === null || cur === undefined) return;
    if (member === null) out.set(local, null);
    else cur.add(member);
  };
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown> & { type?: string };
    if (n.type === "ImportDeclaration") return;
    if (n.type === "MemberExpression") {
      const obj = n.object as { type?: string; name?: string } | undefined;
      if (obj?.type === "Identifier" && obj.name && locals.has(obj.name)) {
        const prop = n.property as
          | { type?: string; name?: string; value?: unknown }
          | undefined;
        if (!n.computed && prop?.name) add(obj.name, prop.name);
        else if (n.computed && typeof prop?.value === "string")
          add(obj.name, prop.value);
        else add(obj.name, null);
        if (n.computed) walk(n.property);
        return;
      }
    }
    if (n.type === "TSQualifiedName") {
      const left = n.left as { type?: string; name?: string } | undefined;
      const right = n.right as { name?: string } | undefined;
      if (left?.type === "Identifier" && left.name && locals.has(left.name)) {
        if (right?.name) add(left.name, right.name);
        return;
      }
    }
    if (
      n.type === "Identifier" &&
      typeof n.name === "string" &&
      locals.has(n.name)
    ) {
      add(n.name, null);
      return;
    }
    for (const value of Object.values(n)) {
      if (Array.isArray(value)) for (const item of value) walk(item);
      else if (value && typeof value === "object") walk(value);
    }
  };
  walk(program);
  return out;
}

function extractImportsFromModule(
  module: unknown,
  program?: unknown,
): ExtractedImport[] {
  const staticImports =
    (module as { staticImports?: readonly StaticImport[] } | null)
      ?.staticImports ?? [];
  // Namespace bindings narrowed to the members actually read (plan §4.2).
  const nsLocals = new Set<string>();
  for (const imp of staticImports)
    for (const e of imp.entries ?? [])
      if (
        (e.importName?.kind === "Namespace" ||
          e.importName?.kind === "NamespaceObject") &&
        e.localName?.value
      )
        nsLocals.add(e.localName.value);
  const nsUses =
    program === undefined ? new Map() : namespaceMemberUses(program, nsLocals);
  return staticImports.map((imp) => {
    const specifiers = (imp.entries ?? [])
      .map((e) => {
        if (e.localName?.value) return e.localName.value;
        if (e.importName?.kind === "Default") return "default";
        if (e.importName?.kind === "Namespace") return "*";
        return e.importName?.name ?? "";
      })
      .filter(Boolean);
    // Type-only when every binding is a type (`import type`, or all
    // `{ type X }`). A bare side-effect import has no bindings: value.
    const entries = imp.entries ?? [];
    const typeOnly = entries.length > 0 && entries.every((e) => e.isType);
    // The exported names this import binds, as the *target* module spells
    // them (`import { a as b }` → "a"). Symbol-level blast matches on these.
    const imported = entries
      .flatMap((e): string[] => {
        if (e.importName?.kind === "Default") return ["default"];
        if (
          e.importName?.kind === "Namespace" ||
          e.importName?.kind === "NamespaceObject"
        ) {
          const used = e.localName?.value
            ? nsUses.get(e.localName.value)
            : undefined;
          // Unknown or escaping namespace: every export is bound.
          return used ? [...used].sort() : ["*"];
        }
        return [e.importName?.name ?? ""];
      })
      .filter(Boolean);
    const row: ExtractedImport = {
      source: imp.moduleRequest?.value ?? "",
      specifiers,
      imported,
      ...(typeOnly ? { typeOnly: true } : {}),
    };
    if (typeof imp.start === "number") {
      return {
        ...row,
        start: imp.start,
        ...(typeof imp.end === "number" ? { end: imp.end } : {}),
      };
    }
    if (typeof imp.end === "number") {
      return { ...row, end: imp.end };
    }
    return row;
  });
}

function stringLiteralArg(args: readonly PosNode[] | undefined): string | null {
  const first = args?.[0];
  if (!first) return null;
  // Oxc may surface literals as Literal or as { type:"Literal", value }
  if (first.type === "Literal" && typeof first.value === "string") {
    return first.value.length > 0 ? first.value : null;
  }
  if (first.type === "StringLiteral" && typeof first.value === "string") {
    return first.value.length > 0 ? first.value : null;
  }
  return null;
}

function pushImportRow(
  out: ExtractedImport[],
  source: string,
  node: PosNode,
  kind?: "import" | "require",
): void {
  const row: ExtractedImport = {
    source,
    specifiers: [],
    ...(kind ? { kind } : {}),
  };
  if (typeof node.start === "number") {
    out.push({
      ...row,
      start: node.start,
      ...(typeof node.end === "number" ? { end: node.end } : {}),
    });
  } else {
    out.push(row);
  }
}

/** Static-string `import("…")` from the Oxc program AST (hard graph enrichment). */
function extractDynamicImportsFromProgram(program: unknown): ExtractedImport[] {
  const out: ExtractedImport[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const n = node as PosNode;
    if (n.type === "ImportExpression" && n.source) {
      const fromSrc = stringLiteralArg([n.source]);
      if (fromSrc) pushImportRow(out, fromSrc, n);
    }
    for (const value of Object.values(n)) {
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
      } else if (
        value &&
        typeof value === "object" &&
        "type" in (value as object)
      ) {
        walk(value);
      }
    }
  };
  walk(program);
  return out;
}

/**
 * Static `require("…")` and `createRequire(…)("…")` (M-059 / P-E4).
 * Variable-bound require (after createRequire assignment) is out of scope.
 */
function extractRequireCallsFromProgram(program: unknown): ExtractedImport[] {
  const out: ExtractedImport[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const n = node as PosNode;
    if (n.type === "CallExpression" && n.callee) {
      const lit = stringLiteralArg(n.arguments);
      if (lit) {
        if (n.callee.type === "Identifier" && n.callee.name === "require") {
          pushImportRow(out, lit, n, "require");
        } else if (
          n.callee.type === "CallExpression" &&
          n.callee.callee?.type === "Identifier" &&
          n.callee.callee.name === "createRequire"
        ) {
          pushImportRow(out, lit, n, "require");
        }
      }
    }
    for (const value of Object.values(n)) {
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
      } else if (
        value &&
        typeof value === "object" &&
        "type" in (value as object)
      ) {
        walk(value);
      }
    }
  };
  walk(program);
  return out;
}

function extractExportsFromModule(module: unknown): ExtractedExport[] {
  const staticExports =
    (module as { staticExports?: readonly StaticExport[] } | null)
      ?.staticExports ?? [];
  const out: ExtractedExport[] = [];
  for (const block of staticExports) {
    for (const entry of block.entries ?? []) {
      const kind = entry.exportName?.kind ?? "Name";
      let name = entry.exportName?.name;
      if (kind === "Default" || (!name && kind === "None")) {
        name =
          kind === "Default"
            ? "default"
            : (entry.localName?.name ?? entry.importName?.name ?? "default");
      }
      if (kind === "All") name = "*";
      if (!name) continue;
      const start = entry.start ?? block.start;
      const end = entry.end ?? block.end;
      const source = entry.moduleRequest?.value;
      out.push({
        name,
        kind: kind.toLowerCase(),
        ...(typeof start === "number" ? { start } : {}),
        ...(typeof end === "number" ? { end } : {}),
        ...(source !== undefined ? { source } : {}),
        ...(source !== undefined && entry.isType ? { typeOnly: true } : {}),
        ...(source !== undefined
          ? {
              importedName:
                entry.importName?.kind === "All" ||
                entry.importName?.kind === "AllButDefault"
                  ? "*"
                  : (entry.importName?.name ?? name),
            }
          : {}),
      });
    }
  }
  return out;
}

function pushNamedRef(
  out: ExtractedReference[],
  name: string | undefined,
  kind: string,
  node: PosNode | null | undefined,
  via?: "member",
): void {
  if (!name) return;
  const { start, end } = range(node);
  out.push({ name, kind, start, end, ...(via ? { via } : {}) });
}

function heritageIdentifier(node: PosNode | null | undefined): PosNode | null {
  if (!node) return null;
  if (node.type === "Identifier") return node;
  if (node.expression?.type === "Identifier") return node.expression;
  return null;
}

/** Property name of a non-computed MemberExpression / OptionalMemberExpression. */
function memberPropertyName(callee: PosNode): PosNode | null {
  if (
    callee.type !== "MemberExpression" &&
    callee.type !== "OptionalMemberExpression" &&
    callee.type !== "ChainExpression"
  ) {
    return null;
  }
  // Optional chaining may wrap: ChainExpression → MemberExpression
  if (callee.type === "ChainExpression") {
    return callee.expression ? memberPropertyName(callee.expression) : null;
  }
  // Skip computed: obj[expr]()
  if ((callee as { computed?: boolean }).computed === true) return null;
  const prop = callee.property;
  if (prop?.type === "Identifier" && prop.name) return prop;
  return null;
}

function walkReferences(node: unknown, out: ExtractedReference[]): void {
  if (!node || typeof node !== "object") return;
  const n = node as PosNode;

  if (n.type === "CallExpression" && n.callee) {
    if (n.callee.type === "Identifier") {
      pushNamedRef(out, n.callee.name, "call", n.callee);
    } else {
      const prop = memberPropertyName(n.callee);
      if (prop) {
        pushNamedRef(out, prop.name, "call", prop, "member");
      }
    }
  }

  if (n.type === "ClassDeclaration" || n.type === "ClassExpression") {
    const superId = heritageIdentifier(n.superClass);
    pushNamedRef(out, superId?.name, "extends", superId);
    for (const impl of n.implements ?? []) {
      const id = heritageIdentifier(impl);
      pushNamedRef(out, id?.name, "implements", id);
    }
  }

  if (n.type === "TSInterfaceDeclaration") {
    const ext = n.extends;
    const list = Array.isArray(ext) ? ext : ext ? [ext] : [];
    for (const item of list) {
      const id = heritageIdentifier(item);
      pushNamedRef(out, id?.name, "extends", id);
    }
  }

  for (const value of Object.values(n)) {
    if (Array.isArray(value)) {
      for (const item of value) walkReferences(item, out);
    } else if (
      value &&
      typeof value === "object" &&
      "type" in (value as object)
    ) {
      walkReferences(value, out);
    }
  }
}

function mapDiagnostics(
  errors: readonly {
    severity?: string;
    message?: string;
    labels?: readonly { start?: number; end?: number }[];
  }[],
): ParseDiagnostic[] {
  return errors.map((e) => {
    const label = e.labels?.[0];
    const severity =
      e.severity?.toLowerCase() === "warning" ? "warning" : "error";
    return {
      severity,
      message: e.message ?? "Parse error",
      ...(typeof label?.start === "number" ? { start: label.start } : {}),
      ...(typeof label?.end === "number" ? { end: label.end } : {}),
    };
  });
}

/**
 * Parse `content` with Oxc as `lang`, tagged as a typescript ParseResult so the
 * typescript extractors accept it. The SFC plugin (M-109) feeds masked
 * `.vue` / `.svelte` / `.astro` text through here.
 */
export function parseOxcSource(
  path: string,
  content: string,
  lang: NonNullable<ParserOptions["lang"]>,
): Result<ParseResult, PrismError> {
  try {
    const result = parseSync(path, content, { lang });
    const diagnostics = mapDiagnostics(result.errors ?? []);
    return ok({
      pluginId: TYPESCRIPT_PLUGIN_ID,
      path,
      ast: {
        program: result.program,
        module: result.module,
        diagnostics,
      } satisfies OxcAst,
      diagnostics,
    });
  } catch (cause) {
    return err(
      prismError(
        PrismErrorCode.ANALYZER_FAILED,
        `Oxc parse threw for ${path}`,
        { path, cause: String(cause) },
      ),
    );
  }
}

/** Oxc-backed TypeScript / JavaScript / JSX language plugin (M-006). */
export function createTypescriptPlugin(): LanguagePlugin {
  return {
    id: TYPESCRIPT_PLUGIN_ID,
    spiVersion: ANALYZER_SPI_VERSION,
    extensions: [...EXTENSIONS],
    capabilities: {
      detect: true,
      parse: true,
      extractSymbols: true,
      extractImports: true,
      extractExports: true,
      extractReferences: true,
    },
    detect(input) {
      return EXTENSIONS.includes(
        extensionOf(input.path) as (typeof EXTENSIONS)[number],
      );
    },
    async parse(input: ParseInput) {
      if (
        !EXTENSIONS.includes(
          extensionOf(input.path) as (typeof EXTENSIONS)[number],
        )
      ) {
        return err(
          prismError(
            PrismErrorCode.ANALYZER_FAILED,
            `typescript plugin does not handle path: ${input.path}`,
            { path: input.path },
          ),
        );
      }

      return parseOxcSource(input.path, input.content, langForPath(input.path));
    },
    extractSymbols(parseResult) {
      const gate = ensureOwnParse(parseResult);
      if (!gate.ok) return gate;
      const symbols = extractSymbolsFromProgram(gate.value.program);
      const extraction: SymbolExtraction = { symbols };
      return ok(extraction);
    },
    extractImports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      if (!gate.ok) return gate;
      const staticOnes = extractImportsFromModule(
        gate.value.module,
        gate.value.program,
      );
      const dynamicOnes = extractDynamicImportsFromProgram(gate.value.program);
      const requireOnes = extractRequireCallsFromProgram(gate.value.program);
      // Dedupe by kind+source+start
      const seen = new Set<string>();
      const imports: ExtractedImport[] = [];
      for (const imp of [...staticOnes, ...dynamicOnes, ...requireOnes]) {
        const key = `${imp.kind ?? "import"}\0${imp.source}\0${imp.start ?? ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        imports.push(imp);
      }
      const extraction: ImportExtraction = { imports };
      return ok(extraction);
    },
    extractExports(parseResult) {
      const gate = ensureOwnParse(parseResult);
      if (!gate.ok) return gate;
      const exports = extractExportsFromModule(gate.value.module);
      const extraction: ExportExtraction = { exports };
      return ok(extraction);
    },
    extractReferences(parseResult) {
      const gate = ensureOwnParse(parseResult);
      if (!gate.ok) return gate;
      const references: ExtractedReference[] = [];
      walkReferences(gate.value.program, references);
      const extraction: ReferenceExtraction = { references };
      return ok(extraction);
    },
  };
}

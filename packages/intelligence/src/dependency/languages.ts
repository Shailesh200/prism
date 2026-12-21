/**
 * Import resolution for the tree-sitter languages (M-106 / ADR-0072).
 *
 * Each language finds the files an import names the way its toolchain does,
 * reading only manifests on disk (go.mod, Cargo.toml, composer.json, .csproj,
 * pyproject.toml). Languages without per-file imports (Go packages, Java /
 * Kotlin / C# / PHP namespaces, Ruby autoloading) also get "same scope" edges:
 * a file that names a type another file of its package declares depends on it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isTestPath,
  type IndexedFile,
  type IndexSnapshot,
} from "@repo-prism/shared";
import { resolveRelativePath } from "./resolve.js";

/** Plugin ids resolved here instead of by the TypeScript resolver. */
export const TREE_SITTER_LANGUAGE_IDS: ReadonlySet<string> = new Set([
  "python",
  "go",
  "java",
  "kotlin",
  "csharp",
  "rust",
  "ruby",
  "php",
]);

export type LanguageEdge = {
  readonly fromPath: string;
  readonly toPath: string;
  readonly source: string;
  /** Names bound from the target, when the import lists them. */
  readonly imported?: readonly string[];
};

export type LanguageUnresolved = {
  readonly from: string;
  readonly source: string;
  readonly reason: string;
  readonly external?: true;
};

type Ctx = {
  readonly root: string;
  readonly paths: ReadonlySet<string>;
  readonly allPaths: readonly string[];
  readonly edges: LanguageEdge[];
  readonly unresolved: LanguageUnresolved[];
};

const SCOPE_KINDS = new Set(["package", "namespace"]);
const TYPE_KINDS = new Set([
  "class",
  "interface",
  "enum",
  "record",
  "struct",
  "object",
  "trait",
  "type",
  "function",
]);

const dirOf = (p: string) =>
  p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
const joinPath = (...parts: string[]) => parts.filter(Boolean).join("/");

function readText(root: string, path: string): string | null {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch {
    return null;
  }
}

function edge(
  ctx: Ctx,
  from: string,
  to: string,
  source: string,
  imported?: readonly string[],
) {
  if (from === to) return;
  ctx.edges.push({
    fromPath: from,
    toPath: to,
    source,
    ...(imported && imported.length > 0 ? { imported } : {}),
  });
}

function miss(ctx: Ctx, from: string, source: string, external: boolean) {
  ctx.unresolved.push({
    from,
    source,
    reason: external ? "bare_specifier" : "unresolved_module",
    ...(external ? { external: true as const } : {}),
  });
}

/** Every name a file mentions: `a.b.C` counts as `a.b.C` and `C`. */
function referencedNames(file: IndexedFile): Set<string> {
  const out = new Set<string>();
  for (const r of file.references) {
    out.add(r.name);
    const last = r.name.split(/::|\.|\\/).pop();
    if (last) out.add(last);
  }
  return out;
}

/** Files of `candidates` declaring a name `file` mentions; all of them if none do. */
function narrow(
  candidates: readonly IndexedFile[],
  names: ReadonlySet<string>,
): IndexedFile[] {
  const hit = candidates.filter((c) =>
    c.symbols.some((s) => !SCOPE_KINDS.has(s.kind) && names.has(s.name)),
  );
  return hit.length > 0 ? hit : [...candidates];
}

// ---------------------------------------------------------------- Python

function resolvePython(ctx: Ctx, files: readonly IndexedFile[]) {
  const roots = new Set(["", "src", "lib"]);
  for (const p of ctx.allPaths) {
    if (/(^|\/)(pyproject\.toml|setup\.py|setup\.cfg)$/.test(p)) {
      roots.add(dirOf(p));
      roots.add(joinPath(dirOf(p), "src"));
    }
  }
  const moduleFile = (base: string, dotted: string): string | null => {
    const rel = dotted.split(".").filter(Boolean).join("/");
    for (const c of [
      `${joinPath(base, rel)}.py`,
      `${joinPath(base, rel)}/__init__.py`,
      `${joinPath(base, rel)}.pyi`,
    ]) {
      if (ctx.paths.has(c)) return c;
    }
    return null;
  };
  for (const file of files) {
    for (const imp of file.imports) {
      const names = imp.imported ?? [];
      const dots = /^\.*/.exec(imp.source)?.[0].length ?? 0;
      let bases: string[];
      let mod = imp.source.slice(dots);
      if (dots > 0) {
        let base = dirOf(file.path);
        for (let i = 1; i < dots; i += 1) base = dirOf(base);
        bases = [base];
      } else {
        bases = [...roots];
      }
      // Submodules bound by name (`from pkg import mod`), else the module itself.
      const subs = new Set<string>();
      let whole: string | null = null;
      for (const base of bases) {
        for (const n of names) {
          const sub = moduleFile(base, mod ? `${mod}.${n}` : n);
          if (sub) subs.add(sub);
        }
        whole =
          subs.size === names.length && names.length > 0
            ? null
            : mod
              ? moduleFile(base, mod)
              : dots > 0
                ? moduleFile(base, "__init__")
                : null;
        if (whole || subs.size > 0) break;
      }
      if (!whole && subs.size === 0)
        miss(ctx, file.path, imp.source, dots === 0);
      for (const h of subs) edge(ctx, file.path, h, imp.source);
      if (whole) edge(ctx, file.path, whole, imp.source, names);
    }
    // pytest loads every conftest.py above a test file.
    if (isTestPath(file.path)) {
      let dir = dirOf(file.path);
      for (;;) {
        const conftest = joinPath(dir, "conftest.py");
        if (ctx.paths.has(conftest)) edge(ctx, file.path, conftest, "conftest");
        if (!dir) break;
        dir = dirOf(dir);
      }
    }
  }
}

// ---------------------------------------------------------------- Go

function resolveGo(ctx: Ctx, files: readonly IndexedFile[]) {
  const modules: { dir: string; name: string }[] = [];
  for (const p of ctx.allPaths) {
    if (!/(^|\/)go\.mod$/.test(p)) continue;
    const name = /^module\s+(\S+)/m.exec(readText(ctx.root, p) ?? "")?.[1];
    if (name) modules.push({ dir: dirOf(p), name });
  }
  modules.sort((a, b) => b.name.length - a.name.length);
  const byDir = new Map<string, IndexedFile[]>();
  for (const f of files) {
    const d = dirOf(f.path);
    byDir.set(d, [...(byDir.get(d) ?? []), f]);
  }
  const sources = (dir: string) =>
    (byDir.get(dir) ?? []).filter((f) => !f.path.endsWith("_test.go"));
  for (const file of files) {
    const names = referencedNames(file);
    for (const imp of file.imports) {
      const mod = modules.find(
        (m) => imp.source === m.name || imp.source.startsWith(`${m.name}/`),
      );
      const dir = mod
        ? joinPath(mod.dir, imp.source.slice(mod.name.length + 1))
        : null;
      const targets = dir === null ? [] : sources(dir);
      if (targets.length === 0) {
        miss(ctx, file.path, imp.source, mod === undefined);
        continue;
      }
      for (const t of narrow(targets, names))
        edge(ctx, file.path, t.path, imp.source);
    }
    // Files of one package see each other's declarations without imports.
    const siblings = sources(dirOf(file.path)).filter(
      (f) => f.path !== file.path,
    );
    const used = siblings.filter((s) =>
      s.symbols.some((sym) => sym.kind !== "package" && names.has(sym.name)),
    );
    const targets =
      file.path.endsWith("_test.go") && used.length === 0 ? siblings : used;
    for (const t of targets) edge(ctx, file.path, t.path, "(same package)");
  }
}

// ------------------------------------------- Java, Kotlin, C#, PHP (namespaces)

type ScopeIndex = {
  readonly scopeOf: Map<string, string>;
  readonly fqn: Map<string, IndexedFile[]>;
  readonly scopeFiles: Map<string, IndexedFile[]>;
};

function add<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (!list) map.set(key, [value]);
  else if (!list.includes(value)) list.push(value);
}

function indexScopes(files: readonly IndexedFile[], sep: string): ScopeIndex {
  const scopeOf = new Map<string, string>();
  const fqn = new Map<string, IndexedFile[]>();
  const scopeFiles = new Map<string, IndexedFile[]>();
  for (const f of files) {
    const scopes = f.symbols.filter((s) => SCOPE_KINDS.has(s.kind));
    const fileScope = scopes.find(
      (s) =>
        !f.symbols.some(
          (o) =>
            o !== s &&
            o.start >= s.start &&
            o.end <= s.end &&
            !SCOPE_KINDS.has(o.kind),
        ),
    );
    for (const s of f.symbols) {
      if (!TYPE_KINDS.has(s.kind)) continue;
      const inner = scopes
        .filter((sc) => sc.start <= s.start && sc.end >= s.end)
        .sort((a, b) => b.start - a.start)[0];
      const scope = (inner ?? fileScope)?.name.replace(/^\\/, "") ?? "";
      add(fqn, scope ? `${scope}${sep}${s.name}` : s.name, f);
      add(scopeFiles, scope, f);
      if (!scopeOf.has(f.path)) scopeOf.set(f.path, scope);
    }
    if (!scopeOf.has(f.path) && fileScope) scopeOf.set(f.path, fileScope.name);
  }
  return { scopeOf, fqn, scopeFiles };
}

/** `.csproj` projects: file → the files of projects it may use (own + referenced). */
function csprojVisibility(
  ctx: Ctx,
): ((from: string, to: string) => boolean) | null {
  const projects = ctx.allPaths.filter((p) => p.endsWith(".csproj"));
  if (projects.length === 0) return null;
  const refs = new Map<string, string[]>();
  for (const p of projects) {
    const text = readText(ctx.root, p) ?? "";
    const out: string[] = [];
    for (const m of text.matchAll(/<ProjectReference\s+Include="([^"]+)"/g)) {
      const inc = m[1]!.replace(/\\/g, "/");
      const target = resolveRelativePath(
        p,
        inc.startsWith(".") ? inc : `./${inc}`,
      );
      if (target) out.push(target);
    }
    refs.set(p, out);
  }
  const dirs = projects
    .map((p) => ({ p, dir: dirOf(p) }))
    .sort((a, b) => b.dir.length - a.dir.length);
  const projectOf = (file: string) =>
    dirs.find(({ dir }) => !dir || file.startsWith(`${dir}/`))?.p;
  const reach = (start: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const p = stack.pop()!;
      if (seen.has(p)) continue;
      seen.add(p);
      stack.push(...(refs.get(p) ?? []));
    }
    return seen;
  };
  const cache = new Map<string, Set<string>>();
  return (from, to) => {
    const a = projectOf(from);
    const b = projectOf(to);
    if (!a || !b) return true;
    let r = cache.get(a);
    if (!r) cache.set(a, (r = reach(a)));
    return r.has(b);
  };
}

function psr4(ctx: Ctx): { prefix: string; dir: string }[] {
  const out: { prefix: string; dir: string }[] = [];
  for (const p of ctx.allPaths) {
    if (!/(^|\/)composer\.json$/.test(p) || p.includes("vendor/")) continue;
    try {
      const json = JSON.parse(readText(ctx.root, p) ?? "{}") as Record<
        string,
        { "psr-4"?: Record<string, string | string[]> }
      >;
      for (const section of ["autoload", "autoload-dev"]) {
        for (const [prefix, dirs] of Object.entries(
          json[section]?.["psr-4"] ?? {},
        )) {
          for (const d of [dirs].flat())
            out.push({ prefix, dir: joinPath(dirOf(p), d.replace(/\/$/, "")) });
        }
      }
    } catch {
      // Unreadable composer.json: namespace declarations still resolve.
    }
  }
  return out.sort((a, b) => b.prefix.length - a.prefix.length);
}

function resolveScoped(
  ctx: Ctx,
  files: readonly IndexedFile[],
  lang: "java" | "csharp" | "php",
) {
  const sep = lang === "php" ? "\\" : ".";
  const idx = indexScopes(files, sep);
  const visible = lang === "csharp" ? csprojVisibility(ctx) : null;
  const autoload = lang === "php" ? psr4(ctx) : [];
  const topSegments = new Set(
    [...idx.fqn.keys(), ...idx.scopeFiles.keys()].map((k) => k.split(sep)[0]),
  );
  const ok = (from: string) => (t: IndexedFile) =>
    t.path !== from && (!visible || visible(from, t.path));
  for (const file of files) {
    const names = referencedNames(file);
    const keep = ok(file.path);
    for (const imp of file.imports) {
      const src = imp.source.replace(/^\\/, "");
      let targets: IndexedFile[] = [];
      if (src.endsWith(`${sep}*`)) {
        const scope = src.slice(0, -2);
        targets = narrow(
          idx.scopeFiles.get(scope) ?? idx.fqn.get(scope) ?? [],
          names,
        );
      } else if (lang === "csharp" && idx.scopeFiles.has(src)) {
        targets = narrow(idx.scopeFiles.get(src)!, names);
      } else {
        // `a.b.C`, else `a.b.C.member` (static import / nested type).
        const parts = src.split(sep);
        for (let k = parts.length; k > 0 && targets.length === 0; k -= 1) {
          targets = idx.fqn.get(parts.slice(0, k).join(sep)) ?? [];
          if (k < parts.length - 2) break;
        }
        if (targets.length === 0) {
          const rule = autoload.find((r) => `${src}\\`.startsWith(r.prefix));
          const path =
            rule &&
            `${joinPath(rule.dir, src.slice(rule.prefix.length).replace(/\\/g, "/"))}.php`;
          const hit = path ? files.find((f) => f.path === path) : undefined;
          if (hit) targets = [hit];
        }
      }
      targets = targets.filter(keep);
      if (targets.length === 0) {
        // External unless this repo declares the import's parent namespace
        // or one under it (`com.google.errorprone` is not `com.google.gson`).
        const parent = src.split(sep).slice(0, -1).join(sep);
        const external =
          !topSegments.has(src.split(sep)[0]) ||
          ![...idx.scopeFiles.keys()].some(
            (k) =>
              k === parent ||
              k.startsWith(`${parent}${sep}`) ||
              (parent.startsWith(`${k}${sep}`) && k.includes(sep)),
          );
        miss(ctx, file.path, imp.source, external);
        continue;
      }
      for (const t of targets) edge(ctx, file.path, t.path, imp.source);
    }
    // Same package / namespace (C#: and every enclosing namespace).
    const scope = idx.scopeOf.get(file.path) ?? "";
    const scopes = [scope];
    if (lang === "csharp") {
      const parts = scope.split(".");
      for (let k = parts.length - 1; k > 0; k -= 1)
        scopes.push(parts.slice(0, k).join("."));
    }
    for (const name of names) {
      const qualified = name.replace(/^\\/, "").replace(/::|\\/g, sep);
      const direct = qualified.includes(sep)
        ? (idx.fqn.get(qualified) ?? [])
        : [];
      const local = scopes.flatMap(
        (s) => idx.fqn.get(s ? `${s}${sep}${name}` : name) ?? [],
      );
      for (const t of [...direct, ...local].filter(keep)) {
        edge(
          ctx,
          file.path,
          t.path,
          direct.includes(t)
            ? qualified
            : `(same ${lang === "java" ? "package" : "namespace"}) ${name}`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------- Rust

function expandUse(text: string): string[] {
  const clean = text.replace(/\s+/g, "");
  const open = clean.indexOf("{");
  if (open < 0) return [clean.replace(/as\w+$/, "")];
  const head = clean.slice(0, open);
  const body = clean.slice(open + 1, clean.lastIndexOf("}"));
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.flatMap((p) => expandUse(`${head}${p}`));
}

function resolveRust(ctx: Ctx, files: readonly IndexedFile[]) {
  type Crate = { dir: string; ident: string; root?: string; src: string };
  const crates: Crate[] = [];
  for (const p of ctx.allPaths) {
    if (!/(^|\/)Cargo\.toml$/.test(p)) continue;
    const text = readText(ctx.root, p) ?? "";
    const dir = dirOf(p);
    const name = /\[package\][^[]*?\bname\s*=\s*"([^"]+)"/s.exec(text)?.[1];
    // `[lib] path` / `[[bin]] path` override the src/lib.rs, src/main.rs default.
    const declared = (section: string) => {
      const m = new RegExp(
        `\\[${section}\\][^[]*?\\bpath\\s*=\\s*"([^"]+)"`,
        "s",
      ).exec(text);
      return m ? joinPath(dir, m[1]!) : undefined;
    };
    const root = [
      declared("lib"),
      joinPath(dir, "src/lib.rs"),
      declared("\\[bin\\]"),
      joinPath(dir, "src/main.rs"),
    ].find((r) => r !== undefined && ctx.paths.has(r));
    crates.push({
      dir,
      ident: (name ?? "").replace(/-/g, "_"),
      ...(root ? { root } : {}),
      src: root ? dirOf(root) : joinPath(dir, "src"),
    });
  }
  crates.sort((a, b) => b.dir.length - a.dir.length);
  const crateOf = (path: string): Crate =>
    crates.find((c) => !c.dir || path.startsWith(`${c.dir}/`)) ?? {
      dir: "",
      ident: "",
      src: "src",
    };
  /** Module path of a file under the crate's source dir: `src/a/b.rs` → [a, b]. */
  const modulePath = (path: string): { base: string; segs: string[] } => {
    const crate = crateOf(path);
    if (!path.startsWith(`${crate.src}/`))
      return { base: dirOf(path), segs: [] };
    const rel = path
      .slice(crate.src.length + 1)
      .replace(/\.rs$/, "")
      .split("/");
    const last = rel[rel.length - 1];
    if (
      last === "mod" ||
      path === crate.root ||
      (rel.length === 1 && (last === "lib" || last === "main"))
    )
      rel.pop();
    return { base: crate.src, segs: rel };
  };
  /** The file of the longest module prefix of `segs`; the crate root for none. */
  const fileFor = (
    crate: Crate,
    base: string,
    segs: string[],
    self: string,
  ) => {
    for (let k = segs.length; k > 0; k -= 1) {
      const rel = segs.slice(0, k).join("/");
      for (const c of [`${base}/${rel}.rs`, `${base}/${rel}/mod.rs`])
        if (c !== self && ctx.paths.has(c)) return c;
    }
    return crate.root && crate.root !== self ? crate.root : null;
  };
  for (const file of files) {
    const here = modulePath(file.path);
    const crate = crateOf(file.path);
    for (const imp of file.imports) {
      for (const use of expandUse(imp.source)) {
        const segs = use.split("::").filter((s) => s && s !== "*");
        const first = segs[0];
        const other = crates.find((c) => c.ident && c.ident === first);
        let target: string | null;
        if (first === "crate") {
          target = fileFor(crate, crate.src, segs.slice(1), file.path);
        } else if (first === "self" || first === "super") {
          const path = [...here.segs];
          let i = 0;
          for (; segs[i] === "self" || segs[i] === "super"; i += 1)
            if (segs[i] === "super") path.pop();
          // `mod x;` in a.rs declares a/x.rs: the child of the file's module.
          path.push(...segs.slice(i));
          if (path.length === 0) continue; // `use super::*` in an inline test module
          target = fileFor(crate, here.base, path, file.path);
        } else if (other) {
          target = fileFor(other, other.src, segs.slice(1), file.path);
        } else {
          // 2018 paths: a child module of this one, else another crate.
          const hit = file.path.startsWith(`${crate.src}/`)
            ? fileFor(crate, here.base, [...here.segs, ...segs], file.path)
            : null;
          if (!hit || hit === crate.root) {
            miss(ctx, file.path, use, true);
            continue;
          }
          target = hit;
        }
        if (target) edge(ctx, file.path, target, use);
        else miss(ctx, file.path, use, false);
      }
    }
  }
}

// ---------------------------------------------------------------- Ruby

const underscore = (s: string) =>
  s
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .toLowerCase();

function resolveRuby(ctx: Ctx, files: readonly IndexedFile[]) {
  // Zeitwerk: app/<kind>/billing/invoice.rb and lib/billing/invoice.rb hold Billing::Invoice.
  const byKey = new Map<string, string[]>();
  const byBase = new Map<string, string[]>();
  for (const f of files) {
    if (isTestPath(f.path)) continue;
    const m = /(?:^|\/)(?:app\/[^/]+|lib)\/(.+)\.rb$/.exec(f.path);
    if (!m) continue;
    add(byKey, m[1]!.replace(/^concerns\//, ""), f.path);
    add(byBase, m[1]!.split("/").pop()!, f.path);
  }
  for (const file of files) {
    for (const imp of file.imports) {
      const rel = imp.source.startsWith(".")
        ? resolveRelativePath(file.path, imp.source)
        : null;
      const candidates =
        rel !== null
          ? [rel, `${rel}.rb`]
          : ["lib/", "", "app/", "spec/", "test/"].map(
              (d) => `${d}${imp.source}.rb`,
            );
      const hit = candidates.find((c) => ctx.paths.has(c));
      if (hit) edge(ctx, file.path, hit, imp.source);
      else miss(ctx, file.path, imp.source, rel === null);
    }
    for (const r of file.references) {
      if (r.kind !== "type" && r.kind !== "extends") continue;
      const key = r.name
        .replace(/^::/, "")
        .split("::")
        .map(underscore)
        .join("/");
      const exact = byKey.get(key);
      const byName = byBase.get(key.split("/").pop()!);
      const targets = exact ?? (byName?.length === 1 ? byName : []);
      for (const t of targets) edge(ctx, file.path, t, r.name);
    }
  }
}

/**
 * Edges for every file the tree-sitter plugins analysed. Read-only on the
 * snapshot; reads manifests from `snapshot.rootPath`.
 */
export function resolveLanguageImports(snapshot: IndexSnapshot): {
  edges: LanguageEdge[];
  unresolved: LanguageUnresolved[];
} {
  const byLang = new Map<string, IndexedFile[]>();
  for (const f of snapshot.files) {
    if (
      f.status !== "analyzed" ||
      !f.pluginId ||
      !TREE_SITTER_LANGUAGE_IDS.has(f.pluginId)
    )
      continue;
    add(byLang, f.pluginId, f);
  }
  const ctx: Ctx = {
    root: snapshot.rootPath,
    paths: new Set(
      snapshot.files.filter((f) => f.status === "analyzed").map((f) => f.path),
    ),
    allPaths: snapshot.files.map((f) => f.path),
    edges: [],
    unresolved: [],
  };
  if (byLang.size === 0) return { edges: [], unresolved: [] };
  const get = (id: string) => byLang.get(id) ?? [];
  if (get("python").length) resolvePython(ctx, get("python"));
  if (get("go").length) resolveGo(ctx, get("go"));
  // Kotlin and Java share packages and call each other freely.
  const jvm = [...get("java"), ...get("kotlin")];
  if (jvm.length) resolveScoped(ctx, jvm, "java");
  if (get("csharp").length) resolveScoped(ctx, get("csharp"), "csharp");
  if (get("php").length) resolveScoped(ctx, get("php"), "php");
  if (get("rust").length) resolveRust(ctx, get("rust"));
  if (get("ruby").length) resolveRuby(ctx, get("ruby"));
  return ctx;
}

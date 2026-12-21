/**
 * DevOps and stylesheet soft-impact edges (M-109): docker-compose, Terraform,
 * Kustomize, Helm, local CI actions and Sass/Less/CSS imports. Every edge
 * runs from the file that refers to the path to the file it names, so
 * "what breaks if I change X" lists the referrer.
 */

import { posix } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  basenameOf,
  dirnamePosix,
  pushEdge,
  readText,
  type SoftImpactEdge,
} from "./soft-impact-utils.js";

type Sink = {
  readonly pathSet: ReadonlySet<string>;
  readonly allPaths: readonly string[];
  readonly edges: SoftImpactEdge[];
  readonly seen: Set<string>;
};

/** Repo path for `rel` written in a file under `dir`; null outside the repo. */
function repoPath(dir: string, rel: string): string | null {
  if (/^[a-z]+:\/\//i.test(rel) || rel.startsWith("$")) return null;
  const joined = rel.startsWith("/")
    ? rel.slice(1)
    : posix.join(dir || ".", rel);
  const normal = posix.normalize(joined).replace(/\/$/, "");
  if (normal === ".." || normal.startsWith("../")) return null;
  return normal === "." ? "" : normal;
}

/** The file itself, or (capped) the files under it when it is a directory. */
function filesAt(sink: Sink, path: string, cap = 40): string[] {
  if (sink.pathSet.has(path)) return [path];
  const prefix = path ? `${path}/` : "";
  return sink.allPaths.filter((p) => p.startsWith(prefix)).slice(0, cap);
}

function link(
  sink: Sink,
  from: string,
  targets: readonly string[],
  edge: Omit<SoftImpactEdge, "from" | "to">,
): void {
  for (const to of targets) {
    if (to !== from) pushEdge(sink.edges, { from, to, ...edge }, sink.seen);
  }
}

function yamlOf(source: string): unknown {
  try {
    return parseYaml(source, { strict: false, uniqueKeys: false });
  } catch {
    return null; // A file that does not parse yields no edges, not a failure.
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  return [];
}

export function isComposeFile(base: string): boolean {
  return /^(?:docker-)?compose(?:[.-].*)?\.ya?ml$/i.test(base);
}

export function isKustomization(base: string): boolean {
  return /^kustomization\.ya?ml$/i.test(base);
}

/** Helm template: `<chart>/templates/**` next to a `Chart.yaml`. */
export function helmChartRoot(
  path: string,
  pathSet: ReadonlySet<string>,
): string | null {
  const m = /^(.*?)\/?templates\/.+\.(?:ya?ml|tpl|txt)$/i.exec(path);
  if (!m) return null;
  const root = m[1] ?? "";
  return pathSet.has(posix.join(root || ".", "Chart.yaml")) ? root : null;
}

/** `build` / `env_file` / bind volumes / `extends.file` / config files. */
export function parseCompose(path: string, source: string, sink: Sink): void {
  const dir = dirnamePosix(path);
  const doc = record(yamlOf(source));
  const base = basenameOf(path);
  const edge = (reason: string, evidence: string) => ({
    lane: "ci" as const,
    reason,
    confidence: "high" as const,
    evidence: [`${base}#${evidence}`],
    category: "config" as const,
  });
  for (const [name, raw] of Object.entries(record(doc.services))) {
    const svc = record(raw);
    const build = svc.build;
    const context =
      typeof build === "string" ? build : strings(record(build).context)[0];
    if (context !== undefined) {
      const ctx = repoPath(dir, context);
      const dockerfile = strings(record(build).dockerfile)[0] ?? "Dockerfile";
      const target = ctx === null ? null : repoPath(ctx, dockerfile);
      if (target !== null && sink.pathSet.has(target))
        link(
          sink,
          path,
          [target],
          edge("compose build", `services.${name}.build`),
        );
    }
    const envFiles = [
      ...strings(svc.env_file),
      ...(Array.isArray(svc.env_file)
        ? svc.env_file.flatMap((e) => strings(record(e).path))
        : []),
    ];
    for (const file of envFiles) {
      const target = repoPath(dir, file);
      if (target !== null && sink.pathSet.has(target))
        link(
          sink,
          path,
          [target],
          edge("compose env_file", `services.${name}.env_file`),
        );
    }
    for (const volume of Array.isArray(svc.volumes) ? svc.volumes : []) {
      const src =
        typeof volume === "string"
          ? volume.split(":")[0]!
          : strings(record(volume).source)[0];
      // Named volumes (`data:/var/lib`) are not paths.
      if (!src || !/^[./]/.test(src)) continue;
      const target = repoPath(dir, src);
      if (target !== null)
        link(
          sink,
          path,
          filesAt(sink, target),
          edge("compose bind mount", `services.${name}.volumes`),
        );
    }
    const extendsFile = strings(record(svc.extends).file)[0];
    const ext = extendsFile ? repoPath(dir, extendsFile) : null;
    if (ext !== null && sink.pathSet.has(ext))
      link(
        sink,
        path,
        [ext],
        edge("compose extends", `services.${name}.extends`),
      );
  }
  for (const section of ["configs", "secrets"] as const) {
    for (const [name, raw] of Object.entries(record(doc[section]))) {
      const file = strings(record(raw).file)[0];
      const target = file ? repoPath(dir, file) : null;
      if (target !== null && sink.pathSet.has(target))
        link(
          sink,
          path,
          [target],
          edge(`compose ${section}`, `${section}.${name}`),
        );
    }
  }
}

/** `resources`, `components`, patches and generator files. */
export function parseKustomization(
  path: string,
  source: string,
  sink: Sink,
): void {
  const dir = dirnamePosix(path);
  const doc = record(yamlOf(source));
  const refs: [string, string][] = [];
  for (const key of ["resources", "components", "bases", "crds"])
    for (const r of strings(doc[key])) refs.push([key, r]);
  for (const r of strings(doc.patchesStrategicMerge))
    refs.push(["patchesStrategicMerge", r]);
  for (const key of ["patches", "patchesJson6902"])
    for (const p of Array.isArray(doc[key]) ? doc[key] : [])
      for (const r of strings(record(p).path)) refs.push([key, r]);
  for (const key of ["configMapGenerator", "secretGenerator"])
    for (const g of Array.isArray(doc[key]) ? doc[key] : []) {
      const gen = record(g);
      for (const f of strings(gen.files)) refs.push([key, f.split("=").pop()!]);
      for (const f of [...strings(gen.envs), ...strings(gen.env)])
        refs.push([key, f]);
    }
  for (const [key, ref] of refs) {
    const target = repoPath(dir, ref);
    if (target === null) continue;
    // A directory resource is its own kustomization.
    const nested = ["kustomization.yaml", "kustomization.yml"]
      .map((k) => posix.join(target || ".", k))
      .find((k) => sink.pathSet.has(k));
    link(sink, path, nested ? [nested] : filesAt(sink, target), {
      lane: "config",
      reason: `kustomize ${key}`,
      confidence: "high",
      evidence: [`${basenameOf(path)}#${key}`, ref],
      category: "config",
    });
  }
}

/** A Helm template's `.Values.x` reads → the chart's values file. */
export function parseHelmTemplate(
  path: string,
  source: string,
  chartRoot: string,
  sink: Sink,
): void {
  const values = ["values.yaml", "values.yml"]
    .map((v) => posix.join(chartRoot || ".", v))
    .find((v) => sink.pathSet.has(v));
  if (!values) return;
  const keys = [
    ...new Set([...source.matchAll(/\.Values\.([\w.]+)/g)].map((m) => m[1]!)),
  ];
  if (keys.length === 0) return;
  link(sink, path, [values], {
    lane: "config",
    reason: "Helm .Values reference",
    confidence: "high",
    evidence: keys.slice(0, 5).map((k) => `.Values.${k}`),
    category: "config",
  });
}

/** Local actions (`uses: ./path`), reusable workflows and GitLab `local:` includes. */
export function parseCiLocalRefs(
  path: string,
  source: string,
  sink: Sink,
): void {
  const base = basenameOf(path);
  for (const m of source.matchAll(/\buses\s*:\s*["']?(\.\/[^\s"'#@]+)/g)) {
    const target = repoPath("", m[1]!);
    if (target === null) continue;
    const files = /\.ya?ml$/i.test(target)
      ? [target]
      : ["action.yml", "action.yaml"].map((a) => posix.join(target, a));
    link(
      sink,
      path,
      files.filter((f) => sink.pathSet.has(f)),
      {
        lane: "ci",
        reason: "CI uses local action",
        confidence: "high",
        evidence: [`${base}#uses`, m[1]!],
        category: "config",
      },
    );
  }
  for (const m of source.matchAll(/\blocal\s*:\s*["']?([^\s"'#]+)/g)) {
    const target = repoPath("", m[1]!);
    if (target === null || !sink.pathSet.has(target)) continue;
    link(sink, path, [target], {
      lane: "ci",
      reason: "CI include local",
      confidence: "high",
      evidence: [`${base}#include`, m[1]!],
      category: "config",
    });
  }
}

/**
 * Terraform, one module directory at a time: `var.` / `module.` / `local.` /
 * resource references to the file that declares them, and local
 * `module { source = "./x" }` calls to the called module's files.
 * shortcut: regex over HCL text; dynamic blocks, `for_each` keys and
 * registry modules are not followed. Upgrade to an HCL parser if needed.
 */
export function parseTerraform(
  root: string,
  tfPaths: readonly string[],
  sink: Sink,
): void {
  const byDir = new Map<string, string[]>();
  for (const p of tfPaths) {
    const dir = dirnamePosix(p);
    byDir.set(dir, [...(byDir.get(dir) ?? []), p]);
  }
  for (const [dir, files] of byDir) {
    const texts = new Map<string, string>();
    for (const f of files) texts.set(f, readText(root, f) ?? "");
    const declaredIn = new Map<string, string>();
    for (const [f, text] of texts) {
      for (const m of text.matchAll(/^variable\s+"([\w-]+)"/gm))
        declaredIn.set(`var.${m[1]}`, f);
      for (const m of text.matchAll(/^module\s+"([\w-]+)"/gm))
        declaredIn.set(`module.${m[1]}`, f);
      for (const m of text.matchAll(/^resource\s+"([\w-]+)"\s+"([\w-]+)"/gm))
        declaredIn.set(`${m[1]}.${m[2]}`, f);
      for (const m of text.matchAll(/^data\s+"([\w-]+)"\s+"([\w-]+)"/gm))
        declaredIn.set(`data.${m[1]}.${m[2]}`, f);
      for (const block of text.matchAll(/^locals\s*\{([\s\S]*?)^\}/gm))
        for (const m of block[1]!.matchAll(/^\s{1,4}([\w-]+)\s*=/gm))
          declaredIn.set(`local.${m[1]}`, f);
    }
    for (const [f, text] of texts) {
      const refs = new Set<string>();
      for (const m of text.matchAll(
        /\b(?:(?:var|module|local)\.[\w-]+|data\.[\w-]+\.[\w-]+|[a-z][a-z0-9]*_[\w-]+\.[\w-]+)/g,
      ))
        refs.add(m[0]);
      for (const ref of refs) {
        const to = declaredIn.get(ref);
        if (!to || to === f) continue;
        link(sink, f, [to], {
          lane: "import",
          reason: `Terraform ${ref}`,
          confidence: "medium",
          evidence: [`${basenameOf(f)} uses ${ref}`],
        });
      }
      for (const m of text.matchAll(
        /^module\s+"([\w-]+)"\s*\{[\s\S]*?^\s*source\s*=\s*"([^"]+)"/gm,
      )) {
        const source = m[2]!;
        if (!source.startsWith("./") && !source.startsWith("../")) continue;
        const modDir = repoPath(dir, source);
        if (modDir === null) continue;
        const called = sink.allPaths.filter(
          (p) => dirnamePosix(p) === modDir && /\.tf$/i.test(p),
        );
        link(sink, f, called, {
          lane: "import",
          reason: "Terraform module source",
          confidence: "high",
          evidence: [`module "${m[1]}" source = "${source}"`],
        });
      }
    }
  }
}

const STYLE_IMPORT = /@(import|use|forward)\s+(?:url\(\s*)?["']([^"']+)["']/g;
const STYLE_EXTS = [".scss", ".sass", ".css", ".less", ".pcss"];

/** Sass/Less/CSS resolution: as written, with extension, `_partial`, `_index`. */
function resolveStyle(
  base: string,
  pathSet: ReadonlySet<string>,
): string | null {
  const dir = dirnamePosix(base);
  const name = basenameOf(base);
  const stems = [base, posix.join(dir || ".", `_${name}`)];
  for (const stem of stems) {
    if (pathSet.has(stem)) return stem;
    for (const ext of STYLE_EXTS)
      if (pathSet.has(`${stem}${ext}`)) return `${stem}${ext}`;
  }
  for (const index of ["_index", "index"])
    for (const ext of STYLE_EXTS) {
      const p = posix.join(base, `${index}${ext}`);
      if (pathSet.has(p)) return p;
    }
  return null;
}

/**
 * Stylesheet `@import` / `@use` / `@forward` of another file in the
 * repository. `~pkg/x` resolves when `pkg` is a workspace package; URLs,
 * `sass:` built-ins and installed packages are skipped.
 */
export function parseStyleImports(
  path: string,
  source: string,
  pathSet: ReadonlySet<string>,
  packageRoots: ReadonlyMap<string, string>,
  edges: SoftImpactEdge[],
  seen: Set<string>,
): void {
  for (const match of source.matchAll(STYLE_IMPORT)) {
    const spec = match[2]!;
    if (/^(?:[a-z]+:|\/\/)/i.test(spec)) continue;
    let base: string | null;
    if (spec.startsWith("~")) {
      const bare = spec.slice(1);
      const name = bare.startsWith("@")
        ? bare.split("/").slice(0, 2).join("/")
        : bare.split("/")[0]!;
      const pkgRoot = packageRoots.get(name);
      base =
        pkgRoot === undefined
          ? null
          : repoPath(pkgRoot, `./${bare.slice(name.length + 1)}`);
    } else {
      base = repoPath(dirnamePosix(path), spec);
    }
    const target = base === null ? null : resolveStyle(base, pathSet);
    if (!target || target === path) continue;
    pushEdge(
      edges,
      {
        from: path,
        to: target,
        lane: "import",
        reason: `CSS @${match[1]}`,
        confidence: "high",
        evidence: [`${path}: @${match[1]} "${spec}"`],
      },
      seen,
    );
  }
}

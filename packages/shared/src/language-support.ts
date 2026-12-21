/**
 * Language support (plan §4.6, M-106, M-109): TypeScript and JavaScript are
 * parsed by oxc; Python, Go, Java, Kotlin, C#, Rust, Ruby and PHP by
 * tree-sitter; every other source language is read by the text fallback
 * plugin and its answers say `confidence: "text"` instead of being refused.
 */
const TS_JS_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;

/** Every source extension a parser (not the text fallback) reads. */
export const SUPPORTED_SOURCE_EXT =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|pyi|go|java|kt|kts|cs|rs|rb|rake|php)$/i;

const OTHER_LANGUAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.(?:py|pyi)$/i, "Python"],
  [/\.go$/i, "Go"],
  [/\.rs$/i, "Rust"],
  [/\.java$/i, "Java"],
  [/\.(?:kt|kts)$/i, "Kotlin"],
  [/\.(?:rb|rake)$/i, "Ruby"],
  [/\.php$/i, "PHP"],
  [/\.cs$/i, "C#"],
  [/\.(?:c|h)$/i, "C"],
  [/\.(?:cc|cpp|cxx|hpp|hh)$/i, "C++"],
  [/\.swift$/i, "Swift"],
  [/\.scala$/i, "Scala"],
  [/\.(?:ex|exs)$/i, "Elixir"],
  [/\.dart$/i, "Dart"],
  [/\.lua$/i, "Lua"],
];

/**
 * The language of a source path: "TypeScript/JavaScript", another named
 * source language, or null for non-source (docs, config, assets).
 */
export function sourceLanguageOf(path: string): string | null {
  if (/\.d\.[cm]?ts$/i.test(path)) return "TypeScript/JavaScript";
  if (TS_JS_EXT.test(path)) return "TypeScript/JavaScript";
  for (const [re, name] of OTHER_LANGUAGES) if (re.test(path)) return name;
  return null;
}

/**
 * Docs and media (M-101): a change made only of these cannot break a build or
 * a test, so the receipt runs no code checks for it. Config files (JSON,
 * YAML, TOML, lockfiles) are not in this list: they can break both.
 */
const DOC_OR_ASSET =
  /\.(?:md|mdx|markdown|txt|rst|adoc|png|jpe?g|gif|svg|webp|avif|ico|bmp|pdf|mp4|mov|webm|mp3|wav)$/i;

export function isDocOrAssetPath(path: string): boolean {
  return DOC_OR_ASSET.test(path);
}

export function isSupportedSourcePath(path: string): boolean {
  return SUPPORTED_SOURCE_EXT.test(path);
}

/** Plugin id of the analyzer's text fallback (M-109). */
export const TEXT_PLUGIN_ID = "text";

/** How a file was read: by a parser, or by the line-based text fallback. */
export type ParseConfidence = "parsed" | "text";

export function parseConfidenceOf(
  pluginId: string | null | undefined,
): ParseConfidence {
  return pluginId === TEXT_PLUGIN_ID ? "text" : "parsed";
}

/**
 * Stamp an answer with `confidence` and, when any of `paths` was read by the
 * text fallback, one `coverageLimitations` line naming those files (max 10).
 */
export function withParseConfidence<
  T extends { readonly coverageLimitations?: readonly string[] | undefined },
>(
  answer: T,
  files: readonly { path: string; pluginId: string | null }[],
  paths: Iterable<string>,
): T & { confidence: ParseConfidence } {
  const text = new Set(
    files.filter((f) => f.pluginId === TEXT_PLUGIN_ID).map((f) => f.path),
  );
  const hits = [...new Set(paths)].filter((p) => text.has(p)).sort();
  if (hits.length === 0) return { ...answer, confidence: "parsed" };
  const more = hits.length > 10 ? ` and ${hits.length - 10} more` : "";
  return {
    ...answer,
    confidence: "text",
    coverageLimitations: [
      ...(answer.coverageLimitations ?? []),
      `Text-only (no parser; definitions and imports read line by line): ${hits.slice(0, 10).join(", ")}${more}`,
    ],
  };
}

const PLUGIN_LANGUAGE: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.vue$/i, "Vue"],
  [/\.svelte$/i, "Svelte"],
  [/\.astro$/i, "Astro"],
  [/\.(?:tf|hcl)$/i, "Terraform"],
  [/(?:^|\/)(?:Dockerfile|Containerfile)[^/]*$|\.dockerfile$/i, "Dockerfile"],
  [/\.(?:sh|bash|zsh|ksh)$/i, "Shell"],
  [/\.ya?ml$/i, "YAML (CI, Compose, Kubernetes)"],
];

/** Display language of an analysed file, for the setup report (M-109). */
export function languageLabelOf(path: string): string {
  const source = sourceLanguageOf(path);
  if (source) return source;
  for (const [re, name] of PLUGIN_LANGUAGE) if (re.test(path)) return name;
  return /\.([^./]+)$/.exec(path)?.[1] ?? "other";
}

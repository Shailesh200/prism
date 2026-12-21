import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { IndexSnapshot } from "@repo-prism/shared";
import { describe, expect, it } from "vitest";
import { resolveLanguageImports } from "./languages.js";

type File = IndexSnapshot["files"][number];

function file(
  path: string,
  pluginId: string,
  imports: string[] = [],
  extra: Partial<File> = {},
): File {
  return {
    path,
    pluginId,
    contentHash: "h",
    status: "analyzed",
    symbols: [],
    imports: imports.map((source) => ({ source, specifiers: [] })),
    exports: [],
    references: [],
    diagnostics: [],
    ...extra,
  };
}

function repo(manifests: Record<string, string>, files: File[]): IndexSnapshot {
  const root = mkdtempSync(join(tmpdir(), "prism-lang-"));
  for (const [path, text] of Object.entries(manifests)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const skipped = Object.keys(manifests).map(
    (path): File => ({
      ...file(path, ""),
      pluginId: null,
      status: "skipped_unsupported",
    }),
  );
  return {
    repoId: "repo:test",
    rootPath: root,
    indexedAt: "2026-01-01T00:00:00.000Z",
    files: [...files, ...skipped],
    stats: { filesTotal: 0, filesIndexed: 0, filesSkipped: 0, durationMs: 0 },
    warnings: [],
  };
}

const edges = (s: IndexSnapshot) =>
  resolveLanguageImports(s).edges.map((e) => `${e.fromPath} -> ${e.toPath}`);

describe("resolveLanguageImports (M-106)", () => {
  it("Rust: a crate root declared by [[bin]] path, brace lists and crate:: paths", () => {
    const s = repo(
      {
        "Cargo.toml":
          '[package]\nname = "rg"\n[[bin]]\nname = "rg"\npath = "crates/core/main.rs"\n',
      },
      [
        file("crates/core/main.rs", "rust", [
          "self::flags",
          "crate::{flags::defs::FLAGS, search}",
        ]),
        file("crates/core/flags/mod.rs", "rust"),
        file("crates/core/flags/defs.rs", "rust"),
        file("crates/core/search.rs", "rust", ["std::io"]),
      ],
    );
    expect(edges(s).sort()).toEqual([
      "crates/core/main.rs -> crates/core/flags/defs.rs",
      "crates/core/main.rs -> crates/core/flags/mod.rs",
      "crates/core/main.rs -> crates/core/search.rs",
    ]);
    expect(resolveLanguageImports(s).unresolved).toEqual([
      {
        from: "crates/core/search.rs",
        source: "std::io",
        reason: "bare_specifier",
        external: true,
      },
    ]);
  });

  it("Java: an import from another vendor's namespace is external, the repo's own is not", () => {
    const pkg = (name: string) => ({ name, kind: "package", start: 0, end: 1 });
    const cls = (name: string) => ({
      name,
      kind: "class",
      start: 2,
      end: 9,
      exported: true,
    });
    const s = repo({}, [
      file(
        "A.java",
        "java",
        ["com.acme.app.Missing", "com.google.errorprone.CanIgnore"],
        {
          symbols: [pkg("com.acme.app"), cls("A")],
        },
      ),
    ]);
    expect(
      resolveLanguageImports(s).unresolved.map((u) => [
        u.source,
        u.external === true,
      ]),
    ).toEqual([
      ["com.acme.app.Missing", false],
      ["com.google.errorprone.CanIgnore", true],
    ]);
  });
});

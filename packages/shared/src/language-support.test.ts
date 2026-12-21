import { describe, expect, it } from "vitest";
import {
  languageGate,
  repoLanguageSupport,
  sourceLanguageOf,
} from "./language-support.js";

describe("language support (plan §4.6, LANG)", () => {
  it("LANG-1 a Swift repo is unsupported with the language message", () => {
    const e = languageGate([
      "App.swift",
      "Core.swift",
      "IO.swift",
      "Net.swift",
      "A.swift",
      "Package.resolved",
      "scripts/x.js",
    ]);
    expect(e?.code).toBe("PRISM_UNSUPPORTED");
    expect(e?.message).toBe(
      "Prism analyses TypeScript, JavaScript, Python, Go, Java, Kotlin, C#, Rust, Ruby and PHP. Swift files are not analysed.",
    );
    expect(e?.details).toEqual({ reason: "language", language: "Swift" });
  });

  it("LANG-2 mixed repo: TS and Python targets analysed, .swift refused", () => {
    const paths = ["a.ts", "b.ts", "tool.py", "x.swift"];
    expect(languageGate(paths, "a.ts")).toBeNull();
    expect(languageGate(paths, "tool.py")).toBeNull();
    expect(languageGate(paths, "x.swift")?.message).toContain("Swift");
  });

  it("LANG-3 the 20% threshold", () => {
    expect(
      repoLanguageSupport(["a.dart", "b.dart", "c.dart", "d.dart", "e.ts"])
        .supported,
    ).toBe(true);
    expect(
      repoLanguageSupport(["a.lua", "b.lua", "c.lua", "d.lua", "e.lua", "f.go"])
        .supported,
    ).toBe(false);
  });

  it("LANG-5 the tree-sitter languages count as parsed (M-106)", () => {
    for (const p of ["a.py", "a.go", "A.java", "A.kt", "A.cs", "a.rs", "a.rb", "a.php"]) {
      expect(repoLanguageSupport([p]).supported).toBe(true);
      expect(languageGate([p], p)).toBeNull();
    }
  });

  it("LANG-4 non-source files never count either way", () => {
    expect(sourceLanguageOf("README.md")).toBeNull();
    expect(repoLanguageSupport(["README.md", "x.json"]).supported).toBe(true);
    expect(languageGate(["a.ts"], "docs/x.md")).toBeNull();
  });
});

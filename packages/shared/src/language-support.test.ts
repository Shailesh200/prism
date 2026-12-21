import { describe, expect, it } from "vitest";
import {
  parseConfidenceOf,
  sourceLanguageOf,
  withParseConfidence,
} from "./language-support.js";

describe("language support (plan §4.6, M-109)", () => {
  it("LANG-1 names source languages; non-source is null", () => {
    expect(sourceLanguageOf("a.ts")).toBe("TypeScript/JavaScript");
    expect(sourceLanguageOf("cli.py")).toBe("Python");
    expect(sourceLanguageOf("README.md")).toBeNull();
  });

  it("LANG-2 the text plugin's files are text confidence; parsers are parsed", () => {
    expect(parseConfidenceOf("text")).toBe("text");
    expect(parseConfidenceOf("typescript")).toBe("parsed");
    expect(parseConfidenceOf(null)).toBe("parsed");
  });

  it("LANG-3 confidence and the coverage line name only text-read files, max 10", () => {
    const files = [
      { path: "a.ts", pluginId: "typescript" },
      ...Array.from({ length: 12 }, (_, i) => ({
        path: `m${String(i).padStart(2, "0")}.py`,
        pluginId: "text",
      })),
    ];
    expect(withParseConfidence({}, files, ["a.ts"])).toEqual({
      confidence: "parsed",
    });
    const text = withParseConfidence(
      { coverageLimitations: ["DI containers"] },
      files,
      files.map((f) => f.path),
    );
    expect(text.confidence).toBe("text");
    expect(text.coverageLimitations[0]).toBe("DI containers");
    expect(text.coverageLimitations[1]).toMatch(
      /^Text-only .*: m00\.py, .*m09\.py and 2 more$/,
    );
  });
});

import { describe, expect, it } from "vitest";
import { deleteJsoncText, readJsoncKey, setJsoncText } from "./jsonc.js";

const ZED = `// Zed settings
{
  "theme": "One Dark", // the user's theme
  /* fonts */
  "buffer_font_size": 15,
}
`;

describe("JSONC key setter", () => {
  it("adds a nested key and keeps comments and trailing commas", () => {
    const next = setJsoncText(ZED, ["context_servers", "prism"], {
      command: "node",
      args: ["bin.js"],
    });
    expect(next).toContain("// Zed settings");
    expect(next).toContain("// the user's theme");
    expect(next).toContain("/* fonts */");
    expect(next).toContain('"buffer_font_size": 15,\n}');
    expect(readJsoncKey(next, ["context_servers", "prism"])).toEqual({
      command: "node",
      args: ["bin.js"],
    });
    expect(readJsoncKey(next, ["theme"])).toBe("One Dark");
  });

  it("is a no-op when the value is already there, and replaces a changed one", () => {
    const once = setJsoncText(ZED, ["context_servers", "prism"], { a: 1 });
    expect(setJsoncText(once, ["context_servers", "prism"], { a: 1 })).toBe(
      once,
    );
    const changed = setJsoncText(once, ["context_servers", "prism"], { a: 2 });
    expect(readJsoncKey(changed, ["context_servers", "prism"])).toEqual({
      a: 2,
    });
    expect(changed).toContain("// the user's theme");
  });

  it("adds into an existing object beside a foreign entry, and removes only ours", () => {
    const text = `{\n  "context_servers": {\n    // mine\n    "other": { "command": "x" }\n  }\n}\n`;
    const next = setJsoncText(text, ["context_servers", "prism"], { a: 1 });
    expect(readJsoncKey(next, ["context_servers", "other"])).toEqual({
      command: "x",
    });
    const back = deleteJsoncText(next, ["context_servers", "prism"])!;
    expect(back).toBe(text);
  });

  it("removal drops the parents it left empty and restores the file", () => {
    const next = setJsoncText(ZED, ["context_servers", "prism"], { a: 1 });
    expect(deleteJsoncText(next, ["context_servers", "prism"])).toBe(ZED);
    expect(deleteJsoncText(ZED, ["context_servers", "prism"])).toBeUndefined();
  });

  it("removes a last member by its leading comma", () => {
    const text = `{"a": 1, "prism": {"b": 2}}`;
    expect(deleteJsoncText(text, ["prism"])).toBe(`{"a": 1}`);
  });

  it("creates the object from an empty file and refuses a non-object", () => {
    const next = setJsoncText("", ["mcp", "prism"], { enabled: true });
    expect(JSON.parse(next)).toEqual({ mcp: { prism: { enabled: true } } });
    expect(() => setJsoncText("[1]", ["mcp"], 1)).toThrow(/not a JSON object/);
    expect(() => setJsoncText("{ bad", ["mcp"], 1)).toThrow(/invalid JSONC/);
  });
});

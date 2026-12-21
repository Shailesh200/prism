import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addGuideline,
  guidelinesPath,
  isSystemPrompt,
  parseModeCommand,
  readSessionFile,
  sessionMode,
  setSessionMode,
  writeSessionFile,
} from "./session-file.js";

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "prism-session-file-"));
  return {
    root: mkdtempSync(join(tmpdir(), "prism-repo-")),
    env: { PRISM_HOME: home },
  };
}

describe("parseModeCommand (ADR-0069)", () => {
  it("reads the typed and the expanded slash command", () => {
    expect(parseModeCommand("/prism-qa cover the parser")).toEqual({
      mode: "qa",
      guideline: "cover the parser",
    });
    expect(parseModeCommand("/prism-mode off")).toEqual({
      mode: "off",
      guideline: "",
    });
    expect(parseModeCommand("/prism-mode architect keep the API")).toEqual({
      mode: "architect",
      guideline: "keep the API",
    });
    expect(parseModeCommand("/prism-mode")?.mode).toBeUndefined();
    expect(
      parseModeCommand(
        "<command-message>prism-dev</command-message>\n<command-name>/prism-dev</command-name>\n<command-args>no new deps</command-args>",
      ),
    ).toEqual({ mode: "dev", guideline: "no new deps" });
    expect(parseModeCommand("/prism-review the diff")).toBeUndefined();
    expect(parseModeCommand("please /prism-qa")).toBeUndefined();
  });

  it("knows a host notification from a user prompt", () => {
    expect(isSystemPrompt("")).toBe(true);
    expect(isSystemPrompt("<task-notification>done</task-notification>")).toBe(
      true,
    );
    expect(isSystemPrompt("[SYSTEM NOTIFICATION] build finished")).toBe(true);
    expect(isSystemPrompt("fix the parser")).toBe(false);
  });
});

describe("session mode", () => {
  it("is per session, falls back to default, and off clears it", () => {
    const { root, env } = fixture();
    expect(sessionMode(root, "s1", env)).toBeUndefined();
    // No session yet: `prism mode` writes `default`, which a new session takes.
    expect(
      setSessionMode(root, "qa", "tests first", undefined, env).sessionId,
    ).toBe("default");
    expect(sessionMode(root, "s1", env)).toEqual({
      mode: "qa",
      guideline: "tests first",
    });
    setSessionMode(root, "off", undefined, "s1", env);
    expect(sessionMode(root, "s1", env)).toBeUndefined();
    // Without an id, the CLI sets the session active last here.
    writeSessionFile(root, "s2", { autoLens: "dev" }, env);
    expect(
      setSessionMode(root, "architect", "", undefined, env).sessionId,
    ).toBe("s2");
    expect(readSessionFile(root, "s2", env)).toEqual({
      autoLens: "dev",
      mode: "architect",
    });
    expect(
      readFileSync(join(env.PRISM_HOME, "events.jsonl"), "utf8"),
    ).toContain('"event":"mode.set"');
  });
});

describe("guidelines.json", () => {
  it("stores [{text?, path?, modes?}] once each", () => {
    const { root, env } = fixture();
    expect(addGuideline(root, { text: "money is cents" }, env).added).toBe(
      true,
    );
    expect(addGuideline(root, { text: "money is cents" }, env).added).toBe(
      false,
    );
    addGuideline(root, { path: "docs/STYLE.md", modes: ["dev"] }, env);
    expect(JSON.parse(readFileSync(guidelinesPath(root, env), "utf8"))).toEqual(
      [{ text: "money is cents" }, { path: "docs/STYLE.md", modes: ["dev"] }],
    );
    expect(() => addGuideline(root, { text: " " }, env)).toThrow();
  });
});

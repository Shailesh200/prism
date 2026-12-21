import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSessionFile } from "./session-file.js";
import {
  featureSuggestions,
  pickTip,
  recentTools,
  stopTip,
  TIPS,
  usedFeatures,
} from "./tips.js";

const none = {
  tools: new Set<string>(),
  files: [] as string[],
  used: new Set<string>(),
  seen: new Set<string>(),
  shown: new Map<string, number>(),
};

describe("pickTip", () => {
  it("puts a tip triggered by what just happened first", () => {
    expect(pickTip({ ...none, files: ["src/a.test.ts"] })?.id).toBe(
      "test-edited",
    );
    expect(pickTip({ ...none, tools: new Set(["blast_radius"]) })?.id).toBe(
      "impact-pair",
    );
  });

  it("then a feature never used, never one the user already uses", () => {
    const used = new Set(["modes"]);
    const tip = pickTip({ ...none, used });
    expect(tip?.id).toBe("try-review");
  });

  it("never repeats in a session and rotates to the least-shown", () => {
    const all = new Set(TIPS.map((t) => t.id));
    expect(pickTip({ ...none, seen: all })).toBeUndefined();
    const shown = new Map([["try-modes", 3]]);
    expect(pickTip({ ...none, shown })?.id).toBe("try-review");
  });
});

describe("usage from the event log", () => {
  it("reads used features and the tools called just now", () => {
    const now = Date.parse("2026-12-20T10:00:00Z");
    const text = [
      JSON.stringify({
        ts: "2026-12-20T09:59:00.000Z",
        event: "tool.blast_radius",
        outcome: "ok",
        workspace: "/r",
      }),
      JSON.stringify({
        ts: "2026-12-20T08:00:00.000Z",
        event: "tool.habits",
        outcome: "ok",
        workspace: "/r",
      }),
    ].join("\n");
    expect([...usedFeatures(text)].sort()).toEqual(["habits", "impact"]);
    expect([...recentTools(text, "/r", now)]).toEqual(["blast_radius"]);
    const home = mkdtempSync(join(tmpdir(), "prism-tips-"));
    writeFileSync(join(home, "events.jsonl"), text);
    expect(featureSuggestions({ PRISM_HOME: home })).toHaveLength(3);
    expect(featureSuggestions({ PRISM_HOME: home }).join(" ")).not.toContain(
      "/prism-habit",
    );
  });
});

describe("stopTip", () => {
  it("shows one tip every third stop, never the same twice in a session", () => {
    const env = { PRISM_HOME: mkdtempSync(join(tmpdir(), "prism-tips-")) };
    const root = mkdtempSync(join(tmpdir(), "prism-tips-repo-"));
    const lines = Array.from({ length: 6 }, () =>
      stopTip({ root, sessionId: "s", env }),
    );
    expect(lines.map((l) => l !== null)).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
    ]);
    expect(lines[2]).not.toBe(lines[5]);
    expect(readSessionFile(root, "s", env)).toMatchObject({ stops: 6 });
    expect(readSessionFile(root, "s", env).tipsSeen).toHaveLength(2);
  });

  it("is off with PRISM_TIPS=0 or tips: false", () => {
    const home = mkdtempSync(join(tmpdir(), "prism-tips-"));
    const root = mkdtempSync(join(tmpdir(), "prism-tips-repo-"));
    for (let i = 0; i < 3; i++)
      expect(
        stopTip({
          root,
          sessionId: "s",
          env: { PRISM_HOME: home, PRISM_TIPS: "0" },
        }),
      ).toBeNull();
    writeFileSync(join(home, "config.json"), JSON.stringify({ tips: false }));
    for (let i = 0; i < 3; i++)
      expect(
        stopTip({ root, sessionId: "t", env: { PRISM_HOME: home } }),
      ).toBeNull();
  });
});

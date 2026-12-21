import { describe, expect, it } from "vitest";
import {
  executableCommands,
  executableHash,
  parseSetupText,
  setupProblems,
  setupStringProblem,
  type SetupFile,
} from "./setup.js";

const base: SetupFile = { version: 1 };

describe("prism.setup.json schema (ADR-0070)", () => {
  it("accepts a full file", () => {
    const parsed = parseSetupText(
      JSON.stringify({
        $schema: "https://www.prismhq.in/schema/setup-1.json",
        version: 1,
        modes: { default: "dev" },
        agents: [
          {
            name: "reviewer",
            description: "Reviews",
            tools: ["Read", "mcp__prism__*"],
            mode: "qa",
            prompt: "Review the diff. Routes like /v1/receipt are fine.",
          },
        ],
        mcpServers: {
          linear: {
            command: "npx",
            args: ["-y", "linear-mcp"],
            env: { LINEAR_KEY: "${LINEAR_KEY}" },
          },
        },
        hooks: [{ event: "Stop", command: "npm run lint" }],
        settings: { strength: "lite", extraTools: ["receipt"], tips: true },
        hosts: ["claude", "cursor"],
        guidelines: [{ text: "anything M-103 defines" }],
      }),
    );
    expect(parsed.ok).toBe(true);
  });

  it("refuses data that never belongs in it: unknown keys, other versions", () => {
    for (const extra of [
      { index: {} },
      { memories: [] },
      { receipts: [] },
      { stats: {} },
    ]) {
      const parsed = parseSetupText(JSON.stringify({ version: 1, ...extra }));
      expect(parsed.ok).toBe(false);
    }
    expect(parseSetupText(JSON.stringify({ version: 2 })).ok).toBe(false);
    // Lens facts, history and finding mutes (overrules) are not lens fields here.
    const lens = {
      id: "sec",
      name: "Security",
      role: "r",
      focus: "f",
      checklist: ["c"],
      evidence: ["blast"],
    };
    expect(
      parseSetupText(JSON.stringify({ version: 1, lenses: [lens] })).ok,
    ).toBe(true);
    expect(
      parseSetupText(
        JSON.stringify({ version: 1, lenses: [{ ...lens, overrules: [] }] }),
      ).ok,
    ).toBe(false);
    expect(
      parseSetupText(
        JSON.stringify({ version: 1, lenses: [{ ...lens, facts: [] }] }),
      ).ok,
    ).toBe(false);
  });

  it("refuses literal env values; only ${NAME} placeholders", () => {
    const parsed = parseSetupText(
      JSON.stringify({
        version: 1,
        mcpServers: { x: { command: "x", env: { KEY: "abc" } } },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.problems[0]?.field).toBe("mcpServers.x.env.KEY");
  });

  it("names the field that holds a secret or an absolute path", () => {
    const parsed = parseSetupText(
      JSON.stringify({
        version: 1,
        hooks: [
          { event: "Stop", command: "node /Users/me/hooks/x.js" },
          {
            event: "Stop",
            command: "curl -H 'Authorization: Bearer abcdefghijklmnop1234'",
          },
        ],
      }),
    );
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.problems.map((p) => p.field)).toEqual([
      "hooks[0].command",
      "hooks[1].command",
    ]);
    expect(parsed.problems[0]?.reason).toContain("absolute path");
    expect(parsed.problems[1]?.reason).toContain("secret");
  });

  it("passes routes and relative paths, refuses machine paths", () => {
    expect(
      setupStringProblem("call /prism-dev, then /v1/receipt"),
    ).toBeUndefined();
    expect(setupStringProblem("node scripts/check.mjs")).toBeUndefined();
    expect(setupStringProblem("https://example.com/a/b")).toBeUndefined();
    expect(setupStringProblem("~/bin/tool")).toContain("absolute path");
    expect(setupStringProblem("--dir=/home/me/x")).toContain("absolute path");
    expect(setupStringProblem("C:\\Users\\me")).toContain("absolute path");
    expect(setupProblems({ a: ["ok", "/tmp/x"] })).toEqual([
      { field: "a[1]", reason: expect.stringContaining("/tmp/x") },
    ]);
  });
});

describe("executable parts (trust)", () => {
  it("has no hash without MCP servers or hooks", () => {
    expect(executableHash(base)).toBeNull();
    expect(executableHash({ ...base, agents: [] })).toBeNull();
  });

  it("hashes only MCP servers and hooks, independent of key order", () => {
    const a: SetupFile = {
      version: 1,
      mcpServers: { x: { command: "npx", args: ["x"] } },
      hooks: [{ event: "Stop", command: "lint" }],
    };
    const b: SetupFile = {
      hooks: [{ command: "lint", event: "Stop" }],
      mcpServers: { x: { args: ["x"], command: "npx" } },
      version: 1,
      agents: [{ name: "r", description: "d", prompt: "p" }],
    };
    expect(executableHash(a)).toBe(executableHash(b));
    expect(
      executableHash({ ...a, hooks: [{ event: "Stop", command: "lint2" }] }),
    ).not.toBe(executableHash(a));
    expect(executableCommands(a)).toEqual([
      "MCP server x: npx x",
      "Hook Stop: lint",
    ]);
  });
});

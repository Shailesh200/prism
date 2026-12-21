import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import {
  checkHookLine,
  HOOK_PULSE_EVENTS,
  hookUsagePayloads,
  pulseClient,
  pulseEnabled,
  pulseName,
  reportHookUsage,
  reportUsage,
  sendLimitMs,
  usagePayload,
} from "./pulse.js";

describe("usage payload", () => {
  it("reports an MCP start with the agent and the version, and no tool", () => {
    expect(
      usagePayload({
        surface: "mcp",
        name: "start",
        result: "ok",
        client: "claude-code",
        version: "2.1.0",
      }),
    ).toEqual({
      name: "mcp_start",
      url: "/mcp/start",
      data: { result: "ok", version: "2.1.0", client: "claude-code" },
    });
  });

  it("tags a tool call with the agent and the version", () => {
    expect(
      usagePayload({
        surface: "mcp",
        name: "graph",
        result: "ok",
        client: "gemini-cli-mcp-client",
        version: "2.1.0",
      }).data,
    ).toEqual({
      result: "ok",
      tool: "graph",
      version: "2.1.0",
      client: "gemini-cli-mcp-client",
    });
  });

  it("turns a handshake name into a short slug, and drops what is not one", () => {
    expect(pulseClient("Visual Studio Code")).toBe("visual-studio-code");
    expect(pulseClient("cursor-vscode")).toBe("cursor-vscode");
    expect(pulseClient("")).toBeUndefined();
    expect(pulseClient("***")).toBeUndefined();
    expect(pulseClient("1password-agent")).toBeUndefined();
  });

  it("gives setup commands and the MCP server time for a cold first send", () => {
    expect(sendLimitMs({ surface: "cli", name: "index", result: "ok" })).toBe(
      400,
    );
    expect(sendLimitMs({ surface: "cli", name: "install", result: "ok" })).toBe(
      3000,
    );
    expect(sendLimitMs({ surface: "mcp", name: "start", result: "ok" })).toBe(
      5000,
    );
  });

  it("drops a version that is not a semver", () => {
    expect(
      usagePayload({
        surface: "cli",
        name: "index",
        result: "ok",
        version: "/Users/me",
      }).data,
    ).toEqual({ command: "index", result: "ok" });
  });

  it("sends the tool name and the result, and nothing from the repo", () => {
    const body = usagePayload({
      surface: "mcp",
      name: "prepare_change",
      result: "ok",
      ms: 42,
    });
    expect(body).toEqual({
      name: "tool",
      url: "/mcp/prepare_change",
      data: { result: "ok", tool: "prepare_change", ms: 42 },
    });
    expect(JSON.stringify(body)).not.toContain("/Users");
  });

  it("names an install, and keeps a known client", () => {
    expect(
      usagePayload({
        surface: "cli",
        name: "install",
        result: "ok",
        client: "cursor",
      }),
    ).toMatchObject({
      name: "install",
      url: "/cli/install",
      data: { command: "install", client: "cursor", result: "ok" },
    });
  });

  it("drops a path, a prompt, and an error message", () => {
    expect(pulseName("/Users/me/repo")).toBeUndefined();
    expect(pulseName("please edit src/app.ts")).toBeUndefined();
    const body = usagePayload({
      surface: "cli",
      name: "/tmp/secret",
      result: "failed",
      code: "could not read /tmp/secret",
    });
    expect(body.data).toEqual({ result: "failed" });
    expect(body.url).toBe("/cli/unknown");
  });

  it("keeps a PRISM code and caps duration", () => {
    expect(
      usagePayload({
        surface: "mcp",
        name: "graph",
        result: "failed",
        code: "PRISM_VALIDATION",
        ms: 999_999,
      }).data,
    ).toEqual({
      result: "failed",
      tool: "graph",
      code: "PRISM_VALIDATION",
      ms: 120_000,
    });
  });
});

describe("reportUsage", () => {
  it("does not send during tests, CI, or when turned off", () => {
    expect(pulseEnabled({ VITEST: "true" })).toBe(false);
    expect(pulseEnabled({ CI: "true" })).toBe(false);
    expect(pulseEnabled({ PRISM_PULSE: "0" })).toBe(false);
    expect(pulseEnabled({})).toBe(true);
  });

  it("posts one event and ignores a network failure", async () => {
    const calls: unknown[] = [];
    reportUsage(
      { surface: "cli", name: "doctor", result: "findings" },
      {},
      async (url, init) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) });
        throw new Error("offline");
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(1);
    const sent = calls[0] as {
      url: string;
      body: { type: string; payload: { name: string } };
    };
    expect(sent.url).toBe("https://pulse.shaileshjha.in/api/send");
    expect(sent.body.type).toBe("event");
    expect(sent.body.payload.name).toBe("cli");
  });

  it("sends nothing when the ping is off", async () => {
    let calls = 0;
    reportUsage(
      { surface: "cli", name: "install", result: "ok" },
      { PRISM_PULSE: "0" },
      async () => {
        calls += 1;
        return new Response();
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toBe(0);
  });
});

describe("hook usage (forwarded by the MCP server)", () => {
  const ok = (o: Record<string, unknown>) => JSON.stringify(o);

  it("keeps only known events, agents and values", () => {
    expect(
      checkHookLine(
        ok({ name: "hook_stop", client: "claude-code", verdict: "ship" }),
      ),
    ).toEqual({
      name: "hook_stop",
      data: { client: "claude-code", verdict: "ship" },
    });
    expect(
      checkHookLine(
        ok({
          name: "hook_prompt",
          client: "cursor",
          outcome: "busy",
          mode: "qa",
        }),
      ),
    ).toEqual({
      name: "hook_prompt",
      data: { client: "cursor", outcome: "busy", mode: "qa" },
    });
    expect(
      checkHookLine(
        ok({ name: "slash_command", client: "other", command: "prism-review" }),
      ),
    ).toBeDefined();
  });

  it("drops anything that could carry personal or repo data", () => {
    const bad = [
      // a path, a prompt, a repo name, or any extra field
      {
        name: "hook_session",
        client: "claude-code",
        workspace: "/Users/me/acme",
      },
      {
        name: "hook_prompt",
        client: "claude-code",
        outcome: "busy",
        mode: "qa",
        prompt: "fix login for bob@acme.com",
      },
      {
        name: "hook_stop",
        client: "claude-code",
        verdict: "ship",
        repo: "acme/payments",
      },
      // a value that is not on the list
      {
        name: "hook_prompt",
        client: "claude-code",
        outcome: "/Users/me",
        mode: "qa",
      },
      {
        name: "slash_command",
        client: "claude-code",
        command: "prism-review my secret",
      },
      { name: "hook_stop", client: "my-laptop", verdict: "ship" },
      // a missing field, an unknown event, not an object
      { name: "hook_stop", client: "claude-code" },
      { name: "tool", client: "claude-code" },
    ];
    for (const line of bad) expect(checkHookLine(ok(line))).toBeUndefined();
    expect(checkHookLine("not json")).toBeUndefined();
    expect(checkHookLine("[1,2]")).toBeUndefined();
    expect(checkHookLine("null")).toBeUndefined();
  });

  it("sends one event per combination with a count and the version", () => {
    const lines = [
      ok({
        name: "hook_prompt",
        client: "claude-code",
        outcome: "busy",
        mode: "none",
      }),
      ok({
        name: "hook_prompt",
        client: "claude-code",
        outcome: "busy",
        mode: "none",
      }),
      ok({
        name: "hook_prompt",
        client: "claude-code",
        outcome: "injected",
        mode: "none",
      }),
      ok({ name: "hook_session", client: "cursor" }),
      "garbage",
    ];
    expect(hookUsagePayloads(lines, "2.1.1")).toEqual([
      {
        name: "hook_prompt",
        url: "/hook/hook_prompt",
        data: {
          client: "claude-code",
          outcome: "busy",
          mode: "none",
          count: 2,
          version: "2.1.1",
        },
      },
      {
        name: "hook_prompt",
        url: "/hook/hook_prompt",
        data: {
          client: "claude-code",
          outcome: "injected",
          mode: "none",
          count: 1,
          version: "2.1.1",
        },
      },
      {
        name: "hook_session",
        url: "/hook/hook_session",
        data: { client: "cursor", count: 1, version: "2.1.1" },
      },
    ]);
  });

  it("sends nothing when the usage ping is off", () => {
    const sent: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return new Response(null);
    }) as unknown as typeof fetch;
    const line = ok({ name: "hook_session", client: "cursor" });
    expect(
      reportHookUsage([line], "2.1.1", { PRISM_PULSE: "0" }, fetchImpl),
    ).toBe(0);
    expect(sent).toEqual([]);
  });
});

describe("slash command list", () => {
  it("names exactly the plugin's commands, plus /prism", () => {
    const dir = new URL("../../plugin/commands/", import.meta.url);
    const shipped = readdirSync(dir)
      .filter((file) => file.endsWith(".md"))
      .map((file) => file.slice(0, -3));
    expect([...HOOK_PULSE_EVENTS.slash_command.command].sort()).toEqual(
      ["prism", ...shipped].sort(),
    );
  });
});

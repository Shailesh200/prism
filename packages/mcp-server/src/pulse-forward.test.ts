import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { forwardHookUsage, hookQueuePath } from "./pulse-forward.js";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "prism-pulse-forward-"));
  // No VITEST/CI keys: this env is what a user's server sees.
  const env: NodeJS.ProcessEnv = { PRISM_HOME: home };
  const sent: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    return new Response(null);
  }) as unknown as typeof fetch;
  return { env, sent, fetchImpl, queue: hookQueuePath(env) };
}

describe("hook usage forwarding (2.1.1)", () => {
  it("sends counts from the queue, drops anything personal, and deletes the queue", async () => {
    const { env, sent, fetchImpl, queue } = setup();
    writeFileSync(
      queue,
      [
        '{"name":"hook_stop","client":"claude-code","verdict":"ship"}',
        '{"name":"hook_stop","client":"claude-code","verdict":"ship"}',
        '{"name":"hook_prompt","client":"claude-code","outcome":"busy","mode":"none","workspace":"/Users/me/acme"}',
        '{"name":"hook_prompt","client":"claude-code","outcome":"fix bob@acme.com login","mode":"none"}',
      ].join("\n"),
    );
    expect(forwardHookUsage("2.1.1", env, fetchImpl)).toBe(1);
    await new Promise((done) => setTimeout(done, 10));
    expect(sent).toHaveLength(1);
    const payload = JSON.parse(sent[0]!).payload;
    expect(payload).toMatchObject({
      name: "hook_stop",
      url: "/hook/hook_stop",
      data: {
        client: "claude-code",
        verdict: "ship",
        count: 2,
        version: "2.1.1",
      },
    });
    expect(sent.join("")).not.toMatch(/Users|acme|bob|login/);
    expect(existsSync(queue)).toBe(false);
    // Already taken: a second forward sends nothing.
    expect(forwardHookUsage("2.1.1", env, fetchImpl)).toBe(0);
  });

  it("with the ping off, deletes the queue and sends nothing", () => {
    const { env, sent, fetchImpl, queue } = setup();
    writeFileSync(queue, '{"name":"hook_session","client":"cursor"}\n');
    const off = { ...env, PRISM_PULSE: "0" };
    expect(forwardHookUsage("2.1.1", off, fetchImpl)).toBe(0);
    expect(sent).toEqual([]);
    expect(existsSync(queue)).toBe(false);
  });

  it("does nothing without a queue", () => {
    const { env, sent, fetchImpl } = setup();
    expect(forwardHookUsage("2.1.1", env, fetchImpl)).toBe(0);
    expect(sent).toEqual([]);
  });
});

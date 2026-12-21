import { readdirSync, readFileSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Prism, type PrismWorkspace } from "@repo-prism/core";
import { startDaemon } from "@repo-prism/daemon/server";
import {
  PRISM_RULESET,
  type PrismError,
  type Result,
} from "@repo-prism/shared";
import { workspacePrismDir } from "@repo-prism/shared/prism-home";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { daemonBuildId } from "./daemon-attach.js";
import { daemonRoutes, daemonTools, debouncePerKey } from "./daemon.js";
import {
  autoPrepare,
  UNSUPPORTED_LANGUAGE_NOTE,
} from "./safety/hook-command.js";
import { createPrismMcpServer } from "./server.js";

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "intelligence",
  "fixtures",
  "m012-features",
);

let home: string;
let repo: string;
let stopDaemon: (() => Promise<void>) | undefined;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "prism-mcp-daemon-home-"));
  repo = await mkdtemp(join(tmpdir(), "prism-mcp-daemon-repo-"));
  await cp(FIXTURE, repo, {
    recursive: true,
    // Relative to the fixture: a checkout under a `.prism*` folder still copies.
    filter: (source) =>
      !relative(FIXTURE, source).split(sep).includes(".prism"),
  });
});

afterEach(async () => {
  await stopDaemon?.();
  stopDaemon = undefined;
  await rm(home, { recursive: true, force: true });
  await rm(repo, { recursive: true, force: true });
});

async function startTestDaemon(env: NodeJS.ProcessEnv): Promise<void> {
  const started = await startDaemon({
    buildId: daemonBuildId(),
    tools: daemonTools(),
    routes: await daemonRoutes(),
    env,
    timers: false,
    log: () => undefined,
  });
  if (started.kind !== "started") throw new Error("daemon did not start");
  stopDaemon = started.close;
  // `/v1/prompt` answers "indexing" until the first index lands (M-101).
  await started.pool.get(repo);
}

async function connect(env: NodeJS.ProcessEnv) {
  let opens = 0;
  const built = createPrismMcpServer({
    workspaceRoot: repo,
    workspaceSource: "argument",
    workspaceLocked: true,
    env,
    openWorkspace: (root): Result<PrismWorkspace, PrismError> => {
      opens += 1;
      return Prism.create().openRepository(root);
    },
  });
  const client = new Client({ name: "daemon-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    built.server.connect(serverSide),
    client.connect(clientSide),
  ]);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as {
      content?: { text?: string }[];
      isError?: boolean;
    };
  return {
    call,
    opens: () => opens,
    close: async () => {
      await client.close();
      built.session.close();
    },
  };
}

describe("attach-first (M-095)", () => {
  it("answers from the daemon without indexing in-process, identically", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    await startTestDaemon(env);

    const attached = await connect(env);
    const viaDaemon = await attached.call("graph", {
      mode: "find",
      name: "renderDashboard",
    });
    expect(viaDaemon.isError).not.toBe(true);
    expect(attached.opens()).toBe(0);

    const local = await connect({ ...env, PRISM_DAEMON: "0" });
    const inProcess = await local.call("graph", {
      mode: "find",
      name: "renderDashboard",
    });
    expect(local.opens()).toBe(1);
    expect(viaDaemon.content?.[0]?.text).toBe(inProcess.content?.[0]?.text);

    await attached.close();
    await local.close();
  });

  it("falls back in-process when the daemon goes away mid-session", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    await startTestDaemon(env);
    const session = await connect(env);

    const before = await session.call("graph", {
      mode: "find",
      name: "renderDashboard",
    });
    await stopDaemon?.();
    stopDaemon = undefined;
    const after = await session.call("graph", {
      mode: "find",
      name: "renderDashboard",
    });

    expect(after.isError).not.toBe(true);
    expect(after.content?.[0]?.text).toBe(before.content?.[0]?.text);
    expect(session.opens()).toBe(1);
    await session.close();
  });

  it("passes tool errors through unchanged", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    await startTestDaemon(env);
    const session = await connect(env);
    const response = await session.call("graph", {
      mode: "explain",
      path: "../outside",
    });
    expect(response.isError).toBe(true);
    expect(session.opens()).toBe(0);
    await session.close();
  });
});

describe("auto-Prepare through the daemon", () => {
  it("uses the daemon's pack when it answers", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    await startTestDaemon(env);
    const output = await autoPrepare(
      { prompt: "fix renderDashboard so it shows the widget count" },
      { root: repo, env },
    );
    const context = (
      output.hookSpecificOutput as { additionalContext?: string } | undefined
    )?.additionalContext;
    expect(context).toContain("src/features/dashboard/Dashboard.ts");
    // RULE-2 (plan P16): the ruleset is a session-start text, never per prompt.
    expect(context).not.toContain(PRISM_RULESET.split("\n")[0]);
  });

  it("HK-7 / HOOK-P2: a daemon that does not answer in time gets no file block, only the lens", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    let budget = -1;
    const output = await autoPrepare(
      { prompt: "fix renderDashboard so it shows the widget count" },
      {
        root: repo,
        env,
        daemon: async (_root, _request, timeoutMs) => {
          budget = timeoutMs;
          return { kind: "unavailable", reason: "timeout" };
        },
      },
    );
    const context = (
      output.hookSpecificOutput as { additionalContext?: string } | undefined
    )?.additionalContext;
    expect(context).toMatch(/^Lens: Dev\n/);
    expect(context).not.toContain("src/features/dashboard/Dashboard.ts");
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBeLessThanOrEqual(900);
  });

  it("M-101: /v1/prompt never waits on a multi-second index: 'indexing' at once, a block after", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const started = await startDaemon({
      buildId: daemonBuildId(),
      tools: daemonTools(),
      routes: await daemonRoutes(),
      env,
      timers: false,
      log: () => undefined,
      // A first index that takes as long as the test says (seconds on a big repo).
      openWorkspace: (root) => {
        const opened = Prism.create().openRepository(root);
        if (!opened.ok) return opened;
        const workspace = opened.value;
        const index = workspace.index.bind(workspace);
        return {
          ok: true,
          value: Object.assign(workspace, {
            index: async (...args: Parameters<typeof index>) => {
              await gate;
              return index(...args);
            },
          }),
        };
      },
    });
    if (started.kind !== "started") throw new Error("daemon did not start");
    stopDaemon = started.close;
    const ask = async () => {
      const begun = performance.now();
      const res = await fetch(`http://127.0.0.1:${started.port}/v1/prompt`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${started.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          root: repo,
          prompt: "fix renderDashboard so it shows the widget count",
        }),
      });
      const body = (await res.json()) as {
        ok: boolean;
        value?: { status?: string; text?: string | null };
      };
      return { ms: performance.now() - begun, body };
    };
    const during: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const answer = await ask();
      expect(answer.body).toMatchObject({
        ok: true,
        value: { status: "indexing" },
      });
      during.push(answer.ms);
    }
    // The old route waited INDEX_ANSWER_MS (2 s) before answering.
    expect(Math.max(...during)).toBeLessThan(300);
    release();
    await started.pool.get(repo);
    const after = await ask();
    expect(after.body.ok).toBe(true);
    expect(after.body.value?.status).toBeUndefined();
  });

  it("writes this session's pack for the pre-edit hook", async () => {
    const env = { ...process.env, PRISM_HOME: home, PRISM_DAEMON: "1" };
    await startTestDaemon(env);
    await autoPrepare(
      {
        prompt: "fix renderDashboard so it shows the widget count",
        session_id: "sess-pack-1",
      },
      { root: repo, env },
    );
    const packsDir = join(workspacePrismDir(repo, env), "hooks", "packs");
    const files = readdirSync(packsDir);
    expect(files).toHaveLength(1);
    const pack = JSON.parse(readFileSync(join(packsDir, files[0]!), "utf8"));
    expect(pack.sessionId).toBe("sess-pack-1");
    expect(pack.packFiles.map((f: { path: string }) => f.path)).toContain(
      "src/features/dashboard/Dashboard.ts",
    );
  });

  it("passes the unsupported-language note through as one line", async () => {
    const env = { ...process.env, PRISM_HOME: home };
    const output = await autoPrepare(
      { prompt: "fix the parser so it handles tabs" },
      {
        root: repo,
        env,
        daemon: async () => ({
          kind: "error",
          error: {
            code: "UNSUPPORTED",
            message: "Prism 2.0 supports TypeScript and JavaScript only.",
            details: { reason: "language", language: "python" },
          } as never,
        }),
      },
    );
    const context = (
      output.hookSpecificOutput as { additionalContext?: string } | undefined
    )?.additionalContext;
    expect(context).toBe(UNSUPPORTED_LANGUAGE_NOTE);
  });
});

describe("debouncePerKey", () => {
  // Fake timers (plan P22): the order is decided by the clock we advance,
  // not by how busy the machine is.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs only the last task per key, once the key is quiet", async () => {
    const runs: string[] = [];
    const debounce = debouncePerKey(40);
    const task = (label: string) => async () => {
      runs.push(label);
    };
    debounce("a", task("first"));
    debounce("a", task("second"));
    debounce("b", task("other"));
    await vi.advanceTimersByTimeAsync(20);
    debounce("a", task("third"));
    expect(runs).toEqual([]);
    await vi.advanceTimersByTimeAsync(20);
    expect(runs).toEqual(["other"]);
    await vi.advanceTimersByTimeAsync(19);
    expect(runs).toEqual(["other"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toEqual(["other", "third"]);
  });
});

describe("/v1/receipt-status (round 4, session-end verdict)", () => {
  it("is a daemon route that needs a receipt id and caps the wait at 10 s", async () => {
    const route = (await daemonRoutes()).get("/v1/receipt-status");
    expect(route).toBeDefined();
    if (!route) return;
    expect(route.parseArgs({ id: "r-1", waitMs: 10_000 }).ok).toBe(true);
    expect(route.parseArgs({}).ok).toBe(false);
    expect(route.parseArgs({ id: "r-1", waitMs: 10_001 }).ok).toBe(false);
  });
});

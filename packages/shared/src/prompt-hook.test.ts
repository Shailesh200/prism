import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  INDEX_UPDATING_EVERY_MS,
  runPromptHook,
  type PromptFilesOutcome,
  type UnavailableCause,
  unavailableCause,
} from "./prompt-hook.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const home = mkdtempSync(join(tmpdir(), "prism-prompt-hook-"));
  const root = mkdtempSync(join(tmpdir(), "prism-prompt-root-"));
  dirs.push(home, root);
  return { root, env: { PRISM_HOME: home } as NodeJS.ProcessEnv };
}

const PROMPT = "refactor chunk so it avoids the extra array copies";

async function run(
  outcome: PromptFilesOutcome,
  options: { clock?: () => number; repaired?: UnavailableCause[] } = {},
  ctx = setup(),
) {
  const clock = options.clock ?? (() => 1_000_000);
  const out = await runPromptHook(
    { prompt: PROMPT, session_id: "s1" },
    {
      root: ctx.root,
      env: ctx.env,
      now: clock,
      startedAt: clock(),
      limitMs: 850,
      log: () => undefined,
      files: {
        via: "daemon",
        call: async () => outcome,
        onUnavailable: (cause) => {
          options.repaired?.push(cause);
        },
      },
    },
  );
  return { out, ctx };
}

const unavailable = (reason: string): PromptFilesOutcome => ({
  kind: "unavailable",
  reason,
});

describe("unavailableCause (M-101)", () => {
  it("maps every reason both daemon clients give", () => {
    expect(unavailableCause("daemon did not answer in time")).toBe("timeout");
    expect(unavailableCause("no daemon running")).toBe("no-daemon");
    expect(unavailableCause("daemon is not running")).toBe("no-daemon");
    expect(unavailableCause("daemon is off (PRISM_DAEMON=0)")).toBe(
      "no-daemon",
    );
    expect(unavailableCause("daemon is not reachable")).toBe("unreachable");
    expect(unavailableCause("daemon is from another build")).toBe(
      "build-mismatch",
    );
    expect(unavailableCause("daemon answered 500")).toBe("server-error");
    expect(unavailableCause("Cannot read properties of undefined")).toBe(
      "server-error",
    );
  });
});

describe("runPromptHook: an honest line per reason (M-101)", () => {
  it("timeout: 'index still updating', and the lens still goes out", async () => {
    const { out } = await run(unavailable("daemon did not answer in time"));
    expect(out.systemMessage).toBe(
      "Prism · Dev lens + index still updating, files skipped",
    );
    expect(
      (out.hookSpecificOutput as { additionalContext: string })
        .additionalContext,
    ).toMatch(/^Lens: Dev/);
  });

  it("timeout: the line shows at most once per 5 minutes per workspace", async () => {
    const ctx = setup();
    let t = 1_000_000;
    const clock = () => t;
    const busy = unavailable("daemon did not answer in time");
    const lines: unknown[] = [];
    for (const step of [0, 60_000, INDEX_UPDATING_EVERY_MS]) {
      t += step;
      lines.push((await run(busy, { clock }, ctx)).out.systemMessage);
    }
    expect(lines).toEqual([
      "Prism · Dev lens + index still updating, files skipped",
      "Prism · nothing to add",
      "Prism · index still updating, files skipped",
    ]);
  });

  it("an 'indexing' answer from the daemon reads as the index updating", async () => {
    const { out } = await run({
      kind: "ok",
      value: {
        text: null,
        reason: "still indexing",
        files: 0,
        named: false,
        status: "indexing",
      },
    });
    expect(out.systemMessage).toBe(
      "Prism · Dev lens + index still updating, files skipped",
    );
  });

  for (const [reason, cause] of [
    ["no daemon running", "no-daemon"],
    ["daemon is not reachable", "unreachable"],
    ["daemon is from another build", "build-mismatch"],
    ["daemon answered 503", "server-error"],
  ] as const) {
    it(`${cause}: silent, repaired by the host, logged as an event`, async () => {
      const repaired: UnavailableCause[] = [];
      const { out, ctx } = await run(unavailable(reason), { repaired });
      expect(out.systemMessage).toBe("Prism · Dev lens");
      expect(repaired).toEqual([cause]);
      const events = readFileSync(join(ctx.env.PRISM_HOME!, "events.jsonl"), {
        encoding: "utf8",
      });
      expect(events).toContain(`"event":"prompt.${cause.replace("-", "_")}"`);
    });
  }
});

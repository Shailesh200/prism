import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runPromptHook } from "./prompt-hook.js";
import { readSessionFile } from "./session-file.js";

type Out = {
  systemMessage?: string;
  hookSpecificOutput?: { additionalContext?: string };
};

function hook() {
  const home = mkdtempSync(join(tmpdir(), "prism-mode-hook-"));
  const env = { PRISM_HOME: home } as NodeJS.ProcessEnv;
  const ask = async (prompt: string, session = "s1") =>
    (await runPromptHook(
      { prompt, session_id: session },
      {
        root: home,
        env,
        limitMs: 10_000,
        log: () => undefined,
        files: {
          via: "daemon",
          call: async () => ({
            kind: "ok",
            value: { text: "", reason: "none", files: 0, named: false },
          }),
        },
      },
    )) as Out;
  return { ask, home, env };
}

describe("sticky modes in the prompt hook (ADR-0069)", () => {
  it("a mode command sets the mode, sends its procedure with the guideline, and keeps it", async () => {
    const { ask, home, env } = hook();
    const set = await ask("/prism-qa cover the empty cart");
    expect(set.systemMessage).toBe("Prism · mode QA lens");
    const context = set.hookSpecificOutput?.additionalContext ?? "";
    expect(context).toContain("Write the missing test first");
    expect(context).toContain(
      "Guideline for this session: cover the empty cart",
    );
    expect(readSessionFile(home, "s1", env).mode).toBe("qa");
    // Change wording does not flip it to Dev, and the procedure is not resent.
    const next = await ask("fix the parser so the test passes");
    expect(next.hookSpecificOutput?.additionalContext ?? "").not.toContain(
      "lens",
    );
    expect(next.systemMessage ?? "").not.toContain("/prism-dev");
    const off = await ask("/prism-mode off");
    expect(off.systemMessage).toBe("Prism · mode off");
    expect(readSessionFile(home, "s1", env).mode).toBe("off");
  });

  it("with no mode: the first prompt auto-picks, a later different one only suggests, once", async () => {
    const { ask } = hook();
    const first = await ask("fix the parser so the test passes", "s2");
    expect(first.hookSpecificOutput?.additionalContext ?? "").toContain(
      "Dev lens",
    );
    const bugs = await ask("find bugs in checkout", "s2");
    expect(bugs.hookSpecificOutput?.additionalContext ?? "").not.toContain(
      "QA lens",
    );
    expect(bugs.systemMessage).toContain(
      "Looks like testing or bug hunting — `/prism-qa`",
    );
    const again = await ask("find bugs in the cart", "s2");
    expect(again.systemMessage ?? "").not.toContain("/prism-qa");
  });

  it("skips host notifications entirely", async () => {
    const { ask } = hook();
    expect(
      await ask("<task-notification>agent finished</task-notification>"),
    ).toEqual({});
    expect(await ask("[SYSTEM NOTIFICATION] build done")).toEqual({});
  });
});

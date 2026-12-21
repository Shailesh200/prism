/**
 * The hook runs `packages/plugin/hooks/tips.mjs` and `update-check.mjs`,
 * bundles of these modules. Hold them to the same answers (regenerate with
 * `bun run gen:prompt-hook`).
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as tips from "./tips.js";
import * as update from "./update-check.js";

const hooks = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
);

describe("tips.mjs and update-check.mjs contract", () => {
  it("give the same answers as the source", async () => {
    const bundle = (await import(join(hooks, "tips.mjs"))) as typeof tips;
    expect(bundle.TIPS.map((t) => [t.id, t.text])).toEqual(
      tips.TIPS.map((t) => [t.id, t.text]),
    );
    const context = {
      tools: new Set(["blast_radius"]),
      files: ["README.md"],
      used: new Set(["modes"]),
      seen: new Set<string>(),
      shown: new Map<string, number>(),
    };
    expect(bundle.pickTip(context)?.id).toBe(tips.pickTip(context)?.id);
    const checker = (await import(
      join(hooks, "update-check.mjs")
    )) as typeof update;
    expect(checker.upgradeLine("9.9.9")).toBe(update.upgradeLine("9.9.9"));
    expect(checker.compareVersions("2.0.0-rc.2", "2.0.0-rc.10")).toBe(-1);
  });
});

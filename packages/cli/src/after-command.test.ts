import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { afterCommand } from "./program.js";

const INSTALLED = "/usr/lib/node_modules/@prismapp/cli/dist/cli.js";

function setup(config: Record<string, unknown> = {}) {
  const home = mkdtempSync(join(tmpdir(), "prism-after-"));
  writeFileSync(
    join(home, "update.json"),
    JSON.stringify({ checkedAt: new Date().toISOString(), latest: "99.0.0" }),
  );
  writeFileSync(join(home, "config.json"), JSON.stringify(config));
  const err: string[] = [];
  const spawned: string[] = [];
  const go = (argv: string[], entry = INSTALLED) =>
    afterCommand(
      argv,
      { out: () => undefined, err: (t) => err.push(t) },
      { PRISM_HOME: home },
      entry,
      (e) => spawned.push(e),
    );
  return { err, spawned, go };
}

describe("after a CLI command (M-102 §B5)", () => {
  it("prints the cached update line once a day, never for --json or a checkout", () => {
    const { err, spawned, go } = setup();
    go(["overview", "--json"]);
    go(["overview"], "/src/Prism/packages/cli/dist/cli.js");
    expect(err).toEqual([]);
    go(["overview"]);
    go(["overview"]);
    expect(err).toEqual([
      "Prism 99.0.0 available — run `/prism-upgrade` (or `prism upgrade`)",
    ]);
    expect(spawned).toEqual([]); // no autoUpgrade: nothing installs
  });

  it("autoUpgrade: true starts one background upgrade a day", () => {
    const { spawned, go } = setup({ autoUpgrade: true });
    go(["overview"]);
    go(["deps"]);
    go(["upgrade"]);
    expect(spawned).toEqual([INSTALLED]);
  });
});

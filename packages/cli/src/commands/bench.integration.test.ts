import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../program.js";

const dirs: string[] = [];
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

async function prism(argv: string[], cwd: string) {
  let out = "";
  let err = "";
  const code = await run(argv, {
    cwd,
    env: process.env,
    isTty: false,
    writer: { out: (t) => (out += t), err: (t) => (err += t) },
  });
  return { code, out, err };
}

describe("prism bench setup (M-105)", () => {
  it("--dry-run prints the plan and estimate; without --yes nothing runs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "prism-bench-"));
    const home = mkdtempSync(join(tmpdir(), "prism-bench-home-"));
    dirs.push(dir, home);
    Object.assign(process.env, {
      HOME: home,
      PRISM_HOME: join(home, ".prism"),
      PRISM_DAEMON: "0",
      // A model call would fail loudly instead of spending tokens.
      PATH: "/nonexistent",
    });
    writeFileSync(join(dir, "core.ts"), "export const one = 1;\n");
    writeFileSync(
      join(dir, "use.ts"),
      'import { one } from "./core";\nexport const two = one + 1;\n',
    );
    writeFileSync(join(dir, "package.json"), '{"name":"b"}\n');

    const dry = await prism(
      ["bench", "setup", "--dry-run", "--workspace", dir],
      dir,
    );
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("6 claude -p sessions");
    expect(dry.out).toContain("Estimate: about 1,380,000 tokens");
    expect(dry.out).toContain("core.ts");
    expect(dry.out).toContain("PRISM_HOOKS=0");

    const refused = await prism(["bench", "setup", "--workspace", dir], dir);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("--yes");
    expect(existsSync(join(home, ".prism", "workspaces"))).toBe(true);
  });
});

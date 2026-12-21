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

async function prism(argv: string[]) {
  let out = "";
  const code = await run(argv, {
    cwd: process.env.HOME!,
    env: process.env,
    isTty: false,
    writer: { out: (t) => (out += t), err: () => undefined },
  });
  return { code, out };
}

describe("prism setup (M-104)", () => {
  it("--dry-run writes nothing; apply without --yes leaves code unwritten and exits 1", async () => {
    const home = mkdtempSync(join(tmpdir(), "prism-setup-cli-"));
    const repo = mkdtempSync(join(tmpdir(), "prism-setup-cli-repo-"));
    dirs.push(home, repo);
    Object.assign(process.env, {
      HOME: home,
      PRISM_HOME: join(home, ".prism"),
      PRISM_DAEMON: "0",
    });
    writeFileSync(
      join(repo, "prism.setup.json"),
      JSON.stringify({
        version: 1,
        hosts: ["claude"],
        agents: [{ name: "r", description: "d", prompt: "p" }],
        mcpServers: { x: { command: "npx", args: ["x"] } },
      }),
    );
    const dry = await prism([
      "setup",
      "apply",
      "--dry-run",
      "--workspace",
      repo,
    ]);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("create  .claude/agents/r.md");
    expect(existsSync(join(repo, ".claude"))).toBe(false);

    const noYes = await prism(["setup", "apply", "--workspace", repo]);
    expect(noYes.code).toBe(1);
    expect(existsSync(join(repo, ".claude", "agents", "r.md"))).toBe(true);
    expect(existsSync(join(repo, ".mcp.json"))).toBe(false);

    const yes = await prism(["setup", "apply", "--yes", "--workspace", repo]);
    expect(yes.code).toBe(0);
    expect(existsSync(join(repo, ".mcp.json"))).toBe(true);
    const status = await prism(["setup", "status", "--workspace", repo]);
    expect(status.out).toContain("Applied");
  });
});

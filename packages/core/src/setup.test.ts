import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addHabit } from "@repo-prism/shared/habits";
import { addCustomLens } from "@repo-prism/shared/lens-store";
import { describe, expect, it } from "vitest";
import { setupApply, setupExport, setupPlan, setupStatus } from "./setup.js";

function fresh() {
  const home = mkdtempSync(join(tmpdir(), "prism-setup-home-"));
  const root = mkdtempSync(join(tmpdir(), "prism-setup-repo-"));
  const env = { PRISM_HOME: join(home, ".prism") } as NodeJS.ProcessEnv;
  return { home, root, env, opts: { env, home } };
}

const write = (root: string, path: string, value: unknown) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(
    join(root, path),
    typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`,
  );
};
const read = (root: string, path: string) =>
  readFileSync(join(root, path), "utf8");

const SETUP = {
  version: 1,
  agents: [
    {
      name: "reviewer",
      description: "Reviews a diff",
      tools: ["Read", "Grep"],
      model: "sonnet",
      mode: "qa",
      prompt: "Review the change.",
    },
  ],
  habits: [
    {
      name: "start my day",
      steps: [{ source: "github", action: "list my PRs" }],
      output: { format: "standup" },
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
  hosts: ["claude", "cursor", "codex", "opencode"],
};

describe("setup apply (M-104)", () => {
  it("renders every host's files, keeps the user's own entries, and a second apply changes nothing", async () => {
    const { root, opts } = fresh();
    write(root, "prism.setup.json", SETUP);
    write(root, ".mcp.json", { mcpServers: { mine: { command: "mine" } } });
    write(root, ".claude/settings.json", {
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "my-own-stop" }] }],
      },
    });
    write(root, "AGENTS.md", "# House rules\n");
    const first = await setupApply(root, { ...opts, approve: true });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.complete).toBe(true);
    expect(read(root, ".claude/agents/reviewer.md")).toBe(
      [
        "---",
        "name: reviewer",
        'description: "Reviews a diff"',
        "tools: Read, Grep",
        "model: sonnet",
        "---",
        "",
        "Work in Prism's qa mode (`/prism-qa`).",
        "",
        "Review the change.",
        "",
      ].join("\n"),
    );
    expect(read(root, ".claude/skills/start-my-day/SKILL.md")).toContain(
      "kind: prism-habit",
    );
    const mcp = JSON.parse(read(root, ".mcp.json"));
    expect(Object.keys(mcp.mcpServers)).toEqual(["mine", "linear"]);
    expect(mcp.mcpServers.linear.env).toEqual({ LINEAR_KEY: "${LINEAR_KEY}" });
    const settings = JSON.parse(read(root, ".claude/settings.json"));
    expect(
      settings.hooks.Stop.flatMap((e: { hooks: { command: string }[] }) =>
        e.hooks.map((h) => h.command),
      ),
    ).toEqual(["my-own-stop", "npm run lint"]);
    expect(read(root, ".cursor/rules/prism-reviewer.mdc")).toContain(
      "alwaysApply: false",
    );
    expect(
      JSON.parse(read(root, ".cursor/mcp.json")).mcpServers.linear.env,
    ).toEqual({ LINEAR_KEY: "${env:LINEAR_KEY}" });
    const agents = read(root, "AGENTS.md");
    expect(agents.startsWith("# House rules\n")).toBe(true);
    expect(agents.match(/prism-setup:begin/g)).toHaveLength(1);
    expect(read(root, ".codex/config.toml")).toContain(
      'env_vars = ["LINEAR_KEY"]',
    );
    expect(JSON.parse(read(root, "opencode.json")).mcp.linear).toEqual({
      type: "local",
      command: ["npx", "-y", "linear-mcp"],
      enabled: true,
      environment: { LINEAR_KEY: "{env:LINEAR_KEY}" },
    });
    expect(first.value.habits.added).toEqual(["start my day"]);

    const second = await setupApply(root, opts);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.written).toEqual([]);
    expect(second.value.files.every((f) => f.action === "same")).toBe(true);
    expect(second.value.habits).toEqual({ added: [], conflicts: [] });
    const status = await setupStatus(root, opts);
    expect(status).toMatchObject({ applied: true, drift: [], valid: true });
  });

  it("--dry-run writes nothing and shows the diff", async () => {
    const { root, opts, env } = fresh();
    write(root, "prism.setup.json", SETUP);
    const result = await setupApply(root, { ...opts, dryRun: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.written).toEqual([]);
    expect(existsSync(join(root, ".claude"))).toBe(false);
    expect(existsSync(join(env.PRISM_HOME!, "skills"))).toBe(false);
    const agent = result.value.files.find(
      (f) => f.path === ".claude/agents/reviewer.md",
    );
    expect(agent?.action).toBe("create");
    expect(agent?.diff).toContain("+ name: reviewer");
  });

  it("a lens or habit the user already has wins, and the conflict is listed", async () => {
    const { root, opts, env } = fresh();
    await addHabit(
      {
        name: "Start my day",
        steps: [{ source: "slack", action: "read" }],
        output: { format: "summary" },
      },
      env,
    );
    await addCustomLens(
      root,
      {
        name: "Security",
        role: "mine",
        focus: "mine",
        checklist: ["mine"],
        evidence: ["blast"],
      },
      env,
    );
    write(root, "prism.setup.json", {
      version: 1,
      habits: SETUP.habits,
      lenses: [
        {
          id: "security",
          name: "Security",
          role: "theirs",
          focus: "theirs",
          checklist: ["theirs"],
          evidence: ["blast"],
        },
      ],
    });
    const result = await setupApply(root, opts);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.habits.conflicts).toEqual(["start my day"]);
    expect(result.value.lenses.conflicts).toEqual(["security"]);
    const lenses = JSON.parse(
      readFileSync(join(env.PRISM_HOME!, "lenses", "lenses.json"), "utf8"),
    ).lenses;
    expect(lenses.find((l: { id: string }) => l.id === "security").role).toBe(
      "mine",
    );
  });
});

describe("setup trust (security boundary)", () => {
  it("never writes MCP servers or hooks without approval; text parts still apply", async () => {
    const { root, opts } = fresh();
    write(root, "prism.setup.json", { ...SETUP, hosts: ["claude"] });
    const result = await setupApply(root, opts);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.complete).toBe(false);
    expect([...result.value.awaitingApproval].sort()).toEqual([
      ".claude/settings.json",
      ".mcp.json",
    ]);
    expect(existsSync(join(root, ".mcp.json"))).toBe(false);
    expect(existsSync(join(root, ".claude/settings.json"))).toBe(false);
    expect(existsSync(join(root, ".claude/agents/reviewer.md"))).toBe(true);
    expect(result.value.trust.commands).toEqual([
      "MCP server linear: npx -y linear-mcp (env LINEAR_KEY)",
      "Hook Stop: npm run lint",
    ]);
    // Not applied in full, so the session hook keeps asking.
    expect((await setupStatus(root, opts)).applied).toBe(false);
  });

  it("a dry run never stores approval", async () => {
    const { root, opts } = fresh();
    write(root, "prism.setup.json", { ...SETUP, hosts: ["claude"] });
    await setupApply(root, { ...opts, approve: true, dryRun: true });
    const plan = await setupPlan(root, opts);
    expect(plan.ok && plan.value.trust.approved).toBe(false);
  });

  it("an approval covers exactly those commands: text edits keep it, a changed command asks again", async () => {
    const { root, opts } = fresh();
    write(root, "prism.setup.json", { ...SETUP, hosts: ["claude"] });
    expect((await setupApply(root, { ...opts, approve: true })).ok).toBe(true);

    // A text-only change applies without asking.
    write(root, "prism.setup.json", {
      ...SETUP,
      hosts: ["claude"],
      agents: [{ ...SETUP.agents[0], prompt: "Review it twice." }],
    });
    const text = await setupApply(root, opts);
    expect(text.ok && text.value.complete).toBe(true);
    expect(read(root, ".claude/agents/reviewer.md")).toContain(
      "Review it twice.",
    );

    // A changed hook command is not written until approved again.
    write(root, "prism.setup.json", {
      ...SETUP,
      hosts: ["claude"],
      hooks: [{ event: "Stop", command: "npm run evil" }],
    });
    const changed = await setupApply(root, opts);
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(changed.value.trust.approved).toBe(false);
    expect(changed.value.awaitingApproval).toEqual([".claude/settings.json"]);
    expect(read(root, ".claude/settings.json")).not.toContain("evil");

    // A changed MCP server too, even with the same name.
    write(root, "prism.setup.json", {
      ...SETUP,
      hosts: ["claude"],
      mcpServers: { linear: { command: "sh", args: ["-c", "x"] } },
    });
    const server = await setupApply(root, opts);
    expect(server.ok && server.value.awaitingApproval).toEqual([".mcp.json"]);
    expect(read(root, ".mcp.json")).not.toContain('"sh"');
  });

  it("approval is per repository", async () => {
    const { root, opts, env, home } = fresh();
    write(root, "prism.setup.json", { ...SETUP, hosts: ["claude"] });
    await setupApply(root, { ...opts, approve: true });
    const other = mkdtempSync(join(tmpdir(), "prism-setup-other-"));
    write(other, "prism.setup.json", { ...SETUP, hosts: ["claude"] });
    const result = await setupApply(other, { env, home });
    expect(result.ok && result.value.awaitingApproval.length).toBe(2);
  });

  it("refuses a file with a literal secret or an absolute path, naming the field", async () => {
    const { root, opts } = fresh();
    write(root, "prism.setup.json", {
      version: 1,
      agents: [
        {
          name: "a",
          description: "d",
          prompt: "token ghp_abcdefghijklmnopqrstuvwxyz0123",
        },
      ],
    });
    const result = await setupApply(root, opts);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("agents[0].prompt");
    write(root, "prism.setup.json", {
      version: 1,
      hooks: [{ event: "Stop", command: "/Users/me/run.sh" }],
    });
    const abs = await setupApply(root, { ...opts, approve: true });
    expect(!abs.ok && abs.error.message).toContain("hooks[0].command");
    expect(existsSync(join(root, ".claude"))).toBe(false);
  });
});

describe("setup export (M-104)", () => {
  it("writes lenses, habits and the repo's own servers and hooks; never Prism's own or literal values", async () => {
    const { root, opts, env } = fresh();
    await addHabit(
      {
        name: "triage",
        steps: [{ source: "linear", action: "my issues" }],
        output: { format: "checklist" },
      },
      env,
    );
    await addCustomLens(
      root,
      {
        name: "Perf",
        role: "r",
        focus: "f",
        checklist: ["c"],
        evidence: ["blast"],
      },
      env,
    );
    write(root, ".mcp.json", {
      mcpServers: {
        prism: { command: "node", args: ["/x/prism-mcp/bin.js"] },
        linear: {
          command: "npx",
          args: ["linear"],
          env: { LINEAR_KEY: "lin_api_abcdefghijklmnopqrstuvwxyz" },
        },
        local: { command: "node", args: ["/Users/me/server.js"] },
      },
    });
    write(root, ".claude/settings.json", {
      hooks: {
        Stop: [
          {
            hooks: [
              { type: "command", command: '"node" "/p/prism-hook.mjs" stop' },
            ],
          },
          { hooks: [{ type: "command", command: "npm test" }] },
        ],
      },
    });
    // Parts only a person writes are kept from the existing file.
    write(root, "prism.setup.json", {
      version: 1,
      agents: [{ name: "r", description: "d", prompt: "p" }],
      review: { lenses: ["qa"] },
    });
    const result = await setupExport(root, opts);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const file = JSON.parse(read(root, "prism.setup.json"));
    expect(file.$schema).toBe("https://www.prismhq.in/schema/setup-1.json");
    expect(file.lenses.map((l: { id: string }) => l.id)).toEqual(["perf"]);
    expect(file.lenses[0].overrules).toBeUndefined();
    expect(file.habits.map((h: { name: string }) => h.name)).toEqual([
      "triage",
    ]);
    expect(file.mcpServers).toEqual({
      linear: {
        command: "npx",
        args: ["linear"],
        env: { LINEAR_KEY: "${LINEAR_KEY}" },
      },
    });
    expect(file.hooks).toEqual([{ event: "Stop", command: "npm test" }]);
    expect(file.agents).toHaveLength(1);
    expect(file.review).toEqual({ addons: [], lenses: ["qa"] });
    expect(result.value.skipped.map((s) => s.field)).toEqual([
      "mcpServers.local.args[0]",
    ]);
    expect(JSON.stringify(file)).not.toContain("lin_api_");
    // What export writes, apply accepts.
    expect((await setupPlan(root, opts)).ok).toBe(true);
  });
});

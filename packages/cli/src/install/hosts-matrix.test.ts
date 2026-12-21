/**
 * The install matrix (M-107 G3): every host, both scopes, in a temp HOME.
 * Install, install again (nothing changes), uninstall (only the user's own
 * content is left, byte for byte).
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectHosts,
  gooseExtension,
  installHost,
  INSTALL_HOSTS,
  removeInstallFile,
  RULE_TEXT,
  writeYamlExtension,
  type InstallFile,
  type InstallHost,
} from "./hosts.js";
import { readJsoncKey } from "./jsonc.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "prism-matrix-"));
  dirs.push(dir);
  return dir;
}
function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function target(host: InstallHost, scope: "user" | "project") {
  const pack = temp();
  put(join(pack, "hooks", "prism-hook.mjs"), "");
  put(join(pack, "skills", "prism", "SKILL.md"), "# skill");
  return {
    host,
    scope,
    home: temp(),
    root: temp(),
    node: "/usr/bin/node",
    bin: "/opt/prism/bin.js",
    pack,
  };
}

/** Something of the user's in the same file, in that file's own format. */
function foreign(file: InstallFile, host: InstallHost): string | undefined {
  switch (file.kind) {
    case "json-key":
      return `${JSON.stringify({ [file.key[0]!]: { other: { command: "x" } }, theme: "dark" }, null, 2)}\n`;
    case "jsonc-key":
      return `// mine\n{\n  "${file.key[0]}": {\n    "other": { "command": "x" }, // keep\n  },\n}\n`;
    case "block":
      return file.marker === "yaml"
        ? "# my goose\nextensions:\n  other:\n    cmd: x\nGOOSE_MODEL: m\n"
        : file.marker === "toml"
          ? 'model = "o3"\n'
          : "# My notes\n";
    case "hooks-json":
      return `${JSON.stringify(
        host === "cursor"
          ? { version: 1, hooks: { stop: [{ command: "mine" }] } }
          : {
              hooks: {
                Stop: [{ hooks: [{ type: "command", command: "mine" }] }],
              },
            },
        null,
        2,
      )}\n`;
    default:
      return undefined;
  }
}

function allFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

describe("install matrix (M-107)", () => {
  for (const host of INSTALL_HOSTS) {
    for (const scope of ["user", "project"] as const) {
      it(`${host} --${scope}: write, re-run is a no-op, uninstall leaves only the user's content`, () => {
        const t = target(host, scope);
        // Dry pass to learn the paths, then seed each with the user's content.
        const dry = installHost(t);
        for (const file of dry.files) removeInstallFile(file);
        expect([...allFiles(t.home), ...allFiles(t.root)]).toEqual([]);
        const seeded = new Map<string, string>();
        for (const file of dry.files) {
          const text = foreign(file, host);
          if (text === undefined || seeded.has(file.path)) continue;
          put(file.path, text);
          seeded.set(file.path, text);
        }

        const first = installHost(t);
        expect(first.files.map((f) => f.path).sort()).toEqual(
          dry.files.map((f) => f.path).sort(),
        );
        for (const file of first.files)
          expect(existsSync(file.path), file.path).toBe(true);
        // Every host that gets the rule gets the same words (or says it is per repo).
        const ruled = first.files.some(
          (file) =>
            file.kind !== "json-key" &&
            file.kind !== "jsonc-key" &&
            file.kind !== "hooks-json" &&
            existsSync(file.path) &&
            statSync(file.path).isFile() &&
            readFileSync(file.path, "utf8").includes(RULE_TEXT),
        );
        const perRepo = first.notes.some((note) => note.includes("per repo"));
        if (first.files.length > 0 && host !== "claude" && !perRepo)
          expect(ruled, "rule text").toBe(true);

        const snapshot = () =>
          [...allFiles(t.home), ...allFiles(t.root)].map(
            (path) =>
              `${path}:${statSync(path).ino}:${readFileSync(path, "utf8")}`,
          );
        const before = snapshot();
        installHost(t);
        expect(snapshot()).toEqual(before);

        for (const file of first.files) removeInstallFile(file);
        const left = [...allFiles(t.home), ...allFiles(t.root)].sort();
        expect(left).toEqual([...seeded.keys()].sort());
        for (const [path, text] of seeded) {
          if (path.endsWith(".json") && !path.includes("zed"))
            expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(
              JSON.parse(text),
            );
          else expect(readFileSync(path, "utf8"), path).toBe(text);
        }
      });
    }
  }

  it("writes each host's own MCP shape", () => {
    const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
    const user = (host: InstallHost) => {
      const t = target(host, "user");
      installHost(t);
      return t;
    };
    expect(
      read(join(user("gemini").home, ".gemini", "settings.json")).mcpServers
        .prism.args,
    ).toEqual(["/opt/prism/bin.js"]);
    expect(
      read(join(user("copilot").home, ".copilot", "mcp-config.json")).mcpServers
        .prism,
    ).toMatchObject({ type: "local", tools: ["*"], command: "/usr/bin/node" });
    expect(
      read(join(user("amp").home, ".config", "amp", "settings.json"))[
        "amp.mcpServers"
      ].prism.command,
    ).toBe("/usr/bin/node");
    const vscode = target("vscode", "project");
    installHost(vscode);
    expect(
      read(join(vscode.root, ".vscode", "mcp.json")).servers.prism.type,
    ).toBe("stdio");
    expect(installHost(target("vscode", "user")).files).toEqual([]);
    const kiro = user("kiro");
    expect(
      readFileSync(join(kiro.home, ".kiro", "steering", "prism.md"), "utf8"),
    ).toMatch(/^---\ninclusion: always\n---\n/);
    const zed = user("zed");
    if (process.platform !== "win32")
      expect(
        readJsoncKey(
          readFileSync(
            join(zed.home, ".config", "zed", "settings.json"),
            "utf8",
          ),
          ["context_servers", "prism", "args"],
        ),
      ).toEqual(["/opt/prism/bin.js"]);
    const codex = user("codex");
    const hooks = read(join(codex.home, ".codex", "hooks.json")).hooks;
    // Codex has no background step: stop-wait would hold the turn.
    expect(JSON.stringify(hooks)).not.toContain("stop-wait");
    expect(hooks.Stop[0].hooks[0].command).toContain("prism-hook.mjs");
    expect(
      existsSync(join(codex.home, ".agents", "skills", "prism", "SKILL.md")),
    ).toBe(true);
    const cursor = user("cursor");
    expect(read(join(cursor.home, ".cursor", "hooks.json"))).toMatchObject({
      version: 1,
      hooks: { sessionStart: [{ timeout: 5 }] },
    });
    expect(
      read(join(cursor.home, ".cursor", "hooks.json")).hooks.sessionStart[0]
        .command,
    ).toMatch(/prism-hook\.mjs" session cursor$/);
  });

  it("codex --project writes the trusted-project config, not the user's", () => {
    const t = target("codex", "project");
    installHost(t);
    expect(existsSync(join(t.root, ".codex", "config.toml"))).toBe(true);
    expect(existsSync(join(t.home, ".codex", "config.toml"))).toBe(false);
  });

  it("goose: follows the map's indent and refuses YAML it cannot edit line by line", () => {
    const dir = temp();
    const path = join(dir, "config.yaml");
    put(path, "extensions:\n    other:\n        cmd: x\n");
    writeYamlExtension(path, gooseExtension({ node: "n", bin: "b" }));
    expect(readFileSync(path, "utf8")).toContain(
      "\n    prism:\n      name: prism",
    );
    put(path, "extensions: {}\n");
    expect(() =>
      writeYamlExtension(path, gooseExtension({ node: "n", bin: "b" })),
    ).toThrow(/not a block mapping[\s\S]*prism:\n {2}name: prism/);
    put(path, "extensions:\n  prism:\n    cmd: mine\n");
    expect(() =>
      writeYamlExtension(path, gooseExtension({ node: "n", bin: "b" })),
    ).toThrow(/already has a `prism` extension/);
    expect(readFileSync(path, "utf8")).toBe(
      "extensions:\n  prism:\n    cmd: mine\n",
    );
  });

  it("detects every agent by its config folder, and never the AGENTS.md target", () => {
    const home = temp();
    for (const marker of [
      ".gemini",
      ".qwen",
      ".kiro",
      ".copilot",
      ".factory",
      join(".config", "zed"),
      join(".config", "goose"),
    ])
      mkdirSync(join(home, marker), { recursive: true });
    expect(detectHosts(home)).toEqual([
      "gemini",
      "qwen",
      "kiro",
      "copilot",
      "droid",
      "zed",
      "goose",
    ]);
  });
});

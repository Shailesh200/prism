import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ok } from "@repo-prism/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  downloadAndResolve,
  downloadPublishedCli,
  globalInstallManager,
  packageLayout,
  upgradeArgv,
} from "./install.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("downloadPublishedCli", () => {
  it("accepts a clean npm install", () => {
    expect(
      downloadPublishedCli(() => ({ status: 0, stdout: "", stderr: "" })).ok,
    ).toBe(true);
  });

  it("reports npm's last line when the download fails", () => {
    const result = downloadPublishedCli(() => ({
      status: 1,
      stdout: "",
      stderr: "npm ERR! code E404\nnpm ERR! 404 not found",
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("404 not found");
  });

  it("runs the package manager that owns the install", () => {
    const seen: string[] = [];
    downloadPublishedCli((argv) => {
      seen.push(argv.join(" "));
      return { status: 0, stdout: "", stderr: "" };
    }, "bun");
    expect(seen).toEqual(["bun add -g @prismapp/cli@latest"]);
  });

  it("on EACCES names the exact command to run", () => {
    const result = downloadPublishedCli(
      () => ({
        status: 243,
        stdout: "",
        stderr: "npm ERR! code EACCES\nnpm ERR! syscall rename",
      }),
      "npm",
    );
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.message).toContain(
        "sudo npm install -g @prismapp/cli@latest",
      );
  });
});

describe("globalInstallManager", () => {
  it("reads the owner from where the CLI really is", () => {
    expect(
      globalInstallManager("/usr/local/lib/node_modules/@prismapp/cli"),
    ).toBe("npm");
    expect(
      globalInstallManager(
        "/Users/a/.bun/install/global/node_modules/@prismapp/cli",
      ),
    ).toBe("bun");
    expect(
      globalInstallManager(
        "/Users/a/Library/pnpm/global/5/node_modules/@prismapp/cli",
      ),
    ).toBe("pnpm");
    expect(
      globalInstallManager(
        "/Users/a/.volta/tools/image/packages/@prismapp/cli/lib/node_modules/@prismapp/cli",
      ),
    ).toBe("volta");
    expect(upgradeArgv("volta")).toEqual([
      "volta",
      "install",
      "@prismapp/cli@latest",
    ]);
  });
});

describe("upgrade re-resolves the packages after the download", () => {
  function cliTree(version: string): string {
    const root = mkdtempSync(join(tmpdir(), "prism-upgrade-"));
    dirs.push(root);
    const cli = join(root, "node_modules", "@prismapp", "cli");
    const write = (dir: string, files: Record<string, string>) => {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(join(dir, file, ".."), { recursive: true });
        writeFileSync(join(dir, file), text);
      }
    };
    write(cli, { "package.json": JSON.stringify({ version }) });
    write(join(cli, "node_modules", "@repo-prism", "mcp-server"), {
      "package.json": JSON.stringify({ version: "1.0.0" }),
      "dist/bin.js": "",
    });
    write(join(cli, "node_modules", "@repo-prism", "plugin"), {
      "package.json": "{}",
      "dist/pack/hooks/prism-hook.mjs": "",
    });
    return cli;
  }

  it("takes the layout the download left, not the one before it", () => {
    const cli = cliTree("2.0.0");
    const server = join(cli, "node_modules", "@repo-prism", "mcp-server");
    // Before: server 1.0.0 beside CLI 2.0.0 does not resolve.
    expect(typeof packageLayout(cli)).toBe("string");
    const result = downloadAndResolve(
      () => {
        writeFileSync(
          join(server, "package.json"),
          JSON.stringify({ version: "2.0.0" }),
        );
        return ok(undefined);
      },
      () => packageLayout(cli),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.version).toBe("2.0.0");
  });

  it("a failed download stops before re-resolving", () => {
    let resolved = false;
    const result = downloadAndResolve(
      () =>
        downloadPublishedCli(
          () => ({ status: 1, stdout: "", stderr: "boom" }),
          "npm",
        ),
      () => {
        resolved = true;
        return "unused";
      },
    );
    expect(result.ok).toBe(false);
    expect(resolved).toBe(false);
  });
});

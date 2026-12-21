import { describe, expect, it } from "vitest";
import { createDefaultPlugins } from "./default-plugins.js";
import { createDevopsPlugin, devopsSymbols } from "./devops-plugin.js";
import { PluginRegistry } from "./registry.js";
import { createSfcPlugin, maskSfc } from "./sfc-plugin.js";
import { scanText } from "./text-plugin.js";
import { ANALYZER_SPI_VERSION } from "./spi-version.js";
import type { LanguagePlugin } from "./types.js";

function registry(plugins: readonly LanguagePlugin[]): PluginRegistry {
  const r = new PluginRegistry();
  for (const p of plugins) expect(r.register(p).ok).toBe(true);
  return r;
}

describe("registry fallbacks (M-109)", () => {
  it("extension owners win; DevOps before text; text only for other source", () => {
    const r = registry(createDefaultPlugins());
    expect(r.resolveForPath("/x/a.ts")?.id).toBe("typescript");
    expect(r.resolveForPath("/x/App.vue")?.id).toBe("sfc");
    expect(r.resolveForPath("/x/Dockerfile")?.id).toBe("devops");
    expect(r.resolveForPath("/x/.github/workflows/ci.yml")?.id).toBe("devops");
    expect(r.resolveForPath("/x/infra/main.tf")?.id).toBe("devops");
    expect(r.resolveForPath("/x/tool.py")?.id).toBe("python"); // M-106
    expect(r.resolveForPath("/x/tool.swift")?.id).toBe("text");
    expect(r.resolveForPath("/x/run.sh")?.id).toBe("text");
    expect(r.resolveForPath("/x/README.md")).toBeUndefined();
    expect(r.resolveForPath("/x/pnpm-lock.yaml")).toBeUndefined();
  });

  it("a plugin registered later for .lua beats the text fallback", () => {
    const lua: LanguagePlugin = {
      ...createDevopsPlugin(),
      id: "lua",
      extensions: [".lua"],
      fallback: false,
      spiVersion: ANALYZER_SPI_VERSION,
    };
    const r = registry([...createDefaultPlugins(), lua]);
    expect(r.resolveForPath("/x/tool.lua")?.id).toBe("lua");
  });
});

describe("SFC plugin (M-109)", () => {
  const vue = [
    "<template>",
    '  <MyButton :label="t" /><my-button /><span />',
    "</template>",
    '<script setup lang="ts">',
    'import MyButton from "./MyButton.vue";',
    "function go(): void {}",
    "</script>",
  ].join("\n");

  it("masks everything but scripts, keeping offsets and newlines", () => {
    const { masked, lang } = maskSfc("A.vue", vue);
    expect(masked).toHaveLength(vue.length);
    expect(masked.split("\n")).toHaveLength(vue.split("\n").length);
    expect(lang).toBe("ts");
    expect(masked).not.toContain("template");
    expect(masked.slice(vue.indexOf("function go"))).toContain("function go");
  });

  it("symbols at original offsets, imports, default export, template refs", async () => {
    const plugin = createSfcPlugin();
    const parsed = await plugin.parse({ path: "A.vue", content: vue });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const symbols = plugin.extractSymbols(parsed.value);
    const imports = plugin.extractImports(parsed.value);
    const exports = plugin.extractExports(parsed.value);
    const refs = plugin.extractReferences(parsed.value);
    if (!symbols.ok || !imports.ok || !exports.ok || !refs.ok)
      throw new Error("extract failed");
    const go = symbols.value.symbols.find((s) => s.name === "go")!;
    expect(vue.slice(go.start, go.end)).toBe("function go(): void {}");
    expect(imports.value.imports.map((i) => i.source)).toEqual([
      "./MyButton.vue",
    ]);
    expect(exports.value.exports.map((e) => e.name)).toEqual(["default"]);
    expect(
      refs.value.references
        .filter((r) => r.name === "MyButton")
        .map((r) => vue.slice(r.start, r.end)),
    ).toEqual(["MyButton", "my-button"]);
  });

  it("Astro frontmatter is TypeScript; Svelte module + instance scripts both parse", () => {
    expect(
      maskSfc("p.astro", "---\nconst a: number = 1;\n---\n<h1/>").lang,
    ).toBe("ts");
    const svelte =
      '<script context="module">export const x = 1;</script>\n<script>let y = 2;</script>\n<p>{y}</p>';
    const { masked } = maskSfc("W.svelte", svelte);
    expect(masked).toContain("export const x = 1;");
    expect(masked).toContain("let y = 2;");
    expect(masked).not.toContain("<p>");
  });
});

describe("text fallback (M-109)", () => {
  it("Python: classes, defs, relative and absolute imports", () => {
    const ast = scanText(
      "pkg/a.py",
      "from ..core.io import read\nimport os\n\nclass Foo:\n    def bar(self):\n        pass\n",
    );
    expect(ast.symbols.map((s) => `${s.kind}:${s.name}`)).toEqual([
      "class:Foo",
      "function:bar",
    ]);
    expect(ast.imports.map((i) => i.source)).toEqual(["../core/io.py", "os"]);
  });

  it("Go: funcs incl. methods, types, import blocks", () => {
    const ast = scanText(
      "main.go",
      'package main\n\nimport (\n  "fmt"\n  log "github.com/x/log"\n)\n\ntype Server struct {}\n\nfunc (s *Server) Run() {}\nfunc main() {}\n',
    );
    expect(ast.symbols.map((s) => s.name)).toEqual(["Server", "Run", "main"]);
    expect(ast.imports.map((i) => i.source)).toEqual([
      "fmt",
      "github.com/x/log",
    ]);
  });

  it("Ruby, C and shell path imports become ./ specifiers", () => {
    expect(
      scanText(
        "a.rb",
        "require_relative 'lib/x'\nrequire 'json'\n",
      ).imports.map((i) => i.source),
    ).toEqual(["./lib/x.rb", "json"]);
    expect(
      scanText("a.c", '#include "util.h"\n#include <stdio.h>\n').imports.map(
        (i) => i.source,
      ),
    ).toEqual(["./util.h", "stdio.h"]);
    const sh = scanText(
      "s/run.sh",
      'source "$(dirname "$0")/lib.sh"\n. ./env.sh\nbuild() {\n}\nfunction ship {\n}\n',
    );
    expect(sh.imports.map((i) => i.source)).toEqual(["./lib.sh", "./env.sh"]);
    expect(sh.symbols.map((s) => s.name)).toEqual(["build", "ship"]);
  });
});

describe("DevOps symbols (M-109)", () => {
  it("Dockerfile stages, Terraform blocks, compose services, jobs, k8s resources", () => {
    const names = (path: string, text: string) =>
      devopsSymbols(path, text).map((s) => `${s.kind}:${s.name}`);
    expect(
      names("Dockerfile", "FROM a AS build\nFROM b\nFROM c AS run\n"),
    ).toEqual(["stage:build", "stage:run"]);
    expect(
      names(
        "main.tf",
        'module "net" {\n}\nresource "aws_vpc" "main" {}\ndata "aws_ami" "u" {}\nvariable "region" {}\noutput "id" {}\nlocals {\n  prefix = "x"\n}\n',
      ),
    ).toEqual([
      "module:module.net",
      "resource:aws_vpc.main",
      "data:data.aws_ami.u",
      "variable:var.region",
      "output:id",
      "local:local.prefix",
    ]);
    expect(
      names(
        "compose.yaml",
        "services:\n  web:\n    image: x\n    ports:\n      - 80\n  db:\n    image: y\nvolumes:\n  data: {}\n",
      ),
    ).toEqual(["service:web", "service:db"]);
    expect(
      names(
        ".github/workflows/ci.yml",
        "on: push\njobs:\n  test:\n    steps: []\n  lint:\n    steps: []\n",
      ),
    ).toEqual(["job:test", "job:lint"]);
    expect(
      names(
        ".gitlab-ci.yml",
        "stages: [a]\n.tpl:\n  x: 1\nunit:\n  script: x\n",
      ),
    ).toEqual(["job:unit"]);
    expect(
      names(
        "k8s/app.yaml",
        "kind: Service\nmetadata:\n  name: web\n---\nkind: Deployment\nmetadata:\n  labels: {}\n  name: api\n",
      ),
    ).toEqual(["resource:Service/web", "resource:Deployment/api"]);
  });
});

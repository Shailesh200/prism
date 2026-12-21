import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAnalyzerHost } from "./host.js";
import {
  createTreeSitterPlugin,
  createTreeSitterPlugins,
  LANGUAGES_DIR,
} from "./tree-sitter-plugin.js";

const FIXTURES = join(LANGUAGES_DIR, "..", "fixtures", "languages");
const host = createAnalyzerHost({ plugins: createTreeSitterPlugins() });

async function analyze(lang: string, path: string) {
  const r = await host.analyzeFile(join(FIXTURES, lang, path));
  if (!r.ok) throw new Error(r.error.message);
  return {
    pluginId: r.value.pluginId,
    symbols: r.value.symbols.map(
      (s) => `${s.kind}:${s.name}${s.exported ? "+" : ""}`,
    ),
    imports: r.value.imports.map(
      (i) => `${i.source}${i.imported ? `[${i.imported.join(",")}]` : ""}`,
    ),
    exports: r.value.exports.map((e) => e.name),
    refs: r.value.references.map((x) => x.name),
  };
}

describe("tree-sitter plugins (M-106)", () => {
  it("registers one plugin per shipped language folder", () => {
    expect(host.listPlugins().map((p) => p.id)).toEqual([
      "csharp",
      "go",
      "java",
      "kotlin",
      "php",
      "python",
      "ruby",
      "rust",
    ]);
    for (const p of host.listPlugins()) {
      const spec = JSON.parse(
        readFileSync(join(LANGUAGES_DIR, p.id, "language.json"), "utf8"),
      ) as { grammar: { license: string } };
      expect(spec.grammar.license).toBe("MIT");
    }
  });

  it.each([
    [
      "python",
      "src/shop/service.py",
      ["function:checkout+"],
      ["os", ".models[Order,total]", "shop[util]"],
    ],
    [
      "python",
      "src/shop/models.py",
      [
        "class:Order+",
        "method:__init__",
        "function:total+",
        "function:_internal",
      ],
      [],
    ],
    [
      "go",
      "service/checkout.go",
      ["package:service", "function:Checkout+"],
      ["fmt", "example.com/shop/models"],
    ],
    [
      "java",
      "src/main/java/com/shop/service/CheckoutService.java",
      [
        "package:com.shop.service",
        "class:CheckoutService+",
        "method:checkout+",
      ],
      ["com.shop.model.Order", "java.util.List"],
    ],
    [
      "kotlin",
      "src/main/kotlin/com/shop/Order.kt",
      [
        "package:com.shop",
        "class:Order+",
        "function:total+",
        "function:hidden",
      ],
      [],
    ],
    [
      "csharp",
      "Shop/Services/CheckoutService.cs",
      ["namespace:Shop.Services", "class:CheckoutService+", "method:Checkout+"],
      ["System", "Shop.Models"],
    ],
    [
      "rust",
      "core/src/lib.rs",
      ["function:version+", "module:tests", "method:has_version"],
      ["self::models", "super::*"],
    ],
    [
      "ruby",
      "app/services/checkout.rb",
      ["class:Checkout+", "method:run+"],
      ["../../lib/shop/helpers"],
    ],
    [
      "php",
      "src/Services/Checkout.php",
      [
        "namespace:Shop\\Services",
        "class:Checkout+",
        "method:run+",
        "method:hidden",
      ],
      ["Shop\\Models\\Order", "Psr\\Log\\LoggerInterface"],
    ],
  ])("%s %s", async (lang, path, symbols, imports) => {
    const got = await analyze(lang, path);
    expect(got.pluginId).toBe(lang);
    expect(got.symbols).toEqual(symbols);
    expect(got.imports).toEqual(imports);
    // Exports are exactly the visible symbols.
    expect(got.exports).toEqual(
      symbols
        .filter((s) => s.endsWith("+"))
        .map((s) => s.slice(s.indexOf(":") + 1, -1)),
    );
  });

  it("collects references but not a definition's own name", async () => {
    const got = await analyze("ruby", "app/models/billing/invoice.rb");
    expect(got.refs).toContain("Tax::Rate");
    expect(got.refs).not.toContain("Invoice");
  });

  it("refuses another plugin's parse result", async () => {
    const [csharp, go] = createTreeSitterPlugins();
    const parsed = await go!.parse({ path: "a.go", content: "package a\n" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(csharp!.extractSymbols(parsed.value).ok).toBe(false);
  });

  it("reports a missing grammar as a failed parse, not a throw", async () => {
    expect(createTreeSitterPlugins(join(FIXTURES, "nowhere"))).toEqual([]);
    const plugin = createTreeSitterPlugin(
      { id: "x", name: "X", extensions: [".x"] },
      join(FIXTURES, "nowhere"),
    );
    const parsed = await plugin.parse({ path: "a.x", content: "" });
    expect(parsed.ok).toBe(false);
  });
});

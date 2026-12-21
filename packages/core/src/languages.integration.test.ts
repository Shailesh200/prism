/**
 * M-106 proof: the tree-sitter languages flow through Core into the
 * dependency graph, blast radius, test impact and prepare_change.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { Prism } from "./prism.js";

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "analyzer",
  "fixtures",
  "languages",
);

async function open(lang: string) {
  const opened = Prism.create().openRepository(join(FIXTURES, lang));
  if (!opened.ok) throw new Error(opened.error.message);
  const indexed = await opened.value.index();
  if (!indexed.ok) throw new Error(indexed.error.message);
  return { workspace: opened.value, snapshot: indexed.value };
}

async function edgesOf(lang: string): Promise<Set<string>> {
  const { workspace } = await open(lang);
  const graph = workspace.getDependencyGraph();
  if (!graph.ok) throw new Error(graph.error.message);
  return new Set(
    graph.value.edges.map(
      (e) => `${e.from.replace(/^file:/, "")} -> ${e.to.replace(/^file:/, "")}`,
    ),
  );
}

async function testsFor(lang: string, path: string): Promise<string[]> {
  const { workspace } = await open(lang);
  const report = await workspace.testImpact({ kind: "file", id: path });
  if (!report.ok) throw new Error(report.error.message);
  return report.value.tests.map((t) => t.path).sort();
}

const CASES: Record<
  string,
  { edges: string[]; absent?: string[]; target: string; tests: string[] }
> = {
  python: {
    edges: [
      "src/shop/service.py -> src/shop/models.py",
      "src/shop/service.py -> src/shop/util.py",
      "tests/test_service.py -> src/shop/service.py",
      "tests/test_service.py -> tests/conftest.py",
    ],
    target: "src/shop/models.py",
    tests: ["tests/test_service.py"],
  },
  go: {
    edges: [
      "service/checkout.go -> models/order.go",
      "service/checkout.go -> service/format.go",
      "service/checkout_test.go -> service/checkout.go",
      "models/order_test.go -> models/order.go",
    ],
    target: "models/order.go",
    tests: ["models/order_test.go", "service/checkout_test.go"],
  },
  java: {
    edges: [
      "src/main/java/com/shop/service/CheckoutService.java -> src/main/java/com/shop/model/Order.java",
      "src/main/java/com/shop/service/CheckoutService.java -> src/main/java/com/shop/service/PriceCalc.java",
      "src/test/java/com/shop/service/CheckoutServiceTest.java -> src/main/java/com/shop/service/CheckoutService.java",
    ],
    target: "src/main/java/com/shop/model/Order.java",
    tests: ["src/test/java/com/shop/service/CheckoutServiceTest.java"],
  },
  kotlin: {
    edges: [
      "src/main/kotlin/com/shop/api/Api.kt -> src/main/kotlin/com/shop/Order.kt",
      "src/test/kotlin/com/shop/api/ApiTest.kt -> src/main/kotlin/com/shop/api/Api.kt",
    ],
    target: "src/main/kotlin/com/shop/Order.kt",
    tests: ["src/test/kotlin/com/shop/api/ApiTest.kt"],
  },
  csharp: {
    edges: [
      "Shop/Services/CheckoutService.cs -> Shop/Models/Order.cs",
      "Shop.Tests/CheckoutServiceTests.cs -> Shop/Services/CheckoutService.cs",
    ],
    // Legacy is not a ProjectReference of Shop, so its Order is not used.
    absent: ["Shop/Services/CheckoutService.cs -> Legacy/Order.cs"],
    target: "Shop/Models/Order.cs",
    tests: ["Shop.Tests/CheckoutServiceTests.cs"],
  },
  rust: {
    edges: [
      "core/src/lib.rs -> core/src/models.rs",
      "core/tests/models_test.rs -> core/src/models.rs",
      "app/src/main.rs -> app/src/checkout.rs",
      "app/src/checkout.rs -> core/src/models.rs",
    ],
    target: "core/src/models.rs",
    tests: ["core/tests/models_test.rs"],
  },
  ruby: {
    edges: [
      "app/models/billing/invoice.rb -> app/models/tax/rate.rb",
      "app/services/checkout.rb -> lib/shop/helpers.rb",
      "app/services/checkout.rb -> app/models/billing/invoice.rb",
      "spec/services/checkout_spec.rb -> app/services/checkout.rb",
      "spec/services/checkout_spec.rb -> spec/spec_helper.rb",
    ],
    target: "app/models/tax/rate.rb",
    tests: ["spec/services/checkout_spec.rb"],
  },
  php: {
    edges: [
      "src/Services/Checkout.php -> src/Models/Order.php",
      "src/Services/Checkout.php -> src/Services/Pricing.php",
      "tests/Services/CheckoutTest.php -> src/Services/Checkout.php",
    ],
    target: "src/Models/Order.php",
    tests: ["tests/Services/CheckoutTest.php"],
  },
};

describe("tree-sitter languages through Core (M-106)", () => {
  it.each(Object.keys(CASES))("%s: dependency edges", async (lang) => {
    const edges = await edgesOf(lang);
    const c = CASES[lang]!;
    for (const e of c.edges) expect([...edges]).toContain(e);
    for (const e of c.absent ?? []) expect([...edges]).not.toContain(e);
  });

  it.each(Object.keys(CASES))("%s: test impact", async (lang) => {
    const c = CASES[lang]!;
    expect(await testsFor(lang, c.target)).toEqual(c.tests);
  });

  it.each(["python", "go", "java"])(
    "%s: blast radius and prepare_change answer",
    async (lang) => {
      const { workspace } = await open(lang);
      const c = CASES[lang]!;
      const blast = await workspace.blastRadius({ kind: "file", id: c.target });
      expect(blast.ok).toBe(true);
      if (!blast.ok) return;
      const affected = blast.value.affectedFiles.map((f) => f.path);
      for (const t of c.tests) expect(affected).toContain(t);

      const prep = await workspace.prepareChange({
        task: "change how checkout computes the order total",
      });
      expect(prep.ok).toBe(true);
      if (!prep.ok) return;
      expect(prep.value.pack.files.length).toBeGreaterThan(0);
    },
  );

  it.each([
    ["python", "Python"],
    ["go", "Go"],
    ["java", "Java"],
    ["kotlin", "Kotlin"],
    ["csharp", "C#"],
    ["rust", "Rust"],
    ["ruby", "Ruby"],
    ["php", "PHP"],
  ])("%s: setup report says parsed, not text", async (lang, label) => {
    const { workspace } = await open(lang);
    const report = await workspace.getSetupReport();
    if (!report.ok) throw new Error(report.error.message);
    const row = report.value.languages.find((l) => l.language === label);
    expect(row?.confidence).toBe("parsed");
    expect(row?.files).toBeGreaterThan(0);
  });

  it("parses each language's symbols with the visibility rule", async () => {
    const { snapshot } = await open("go");
    const order = snapshot.files.find((f) => f.path === "models/order.go");
    expect(order?.pluginId).toBe("go");
    expect(
      order?.symbols.map((s) => `${s.kind}:${s.name}:${s.exported}`),
    ).toEqual([
      "package:models:false",
      "struct:Order:true",
      "function:Total:true",
      "function:round:false",
    ]);
  });
});

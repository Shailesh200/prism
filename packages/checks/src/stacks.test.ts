import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveStackChecks, type StackGroup } from "./stacks.js";
import { runCheckSteps } from "./scoped.js";
import type { VerifyRunner } from "./verify.js";

const temps: string[] = [];

afterEach(async () => {
  await Promise.all(
    temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function repo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "prism-stacks-"));
  temps.push(dir);
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  }
  return dir;
}

const all = () => true;
const none = () => false;

function only(groups: StackGroup[]): StackGroup {
  expect(groups).toHaveLength(1);
  return groups[0]!;
}

describe("resolveStackChecks (M-108 C5)", () => {
  it("pytest: runs the convention test files plus ruff and mypy when configured", async () => {
    const dir = await repo({
      "pyproject.toml": "[tool.ruff]\nline-length = 100\n[tool.mypy]\n",
      "app/foo.py": "x = 1\n",
      "tests/test_foo.py": "def test_x(): pass\n",
    });
    const g = only(resolveStackChecks(dir, ["app/foo.py"], { onPath: all }));
    expect(g.stack).toBe("pytest");
    expect(g.testMode).toBe("scoped");
    expect(g.tests).toEqual(["tests/test_foo.py"]);
    expect(g.steps.map((s) => s.name)).toEqual([
      "test (pytest)",
      "ruff",
      "mypy",
    ]);
    expect(g.steps[0]).toMatchObject({
      argv: ["python3", "-m", "pytest", "-q", "tests/test_foo.py"],
    });
    expect(g.steps[1]).toMatchObject({ argv: ["ruff", "check", "app/foo.py"] });
  });

  it("pytest: falls back to the whole project when no test matches", async () => {
    const dir = await repo({ "pytest.ini": "", "lib/bar.py": "" });
    const g = only(resolveStackChecks(dir, ["lib/bar.py"], { onPath: all }));
    expect(g.testMode).toBe("module");
    expect(g.steps).toEqual([
      {
        name: "test (pytest)",
        kind: "argv",
        argv: ["python3", "-m", "pytest", "-q"],
      },
    ]);
  });

  it("shows a skipped check with its reason when the tool is not on PATH", async () => {
    const dir = await repo({ "pyproject.toml": "[tool.ruff]\n", "a.py": "" });
    const g = only(resolveStackChecks(dir, ["a.py"], { onPath: none }));
    expect(g.steps).toEqual([]);
    expect(g.skipped).toEqual([
      { name: "test (pytest)", reason: "python3 not on PATH" },
      { name: "ruff", reason: "ruff not on PATH" },
    ]);
  });

  it("go: tests and vets only the affected packages of the module", async () => {
    const dir = await repo({
      "svc/go.mod": "module x\n",
      "svc/pkg/a/a.go": "",
      "svc/pkg/a/a_test.go": "",
      "svc/pkg/b/b.go": "",
    });
    const g = only(
      resolveStackChecks(dir, ["svc/pkg/a/a.go", "svc/pkg/b/b.go"], {
        onPath: all,
      }),
    );
    expect(g.cwd).toBe("svc");
    expect(g.tests).toEqual(["svc/pkg/a/a_test.go"]);
    expect(g.steps).toEqual([
      { name: "test (go)", kind: "argv", argv: ["go", "test", "./pkg/a"] },
      {
        name: "go vet",
        kind: "argv",
        argv: ["go", "vet", "./pkg/a", "./pkg/b"],
      },
    ]);
  });

  it("cargo: scopes test and check to the crate", async () => {
    const dir = await repo({
      "Cargo.toml": '[workspace]\nmembers = ["core"]\n',
      "core/Cargo.toml": '[package]\nname = "my-core"\nversion = "0.1.0"\n',
      "core/src/lib.rs": "",
    });
    const g = only(
      resolveStackChecks(dir, ["core/src/lib.rs"], { onPath: all }),
    );
    expect(g.cwd).toBe("core");
    expect(
      g.steps.map((s) => (s.kind === "argv" ? s.argv.join(" ") : "")),
    ).toEqual([
      "cargo test --offline -p my-core",
      "cargo check --offline -p my-core",
    ]);
  });

  it("maven: names the convention test classes", async () => {
    const dir = await repo({
      "pom.xml": "<project/>",
      "src/main/java/com/x/Foo.java": "",
      "src/test/java/com/x/FooTest.java": "",
    });
    const g = only(
      resolveStackChecks(dir, ["src/main/java/com/x/Foo.java"], {
        onPath: all,
      }),
    );
    expect(g.stack).toBe("junit-maven");
    expect(g.steps[0]).toMatchObject({
      argv: [
        "mvn",
        "-q",
        "-Dtest=FooTest",
        "-Dsurefire.failIfNoSpecifiedTests=false",
        "test",
      ],
    });
  });

  it("gradle: prefers ./gradlew and passes --tests per class", async () => {
    const dir = await repo({
      gradlew: "#!/bin/sh\n",
      "settings.gradle": "",
      "app/build.gradle.kts": "",
      "app/src/main/kotlin/Bar.kt": "",
      "app/src/test/kotlin/BarTest.kt": "",
    });
    const g = only(
      resolveStackChecks(dir, ["app/src/main/kotlin/Bar.kt"], { onPath: none }),
    );
    expect(g.stack).toBe("junit-gradle");
    expect(g.cwd).toBe("app");
    expect(g.steps[0]).toMatchObject({
      argv: [join(dir, "gradlew"), "test", "--tests", "BarTest"],
    });
  });

  it("dotnet: filters the solution to the convention test classes", async () => {
    const dir = await repo({
      "App.sln": "",
      "src/App/App.csproj": "",
      "src/App/Billing.cs": "",
      "tests/App.Tests/App.Tests.csproj": "",
      "tests/App.Tests/BillingTests.cs": "",
    });
    const g = only(
      resolveStackChecks(dir, ["src/App/Billing.cs"], { onPath: all }),
    );
    expect(g.steps[0]).toMatchObject({
      argv: [
        "dotnet",
        "test",
        "App.sln",
        "--filter",
        "FullyQualifiedName~BillingTests",
      ],
    });
  });

  it("rspec and phpunit: spec and Test files by convention", async () => {
    const dir = await repo({
      "rb/Gemfile": "",
      "rb/lib/user.rb": "",
      "rb/spec/user_spec.rb": "",
      "php/composer.json": "{}",
      "php/phpunit.xml": "",
      "php/src/Cart.php": "",
      "php/tests/CartTest.php": "",
    });
    const groups = resolveStackChecks(
      dir,
      ["rb/lib/user.rb", "php/src/Cart.php"],
      {
        onPath: (bin) => bin !== "bundle",
      },
    );
    const [php, rb] = groups;
    expect(php?.steps[0]).toMatchObject({
      argv: ["phpunit", "--filter", "(CartTest)"],
    });
    expect(rb?.steps[0]).toMatchObject({
      argv: ["rspec", "spec/user_spec.rb"],
    });
  });

  it("terraform: validates only initialised dirs; hadolint on changed Dockerfiles", async () => {
    const dir = await repo({
      "infra/main.tf": "",
      "infra/.terraform/x": "",
      "raw/main.tf": "",
      Dockerfile: "FROM scratch\n",
    });
    const groups = resolveStackChecks(
      dir,
      ["infra/main.tf", "raw/main.tf", "Dockerfile", "README.md"],
      { onPath: all },
    );
    expect(groups.map((g) => [g.stack, g.cwd])).toEqual([
      ["hadolint", ""],
      ["terraform", "infra"],
      ["terraform", "raw"],
    ]);
    expect(groups[0]!.steps[0]).toMatchObject({
      argv: ["hadolint", "Dockerfile"],
    });
    expect(groups[1]!.steps[0]).toMatchObject({
      argv: ["terraform", "validate", "-no-color"],
    });
    expect(groups[2]!.skipped).toEqual([
      {
        name: "terraform validate",
        reason: "not initialised (run terraform init)",
      },
    ]);
  });

  it("a file no manifest claims is reported, not dropped", async () => {
    const dir = await repo({ "main.go": "" });
    const g = only(resolveStackChecks(dir, ["main.go"], { onPath: all }));
    expect(g.steps).toEqual([]);
    expect(g.skipped[0]?.reason).toContain("no go.mod");
  });

  it("the injected runner sees every step (no toolchain needed)", async () => {
    const dir = await repo({
      "go.mod": "module x\n",
      "a.go": "",
      "a_test.go": "",
    });
    const g = only(resolveStackChecks(dir, ["a.go"], { onPath: all }));
    const seen: string[] = [];
    const run: VerifyRunner = async (_cwd, step) => {
      seen.push(step.name);
      return step.name === "go vet"
        ? { ok: false, output: "vet: a.go:1: error something" }
        : { ok: true, output: "" };
    };
    const results = await runCheckSteps(dir, g.steps, run);
    expect(seen).toEqual(["test (go)", "go vet"]);
    expect(results.map((r) => r.status)).toEqual(["passed", "failed"]);
  });
});

/**
 * Scoped proof for non-JS stacks (M-108 C5).
 *
 * The receipt's package checks only scope vitest, jest and bun. A change to
 * Python, Go, Rust, Java/Kotlin, C#, Ruby, PHP, Terraform or a Dockerfile
 * gets its own group here: the project that owns it (found from its
 * manifest), a test step narrowed to the tests it reaches, and the static
 * checks the repo already uses. A tool that is not on PATH is never
 * installed: its check is returned as skipped, with the reason.
 */

import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { commandOnPath } from "./verify.js";
import type { VerifyStep } from "./types.js";
import type { TestRunnerId } from "./scoped.js";

export type StackId = Exclude<TestRunnerId, "vitest" | "jest" | "bun">;

export type SkippedCheck = { readonly name: string; readonly reason: string };

/** One project a change reaches, with the checks to run in it. */
export type StackGroup = {
  readonly stack: StackId | "terraform" | "hadolint";
  /** Repo-relative directory the steps run in; `""` is the root. */
  readonly cwd: string;
  readonly steps: readonly VerifyStep[];
  /** Checks that apply but cannot run here, never hidden (C5). */
  readonly skipped: readonly SkippedCheck[];
  /** Repo-relative changed files this group covers. */
  readonly files: readonly string[];
  /** Repo-relative test files the scoped run names. */
  readonly tests: readonly string[];
  /** `scoped`: tests or packages named; `module`: the whole project suite. */
  readonly testMode: "scoped" | "module" | "none";
};

export type StackOptions = {
  /** Injected in tests so no toolchain has to be installed. */
  readonly onPath?: (bin: string) => boolean;
};

/** Directories never searched for tests. */
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "target",
  "build",
  "bin",
  "obj",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  ".terraform",
  ".gradle",
]);
/** Entries visited per test search, so a huge tree cannot stall the stop hook. */
const SEARCH_CAP = 20_000;

/** Every file under `dir` whose basename is in `names` (project-relative). */
function findByName(dir: string, names: ReadonlySet<string>): string[] {
  if (names.size === 0) return [];
  const found: string[] = [];
  const stack = [dir];
  let seen = 0;
  while (stack.length > 0 && seen < SEARCH_CAP) {
    const current = stack.pop()!;
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue; // unreadable folder: nothing to find there
    }
    for (const entry of entries) {
      seen += 1;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
      } else if (names.has(entry.name)) {
        found.push(relative(dir, full).replaceAll("\\", "/"));
      }
    }
  }
  return found.sort();
}

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** Nearest directory at or above `start` (inside `root`) for which `hit` is true. */
function nearest(
  root: string,
  start: string,
  hit: (dir: string) => boolean,
): string | null {
  let dir = resolve(start);
  for (;;) {
    if (!dir.startsWith(root)) return null;
    if (hit(dir)) return dir;
    if (dir === root) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const has =
  (...names: string[]) =>
  (dir: string): boolean =>
    names.some((name) => existsSync(join(dir, name)));

const hasExt = (ext: string) => (dir: string) => {
  try {
    return readdirSync(dir).some((name) => name.endsWith(ext));
  } catch {
    return false;
  }
};

const isDockerfile = (path: string): boolean =>
  /(^|\/)(Dockerfile(\.[^/]+)?|[^/]+\.Dockerfile)$/.test(path);

type Locator = {
  readonly stack: StackGroup["stack"];
  readonly matches: (path: string) => boolean;
  /** Project directory that owns a file, or null when no manifest says so. */
  readonly project: (root: string, abs: string) => string | null;
  readonly noProject: string;
};

const LOCATORS: readonly Locator[] = [
  {
    stack: "pytest",
    matches: (p) => /\.pyi?$/.test(p),
    project: (root, abs) =>
      nearest(
        root,
        dirname(abs),
        has(
          "pytest.ini",
          "pyproject.toml",
          "setup.cfg",
          "tox.ini",
          "conftest.py",
          "setup.py",
        ),
      ),
    noProject: "no pyproject.toml, pytest.ini or conftest.py above it",
  },
  {
    stack: "go",
    matches: (p) => p.endsWith(".go"),
    project: (root, abs) => nearest(root, dirname(abs), has("go.mod")),
    noProject: "no go.mod above it",
  },
  {
    stack: "cargo",
    matches: (p) => p.endsWith(".rs"),
    project: (root, abs) =>
      nearest(root, dirname(abs), (dir) =>
        /^\[package\]/m.test(read(join(dir, "Cargo.toml"))),
      ),
    noProject: "no Cargo.toml [package] above it",
  },
  {
    stack: "junit-gradle",
    matches: (p) => /\.(java|kt)$/.test(p),
    project: (root, abs) => {
      const dir = nearest(
        root,
        dirname(abs),
        has("pom.xml", "build.gradle", "build.gradle.kts"),
      );
      return dir && !existsSync(join(dir, "pom.xml")) ? dir : null;
    },
    noProject: "",
  },
  {
    stack: "junit-maven",
    matches: (p) => /\.(java|kt)$/.test(p),
    project: (root, abs) => nearest(root, dirname(abs), has("pom.xml")),
    noProject: "no pom.xml or build.gradle above it",
  },
  {
    stack: "dotnet",
    matches: (p) => p.endsWith(".cs"),
    project: (root, abs) =>
      nearest(root, dirname(abs), hasExt(".sln")) ??
      nearest(root, dirname(abs), hasExt(".csproj")),
    noProject: "no .sln or .csproj above it",
  },
  {
    stack: "rspec",
    matches: (p) => p.endsWith(".rb"),
    project: (root, abs) =>
      nearest(
        root,
        dirname(abs),
        (dir) =>
          existsSync(join(dir, "Gemfile")) && existsSync(join(dir, "spec")),
      ),
    noProject: "no Gemfile with a spec/ folder above it",
  },
  {
    stack: "phpunit",
    matches: (p) => p.endsWith(".php"),
    project: (root, abs) =>
      nearest(
        root,
        dirname(abs),
        (dir) =>
          existsSync(join(dir, "composer.json")) &&
          has("phpunit.xml", "phpunit.xml.dist")(dir),
      ),
    noProject: "no composer.json with phpunit.xml above it",
  },
  {
    stack: "terraform",
    matches: (p) => p.endsWith(".tf"),
    project: (_root, abs) => dirname(abs),
    noProject: "",
  },
  {
    stack: "hadolint",
    matches: isDockerfile,
    project: (root) => root,
    noProject: "",
  },
];

const stem = (path: string): string => basename(path, extname(path));

/** Test basenames a source file maps to, by each stack's naming convention. */
function testNamesFor(stack: StackGroup["stack"], path: string): string[] {
  const name = stem(path);
  const ext = extname(path);
  switch (stack) {
    case "pytest":
      return /^test_|_test$/.test(name)
        ? [basename(path)]
        : [`test_${name}.py`, `${name}_test.py`];
    case "junit-maven":
    case "junit-gradle":
      return /(Test|Tests|IT)$/.test(name)
        ? [basename(path)]
        : [`${name}Test${ext}`, `${name}Tests${ext}`];
    case "dotnet":
      return /Tests?$/.test(name)
        ? [basename(path)]
        : [`${name}Tests.cs`, `${name}Test.cs`];
    case "rspec":
      return name.endsWith("_spec") ? [basename(path)] : [`${name}_spec.rb`];
    case "phpunit":
      return name.endsWith("Test") ? [basename(path)] : [`${name}Test.php`];
    default:
      return [];
  }
}

/** Python static checks only when the repo configures them. */
function pythonConfig(dir: string): { ruff: boolean; mypy: boolean } {
  const pyproject = read(join(dir, "pyproject.toml"));
  const setupCfg = read(join(dir, "setup.cfg"));
  return {
    ruff:
      /^\[tool\.ruff/m.test(pyproject) || has("ruff.toml", ".ruff.toml")(dir),
    mypy:
      /^\[tool\.mypy/m.test(pyproject) ||
      /^\[mypy/m.test(setupCfg) ||
      has("mypy.ini", ".mypy.ini")(dir),
  };
}

function firstOnPath(
  bins: readonly string[],
  onPath: (bin: string) => boolean,
): string | null {
  return bins.find((bin) => onPath(bin)) ?? null;
}

/** Wrapper script at or above `dir` (`./gradlew`, `./mvnw`), absolute. */
function wrapper(root: string, dir: string, name: string): string | null {
  const found = nearest(root, dir, has(name));
  return found ? join(found, name) : null;
}

type Build = {
  steps: VerifyStep[];
  skipped: SkippedCheck[];
  tests: string[];
  testMode: StackGroup["testMode"];
};

function buildGroup(
  root: string,
  stack: StackGroup["stack"],
  dir: string,
  files: readonly string[],
  onPath: (bin: string) => boolean,
): Build {
  const out: Build = { steps: [], skipped: [], tests: [], testMode: "none" };
  const rel = (file: string) =>
    relative(dir, join(root, file)).replaceAll("\\", "/");
  const local = files.map(rel);
  const need = (name: string, bins: readonly string[]): string | null => {
    const bin = firstOnPath(bins, onPath);
    if (!bin) out.skipped.push({ name, reason: `${bins[0]} not on PATH` });
    return bin;
  };
  // shortcut: tests come from file-name conventions, not the import graph
  // (non-TS parsers land in M-106); upgrade to graph test_impact once they do.
  const conventionTests = (): string[] => {
    const names = new Set(files.flatMap((f) => testNamesFor(stack, f)));
    return findByName(dir, names);
  };
  const testStep = (argv: string[], tests: string[]) => {
    out.steps.push({
      name: `test (${stack})`,
      kind: "argv",
      argv: argv as [string, ...string[]],
    });
    out.tests = tests.map((t) =>
      relative(root, join(dir, t)).replaceAll("\\", "/"),
    );
    out.testMode = tests.length > 0 ? "scoped" : "module";
  };

  switch (stack) {
    case "pytest": {
      const py = need("test (pytest)", ["python3", "python"]);
      if (py) {
        const tests = conventionTests();
        testStep([py, "-m", "pytest", "-q", ...tests], tests);
      }
      const config = pythonConfig(dir);
      const sources = local.filter(
        (f) => f.endsWith(".py") || f.endsWith(".pyi"),
      );
      if (config.ruff && need("ruff", ["ruff"])) {
        out.steps.push({
          name: "ruff",
          kind: "argv",
          argv: ["ruff", "check", ...sources],
        });
      }
      if (config.mypy && need("mypy", ["mypy"])) {
        out.steps.push({
          name: "mypy",
          kind: "argv",
          argv: ["mypy", ...sources],
        });
      }
      break;
    }
    case "go": {
      if (!need("test (go)", ["go"])) {
        out.skipped.push({ name: "go vet", reason: "go not on PATH" });
        break;
      }
      const pkgs = [...new Set(local.map((f) => dirname(f)))].sort();
      const pkgArgs = pkgs.map((p) => (p === "." ? "." : `./${p}`));
      const tested = pkgs.filter((p) => hasExt("_test.go")(join(dir, p)));
      if (tested.length > 0) {
        const tests = tested.flatMap((p) =>
          readdirSync(join(dir, p))
            .filter((n) => n.endsWith("_test.go"))
            .map((n) => (p === "." ? n : `${p}/${n}`)),
        );
        out.steps.push({
          name: "test (go)",
          kind: "argv",
          argv: [
            "go",
            "test",
            ...tested.map((p) => (p === "." ? "." : `./${p}`)),
          ],
        });
        out.tests = tests.map((t) =>
          relative(root, join(dir, t)).replaceAll("\\", "/"),
        );
        out.testMode = "scoped";
      } else {
        testStep(["go", "test", "./..."], []);
      }
      out.steps.push({
        name: "go vet",
        kind: "argv",
        argv: ["go", "vet", ...pkgArgs],
      });
      break;
    }
    case "cargo": {
      const crate = /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(
        read(join(dir, "Cargo.toml")),
      )?.[1];
      if (!need("test (cargo)", ["cargo"])) {
        out.skipped.push({ name: "cargo check", reason: "cargo not on PATH" });
        break;
      }
      const pick = crate ? ["-p", crate] : [];
      // Rust tests live inside the crate, so the crate is the scope.
      out.steps.push({
        name: "test (cargo)",
        kind: "argv",
        argv: ["cargo", "test", "--offline", ...pick],
      });
      out.testMode = crate ? "scoped" : "module";
      out.steps.push({
        name: "cargo check",
        kind: "argv",
        argv: ["cargo", "check", "--offline", ...pick],
      });
      break;
    }
    case "junit-maven": {
      const mvn =
        wrapper(root, dir, "mvnw") ?? need("test (junit-maven)", ["mvn"]);
      if (!mvn) break;
      const tests = conventionTests();
      const classes = [...new Set(tests.map(stem))];
      testStep(
        classes.length > 0
          ? [
              mvn,
              "-q",
              `-Dtest=${classes.join(",")}`,
              "-Dsurefire.failIfNoSpecifiedTests=false",
              "test",
            ]
          : [mvn, "-q", "test"],
        tests,
      );
      break;
    }
    case "junit-gradle": {
      const gradle =
        wrapper(root, dir, "gradlew") ??
        need("test (junit-gradle)", ["gradle"]);
      if (!gradle) break;
      const tests = conventionTests();
      const classes = [...new Set(tests.map(stem))];
      testStep(
        [gradle, "test", ...classes.flatMap((c) => ["--tests", c])],
        tests,
      );
      break;
    }
    case "dotnet": {
      if (!need("test (dotnet)", ["dotnet"])) break;
      const target =
        readdirSync(dir).find((n) => n.endsWith(".sln")) ??
        readdirSync(dir).find((n) => n.endsWith(".csproj"))!;
      const tests = conventionTests();
      const classes = [...new Set(tests.map(stem))];
      testStep(
        classes.length > 0
          ? [
              "dotnet",
              "test",
              target,
              "--filter",
              classes.map((c) => `FullyQualifiedName~${c}`).join("|"),
            ]
          : ["dotnet", "test", target],
        tests,
      );
      break;
    }
    case "rspec": {
      const bundle = onPath("bundle");
      if (!bundle && !need("test (rspec)", ["rspec"])) break;
      const tests = conventionTests();
      testStep(
        [...(bundle ? ["bundle", "exec", "rspec"] : ["rspec"]), ...tests],
        tests,
      );
      break;
    }
    case "phpunit": {
      const vendored = join(dir, "vendor", "bin", "phpunit");
      const bin = existsSync(vendored)
        ? vendored
        : need("test (phpunit)", ["phpunit"]);
      if (!bin) break;
      const tests = conventionTests();
      const classes = [...new Set(tests.map(stem))];
      testStep(
        classes.length > 0
          ? [bin, "--filter", `(${classes.join("|")})`]
          : [bin],
        tests,
      );
      break;
    }
    case "terraform": {
      if (!need("terraform validate", ["terraform"])) break;
      // validate needs providers; `terraform init` would download them.
      if (!existsSync(join(dir, ".terraform"))) {
        out.skipped.push({
          name: "terraform validate",
          reason: "not initialised (run terraform init)",
        });
        break;
      }
      out.steps.push({
        name: "terraform validate",
        kind: "argv",
        argv: ["terraform", "validate", "-no-color"],
      });
      break;
    }
    case "hadolint": {
      if (!need("hadolint", ["hadolint"])) break;
      out.steps.push({
        name: "hadolint",
        kind: "argv",
        argv: ["hadolint", ...local],
      });
      break;
    }
  }
  return out;
}

/**
 * The stack groups a set of changed (repo-relative) paths reaches. Deleted
 * files still place their project; files no manifest claims come back as a
 * skipped group so the receipt can say why nothing ran.
 */
export function resolveStackChecks(
  repoRoot: string,
  changed: readonly string[],
  options: StackOptions = {},
): StackGroup[] {
  const root = resolve(repoRoot);
  const onPath = options.onPath ?? ((bin: string) => commandOnPath(bin));
  const groups = new Map<
    string,
    { stack: StackGroup["stack"]; dir: string; files: string[] }
  >();
  const orphans = new Map<string, string[]>();
  for (const path of changed) {
    const candidates = LOCATORS.filter((l) => l.matches(path));
    if (candidates.length === 0) continue;
    const abs = join(root, path);
    let placed = false;
    for (const locator of candidates) {
      const dir = locator.project(root, abs);
      if (!dir) continue;
      const key = `${locator.stack}\0${dir}`;
      const group = groups.get(key) ?? { stack: locator.stack, dir, files: [] };
      group.files.push(path);
      groups.set(key, group);
      placed = true;
      break;
    }
    if (!placed) {
      const reason = candidates.at(-1)!.noProject;
      orphans.set(reason, [...(orphans.get(reason) ?? []), path]);
    }
  }
  const out: StackGroup[] = [];
  for (const group of groups.values()) {
    const built = buildGroup(root, group.stack, group.dir, group.files, onPath);
    out.push({
      stack: group.stack,
      cwd: relative(root, group.dir).replaceAll("\\", "/"),
      files: group.files,
      ...built,
    });
  }
  for (const [reason, files] of orphans) {
    out.push({
      stack: LOCATORS.find((l) => l.matches(files[0]!))!.stack as StackId,
      cwd: "",
      steps: [],
      skipped: [{ name: "test", reason: `${files[0]}: ${reason}` }],
      files,
      tests: [],
      testMode: "none",
    });
  }
  return out.sort(
    (a, b) => a.cwd.localeCompare(b.cwd) || a.stack.localeCompare(b.stack),
  );
}

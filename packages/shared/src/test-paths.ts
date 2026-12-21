/**
 * Whether a repository path is test code.
 *
 * Five diverging implementations existed across `impact`, `repository-map`,
 * `intelligence/health`, `intelligence/explorer` and `intelligence/semantic`.
 * They disagreed on directory conventions and file extensions, so the same file
 * counted as a test on one screen and as production code on another
 * (M-051 Phase 3, task 3.7).
 *
 * This is the union of what those implementations recognised.
 */

/** Directory segments that mark everything beneath them as test code. */
const TEST_DIRECTORY = /(^|\/)(__tests__|__mocks__|tests?|e2e|spec|specs)\//i;

/** `foo.test.ts`, `foo.spec.tsx`, `foo.test.mts` and friends. */
const TEST_FILENAME = /\.(test|spec)\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

/** Test files of the tree-sitter languages (M-106). */
const TEST_FILENAME_OTHER_LANGUAGES =
  /(^|\/)(test_[^/]+\.py|conftest\.py|[^/]+_test\.(py|go|rb)|[^/]+_spec\.rb)$/i;

/** `FooTest.java`, `FooTests.cs`: a capital T, so `Contest.java` is not one. */
const TEST_CLASS_FILENAME = /(^|\/)[^/]+Tests?\.(java|kt|cs|php)$/;

/** .NET test projects: `MyApp.Tests/`, `MyApp.UnitTests/`. */
const TEST_PROJECT_DIRECTORY = /(^|\/)[^/]+\.(Unit|Integration)?Tests\//;

export function isTestPath(path: string): boolean {
  if (!path) return false;
  const normalized = path.replace(/\\/g, "/");
  return (
    TEST_DIRECTORY.test(normalized) ||
    TEST_FILENAME.test(normalized) ||
    TEST_PROJECT_DIRECTORY.test(normalized) ||
    TEST_FILENAME_OTHER_LANGUAGES.test(normalized) ||
    TEST_CLASS_FILENAME.test(normalized)
  );
}

/** Test data checked into the repo: not part of the code it describes. */
const FIXTURE_DIRECTORY =
  /(^|\/)(fixtures?|__fixtures__|testdata|test-data)\//i;

export function isFixturePath(path: string): boolean {
  return FIXTURE_DIRECTORY.test(path.replace(/\\/g, "/"));
}

/** A TypeScript declaration file — contributes types, not runtime behaviour. */
export function isTypeDeclarationPath(path: string): boolean {
  return /\.d\.[cm]?ts$/i.test(path);
}

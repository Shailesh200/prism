/**
 * Command names for `prism completions`. Kept beside COMMANDS so the
 * completions module never imports `commands.ts` (that cycle made the
 * CLI graph report commands.ts ↔ completions.ts).
 *
 * `boundaries.test.ts` asserts this list matches COMMANDS, so a new
 * command that forgets to land here fails the suite.
 */
export const CLI_COMMAND_NAMES = [
  "start",
  "install",
  "uninstall",
  "upgrade",
  "doctor",
  "strength",
  "stats",
  "tools",
  "bench",
  "data",
  "index",
  "graph",
  "completions",
  "overview",
  "explain",
  "explore",
  "packages",
  "prepare",
  "blast",
  "review",
  "safe-delete",
  "rename",
  "test-impact",
  "deps",
  "cycles",
  "symbol",
  "refs",
  "route",
  "agents-md",
  "findings",
  "receipts",
  "review-comments",
  "lens",
  "setup",
  "handoff",
  "guideline",
  "habit",
  "mode",
  "remember",
  "forget",
  "memories",
] as const;

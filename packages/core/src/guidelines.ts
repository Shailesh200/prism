/**
 * Repo guidelines for one mode (M-103 C2), for surfaces that hold a root but
 * no open workspace (the MCP `present` step). Needs no index.
 */

import {
  detectGuidelineHost,
  guidelineEntries,
  guidelinesForMode,
  type GuidelineDigest,
  type GuidelineHost,
} from "@repo-prism/intelligence";
import type { GuidelineMode } from "@repo-prism/shared";

export type GuidelinesInput = {
  readonly mode?: GuidelineMode;
  readonly host?: GuidelineHost;
  /** Token budget for this mode (default 600). */
  readonly budgetTokens?: number;
  readonly env?: NodeJS.ProcessEnv;
};

export function repoGuidelines(
  rootPath: string,
  input: GuidelinesInput = {},
): GuidelineDigest {
  const env = input.env ?? process.env;
  const host = input.host ?? detectGuidelineHost(env);
  return guidelinesForMode(
    guidelineEntries(rootPath, { host, env }),
    input.mode ?? "review",
    input.budgetTokens,
  );
}

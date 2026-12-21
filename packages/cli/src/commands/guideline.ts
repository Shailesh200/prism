/**
 * `prism guideline` (M-103 C2): the owner's own repo guidelines, saved in
 * `~/.prism/workspaces/<key>/guidelines.json`. Modes and reviews read them
 * through Core with the ones Prism finds in the repo.
 *
 *   prism guideline list
 *   prism guideline add "<text>" [--path <file>] [--mode dev|qa|architect|review]…
 *   prism guideline remove <number>
 */

import {
  addManualGuideline,
  manualGuidelinesPath,
  readManualGuidelines,
  readSetupGuidance,
  removeManualGuideline,
} from "@repo-prism/core";
import {
  err,
  GUIDELINE_MODES,
  ok,
  PrismErrorCode,
  prismError,
  type GuidelineItem,
  type GuidelineMode,
} from "@repo-prism/shared";
import { renderHeading } from "../output.js";
import type { CommandHandler } from "../runtime.js";

const USAGE =
  'Usage: prism guideline list | add "<text>" [--path <file>] [--mode dev|qa|architect|review]… | remove <number>';

const usage = (message = USAGE) =>
  err(prismError(PrismErrorCode.VALIDATION, message));

function describe(item: GuidelineItem): string {
  const what = [item.text, item.path ? `(${item.path})` : ""]
    .filter(Boolean)
    .join(" ");
  return `${what}${item.modes && item.modes.length > 0 ? ` [${item.modes.join(", ")}]` : ""}`;
}

export const guidelineCommand: CommandHandler = async (context) => {
  const root = context.workspace.path;
  const [action = "list", ...rest] = context.args.positionals;

  if (action === "list") {
    const saved = readManualGuidelines(root);
    const setup = readSetupGuidance(root);
    return ok({
      data: {
        path: manualGuidelinesPath(root),
        saved,
        setup: setup.guidelines,
        problems: setup.problems,
      },
      human: ({ color }) =>
        [
          renderHeading(`Guidelines (${saved.length})`, color),
          "",
          ...(saved.length === 0
            ? [
                'None saved. Add one: prism guideline add "Every handler validates its input"',
              ]
            : saved.map((item, i) => `${i + 1}. ${describe(item)}`)),
          ...(setup.guidelines.length > 0
            ? [
                "",
                "From prism.setup.json:",
                ...setup.guidelines.map((item) => `- ${describe(item)}`),
              ]
            : []),
          ...setup.problems.map((problem) => `! ${problem}`),
          "",
          `Stored in ${manualGuidelinesPath(root)}. Prism also reads CONTRIBUTING, ADRs, agent rule files and lint configs.`,
        ].join("\n"),
    });
  }

  if (action === "add") {
    const text = rest.join(" ").trim();
    const path = context.args.option("path");
    const modes = context.args
      .values("mode")
      .flatMap((value) => value.split(","))
      .map((value) => value.trim())
      .filter(Boolean);
    const unknown = modes.filter(
      (mode) => !(GUIDELINE_MODES as readonly string[]).includes(mode),
    );
    if (unknown.length > 0) {
      return usage(
        `Unknown mode ${unknown.join(", ")}. Modes: ${GUIDELINE_MODES.join(", ")}.`,
      );
    }
    if (!text && !path)
      return usage("prism guideline add needs text or --path.");
    const item: GuidelineItem = {
      ...(text ? { text } : {}),
      ...(path ? { path } : {}),
      ...(modes.length > 0 ? { modes: modes as GuidelineMode[] } : {}),
    };
    const saved = addManualGuideline(root, item);
    return ok({
      data: { path: manualGuidelinesPath(root), saved },
      human: () => `Saved guideline ${saved.length}: ${describe(item)}`,
    });
  }

  if (action === "remove") {
    const position = Number(rest[0]);
    try {
      const saved = removeManualGuideline(root, position);
      return ok({
        data: { path: manualGuidelinesPath(root), saved },
        human: () => `Removed guideline ${position}.`,
      });
    } catch (error) {
      return usage(error instanceof Error ? error.message : String(error));
    }
  }

  return usage();
};

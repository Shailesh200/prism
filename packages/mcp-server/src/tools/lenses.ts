import { z } from "zod";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { err, ok, PrismErrorCode, prismError } from "@repo-prism/shared";
import {
  addGuideline,
  sessionMode,
  setSessionMode,
} from "@repo-prism/shared/session-file";
import {
  readLensStore,
  recordLensReviews,
} from "@repo-prism/shared/lens-store";
import { briefsFor, evidenceFor } from "../safety/lenses.js";
import { defineTool } from "../tool-registry.js";

const VerdictSchema = z.object({
  lens: z.string(),
  verdict: z.enum(["pass", "concern", "fail"]),
  reasoning: z.string().optional(),
  failedChecks: z.array(z.string()).optional(),
  sequential: z.boolean().optional(),
});

export const reviewWith = defineTool({
  name: "review_with",
  title: "Review with lenses",
  description:
    "Review a task or the current change through a lens. Architect, QA, and Dev are the defaults; the owner can add their own. Omit lenses and Prism picks one from the task: a plan, a new feature, or a pull request uses Architect; finding bugs uses QA; a daily fix uses Dev. Naming a lens uses that one, including a custom lens. action=brief returns that lens's procedure, checklist, memory, and evidence for you to follow. action=record stores the verdict. action=mode sets the session's sticky mode (dev, qa, architect, or off; `/prism-dev` and friends), with `guideline` as a one-off rule for the session; no mode shows the current one. action=guideline saves `guideline` (text or a repo path) as a repo guideline (`/prism-guideline`). Prism does not call a model.",
  inputSchema: {
    action: z
      .enum(["brief", "record", "mode", "guideline"])
      .optional()
      .describe("Default brief."),
    mode: z
      .enum(["dev", "qa", "architect", "off"])
      .optional()
      .describe("For action=mode."),
    guideline: z
      .string()
      .optional()
      .describe(
        "action=mode: a rule for this session. action=guideline: the text or repo path to save.",
      ),
    sessionId: z
      .string()
      .optional()
      .describe(
        "For action=mode: the host session id when known; else the session active last here.",
      ),
    lenses: z
      .array(z.string())
      .optional()
      .describe(
        'Lens ids, e.g. ["architect", "qa"]. Omit and Prism picks the one lens this task calls for.',
      ),
    task: z
      .string()
      .optional()
      .describe("What is being reviewed. Defaults to the current change."),
    verdicts: z
      .array(VerdictSchema)
      .optional()
      .describe("Verdicts from the subagents. Required for action=record."),
  },
  async call({ workspace, env }, args) {
    const root = workspace.rootPath;
    if (args.action === "mode") {
      if (!args.mode) {
        const current = sessionMode(root, args.sessionId, env);
        return ok({ mode: current?.mode ?? "off", ...current });
      }
      const set = setSessionMode(
        root,
        args.mode,
        args.guideline,
        args.sessionId,
        env,
      );
      return ok({
        mode: args.mode,
        sessionId: set.sessionId,
        ...(args.guideline?.trim() && args.mode !== "off"
          ? { guideline: args.guideline.trim() }
          : {}),
      });
    }
    if (args.action === "guideline") {
      const text = args.guideline?.trim() ?? "";
      if (!text)
        return err(
          prismError(
            PrismErrorCode.VALIDATION,
            "guideline needs text or a path.",
          ),
        );
      // A repo file is saved by path, so the rule follows the file.
      const isPath = !/\s/.test(text) && existsSync(resolve(root, text));
      const saved = addGuideline(root, isPath ? { path: text } : { text }, env);
      return ok({ ...saved, saved: isPath ? { path: text } : { text } });
    }
    const task = args.task?.trim() || "Review the current uncommitted change.";
    if (args.action !== "record")
      return briefsFor(workspace, args.lenses, task);

    const verdicts = args.verdicts ?? [];
    if (verdicts.length === 0) {
      return ok({
        recorded: [],
        message: "record needs at least one verdict.",
      });
    }
    const store = await readLensStore(workspace.rootPath);
    const recorded = [];
    for (const verdict of verdicts) {
      const lens = store.lenses.find((row) => row.id === verdict.lens);
      if (!lens) continue;
      const evidence = await evidenceFor(workspace, lens.evidence, task);
      recorded.push(
        ...(await recordLensReviews(workspace.rootPath, task, evidence, [
          verdict,
        ])),
      );
    }
    const unknown = verdicts
      .map((row) => row.lens)
      .filter((id) => !store.lenses.some((row) => row.id === id));
    return ok({
      recorded: recorded.map((row) => ({
        id: row.id,
        lens: row.lens,
        verdict: row.verdict,
      })),
      ...(unknown.length > 0 ? { unknownLenses: unknown } : {}),
    });
  },
});

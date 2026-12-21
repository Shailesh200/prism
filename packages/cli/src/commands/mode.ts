/**
 * `prism mode [dev|qa|architect|off] [guideline...]` and
 * `prism guideline <text or path> [--mode <mode>]` (M-102, ADR-0069).
 *
 * The mode is the session's sticky lens; it goes to the session active last
 * in this workspace (or `--session <id>`), and to `default` when none has
 * started. The guideline goes to `~/.prism/workspaces/<key>/guidelines.json`.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { err, ok, PrismErrorCode, prismError } from "@repo-prism/shared";
import {
  addGuideline,
  MODES,
  sessionMode,
  setSessionMode,
  type Mode,
} from "@repo-prism/shared/session-file";
import type { CommandHandler } from "../runtime.js";

export const modeCommand: CommandHandler = async (context) => {
  const [first, ...rest] = context.args.positionals;
  const root = context.workspace.path;
  const session = context.args.option("session");
  if (first === undefined) {
    const current = sessionMode(root, session);
    return ok({
      data: { mode: current?.mode ?? "off", ...current },
      human: () =>
        current
          ? `Mode: ${current.mode}${current.guideline ? ` (guideline: ${current.guideline})` : ""}`
          : "Mode: off (each prompt picks a lens)",
    });
  }
  if (first !== "off" && !(MODES as readonly string[]).includes(first))
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `Mode must be one of ${[...MODES, "off"].join(", ")}.`,
      ),
    );
  const mode = first as Mode | "off";
  const guideline = rest.join(" ").trim();
  const set = setSessionMode(root, mode, guideline || undefined, session);
  return ok({
    data: {
      mode,
      sessionId: set.sessionId,
      ...(guideline && mode !== "off" ? { guideline } : {}),
    },
    human: () =>
      mode === "off"
        ? `Mode off for session ${set.sessionId}.`
        : `Mode ${mode} for session ${set.sessionId}${guideline ? `, guideline: ${guideline}` : ""}.`,
  });
};

export const guidelineCommand: CommandHandler = async (context) => {
  const text = context.args.positionals.join(" ").trim();
  if (!text)
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        'Usage: prism guideline "<text>" | <path> [--mode <dev|qa|architect>]',
      ),
    );
  const modes = context.args.values("mode");
  const bad = modes.filter((m) => !(MODES as readonly string[]).includes(m));
  if (bad.length > 0)
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `Unknown mode ${bad.join(", ")}; use ${MODES.join(", ")}.`,
      ),
    );
  const root = context.workspace.path;
  // A repo file is saved by path, so the rule follows the file.
  const isPath = !/\s/.test(text) && existsSync(resolve(root, text));
  const saved = addGuideline(root, {
    ...(isPath ? { path: text } : { text }),
    ...(modes.length > 0 ? { modes: modes as Mode[] } : {}),
  });
  return ok({
    data: saved,
    human: () =>
      saved.added
        ? `Saved guideline ${isPath ? `(file ${text})` : `"${text}"`}; ${saved.count} in ${saved.path}.`
        : `Already saved; ${saved.count} in ${saved.path}.`,
  });
};

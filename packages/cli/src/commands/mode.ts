/**
 * `prism mode [dev|qa|architect|off] [guideline...]` (M-102, ADR-0069).
 * Saved repo guidelines are `prism guideline` (commands/guideline.ts).
 *
 * The mode is the session's sticky lens; it goes to the session active last
 * in this workspace (or `--session <id>`), and to `default` when none has
 * started.
 */
import { err, ok, PrismErrorCode, prismError } from "@repo-prism/shared";
import {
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

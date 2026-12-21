/**
 * `prism handoff [--session <id>] [--out <path>]` (M-104 D3): write the
 * session's handoff note: changed files, the last verdict and what is
 * unproven, decisions, next steps. Built from Prism's own records; no model.
 * Default path `~/.prism/workspaces/<key>/handoff/<sessionId>.md`; `--out`
 * writes it where you pick (for a teammate). Never inside the repository
 * unless you say so.
 */
import { resolve } from "node:path";
import { writeHandoffNote } from "@repo-prism/core";
import { ok } from "@repo-prism/shared";
import type { CommandHandler } from "../runtime.js";

export const handoffCommand: CommandHandler = async (context) => {
  const out = context.args.option("out");
  const session = context.args.option("session");
  const note = await writeHandoffNote(context.workspace.path, {
    ...(session ? { sessionId: session } : {}),
    ...(out ? { out: resolve(context.cwd, out) } : {}),
  });
  return ok({
    data: note,
    human: () => `${note.markdown}\nWrote ${note.path}`,
  });
};

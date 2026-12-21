/**
 * Handoff notes from the hooks (M-104 D3): the Stop receipt and PreCompact
 * write `~/.prism/workspaces/<key>/handoff/<sessionId>.md`. A note that cannot
 * be written is logged; it never blocks the hook.
 */
import { writeHandoffNote } from "@repo-prism/core";
import { recordEvent } from "@repo-prism/shared/events";

export async function handoffQuietly(
  root: string,
  sessionId: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  try {
    const note = await writeHandoffNote(root, {
      ...(sessionId ? { sessionId } : {}),
      env,
    });
    return note.path;
  } catch (error) {
    recordEvent(
      {
        event: "handoff.write",
        outcome: "degraded",
        reason: error instanceof Error ? error.message : String(error),
        workspace: root,
      },
      { env },
    );
    return null;
  }
}

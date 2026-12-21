/**
 * `prism tools [list|disable|enable] [name…]` (M-105): which MCP tools the
 * server registers. `disable` writes `disabledTools[]` in
 * `~/.prism/config.json`; protected tools (the hooks and instructions name
 * them) cannot be turned off. `list` marks tools this repository has not
 * called in 30 days. Prism never turns a tool off by itself.
 */

import {
  DEFAULT_TOOL_NAMES,
  err,
  ok,
  PROTECTED_TOOL_NAMES,
  PrismErrorCode,
  prismError,
  unusedTools,
} from "@repo-prism/shared";
import { readEventLines } from "@repo-prism/shared/events";
import {
  loadUserConfigSync,
  setDisabledTools,
} from "@repo-prism/shared/user-config";
import type { CommandHandler } from "../runtime.js";

const USAGE = "Usage: prism tools [list | disable <name…> | enable <name…>]";

export type ToolRow = {
  readonly name: string;
  readonly state: "on" | "off";
  readonly protected: boolean;
  readonly unused: boolean;
};

export function toolRows(
  disabled: readonly string[],
  unused: readonly string[],
): ToolRow[] {
  const keep = new Set<string>(PROTECTED_TOOL_NAMES);
  return DEFAULT_TOOL_NAMES.map((name) => ({
    name,
    state:
      disabled.includes(name) && !keep.has(name)
        ? ("off" as const)
        : ("on" as const),
    protected: keep.has(name),
    unused: unused.includes(name),
  }));
}

export const toolsCommand: CommandHandler = async (context) => {
  const [action = "list", ...names] = context.args.positionals;
  const config = loadUserConfigSync();
  if (!config.ok) return config;
  const disabled = config.value.disabledTools ?? [];

  if (action === "list") {
    const unused = unusedTools(
      readEventLines(process.env).lines,
      context.workspace.path,
    );
    const rows = toolRows(disabled, unused);
    return ok({
      data: { tools: rows, unusedTools: unused },
      human: () =>
        [
          ...rows.map(
            (row) =>
              `${row.name.padEnd(22)} ${row.state.padEnd(4)}${row.protected ? " protected" : ""}${row.unused && row.state === "on" ? " unused 30d" : ""}`,
          ),
          ...(unused.length > 0
            ? [
                "",
                `Unused here for 30 days: prism tools disable ${unused.join(" ")}`,
              ]
            : []),
        ].join("\n"),
    });
  }

  if ((action !== "disable" && action !== "enable") || names.length === 0) {
    return err(prismError(PrismErrorCode.VALIDATION, USAGE));
  }
  const known = new Set<string>(DEFAULT_TOOL_NAMES);
  const unknown = names.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `Unknown tool ${unknown.join(", ")}. See prism tools list.`,
      ),
    );
  }
  const guarded = names.filter((name) =>
    (PROTECTED_TOOL_NAMES as readonly string[]).includes(name),
  );
  if (action === "disable" && guarded.length > 0) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `${guarded.join(", ")} stay on: the hooks and instructions use them.`,
      ),
    );
  }
  const next =
    action === "disable"
      ? [...disabled, ...names]
      : disabled.filter((name) => !names.includes(name));
  const written = setDisabledTools(next);
  if (!written.ok) return written;
  return ok({
    data: {
      disabledTools: [...new Set(next)].sort(),
      path: written.value.path,
    },
    human: () =>
      `${action === "disable" ? "Disabled" : "Enabled"} ${names.join(", ")} in ${written.value.path}. Restart the agent to reload its tools.`,
  });
};

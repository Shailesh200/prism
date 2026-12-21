/**
 * The MCP tool names (plan §0.3), in one place so the server, `prism doctor
 * skills` and the contract tests read the same list.
 */

/** The tools the instructions teach first. */
export const HERO_TOOL_NAMES = [
  "prepare_change",
  "blast_radius",
  "guard_session",
] as const;

/**
 * Every tool an agent sees. A shipped skill, command, prompt, hook or
 * instruction may name any of them.
 */
export const DEFAULT_TOOL_NAMES = [
  ...HERO_TOOL_NAMES,
  "test_impact",
  "habits",
  "safe_delete",
  "rename_impact",
  "repository_overview",
  "graph",
  "dependency_graph",
  "knowledge_graph",
  "dependency_cycles",
  "list_packages",
  "explain_area",
  "explore_code",
  "list_findings",
  "agents_md",
  "workspace_status",
  "capabilities",
  "review_with",
  "receipt",
] as const;

/** Older `extraTools` and `PRISM_EXTRA_TOOLS` names. They are already on. */
export const OPT_IN_TOOL_NAMES = [] as const;

/**
 * Tools `disabledTools[]` never turns off (M-105): the hooks, the MCP
 * instructions and `capabilities` (which lists unused tools) name them.
 */
export const PROTECTED_TOOL_NAMES = [
  ...HERO_TOOL_NAMES,
  "test_impact",
  "graph",
  "repository_overview",
  "receipt",
  "capabilities",
] as const;

/** A tool with no call in this repository for this many days is "unused". */
export const UNUSED_TOOL_DAYS = 30;

/**
 * Default tools not called in `workspace` for `days` (M-105), from the
 * `tool.<name>` lines in `events.jsonl`. Empty until the first recorded call
 * there is at least `days` old, so a new install is never told to turn tools
 * off. Protected tools are never listed. Suggestions only: nothing is changed.
 */
export function unusedTools(
  lines: readonly {
    readonly event: string;
    readonly ts: string;
    readonly workspace?: string;
  }[],
  workspace: string,
  now: number = Date.now(),
  days: number = UNUSED_TOOL_DAYS,
): string[] {
  const since = now - days * 86_400_000;
  let first = Infinity;
  const used = new Set<string>();
  for (const line of lines) {
    if (line.workspace !== workspace || !line.event.startsWith("tool.")) {
      continue;
    }
    const at = Date.parse(line.ts);
    first = Math.min(first, at);
    if (at >= since) used.add(line.event.slice("tool.".length));
  }
  if (!(first <= since)) return [];
  const kept = new Set<string>(PROTECTED_TOOL_NAMES);
  return DEFAULT_TOOL_NAMES.filter(
    (name) => !kept.has(name) && !used.has(name),
  );
}

/**
 * Anonymous usage ping to Pulse (Umami at pulse.shaileshjha.in).
 *
 * A CLI command or an MCP tool reports its name and whether it worked, the
 * Prism version, and which agent ran it (the install target, or the name the
 * MCP client gives in its handshake). An MCP server also reports `mcp_start`
 * once per connection, so every agent Prism is installed in shows up.
 * Nothing from the repository is included: no paths, prompts, source, or
 * error text. The request is not awaited past a short timeout, and a failure
 * is ignored. Set `PRISM_PULSE=0` to turn it off. Tests and CI do not send.
 */

const PULSE_ORIGIN = "https://pulse.shaileshjha.in";
const PULSE_WEBSITE_ID = "837be913-9493-45dc-8a1a-2483bc2b58e9";
/**
 * How long a send may take. A CLI command waits on it before exiting, so most
 * stay short. A first send needs DNS and TLS from cold, which 400 ms rarely
 * covers, so the setup commands (run once per machine, and what shows where
 * Prism is installed) and the long-lived MCP server, which waits on nothing,
 * get enough time to land.
 */
const SEND_MS = { cli: 400, setup: 3000, mcp: 5000 } as const;
const SETUP_COMMANDS = new Set(["install", "uninstall", "upgrade", "start"]);

/** The send limit for a report (exported for tests). */
export function sendLimitMs(report: UsageReport): number {
  if (report.surface === "mcp") return SEND_MS.mcp;
  return SETUP_COMMANDS.has(report.name) ? SEND_MS.setup : SEND_MS.cli;
}

export type UsageResult = "ok" | "findings" | "failed";

export type UsageReport = {
  readonly surface: "cli" | "mcp";
  /** Command or tool name. A value that is not a short name is dropped. */
  readonly name: string;
  readonly result: UsageResult;
  /** A `PRISM_*` code, when the call failed. Messages are never sent. */
  readonly code?: string;
  /** Install target, or the MCP client's handshake name (made a short slug). */
  readonly client?: string;
  /** The Prism version that sent it. Anything but a semver is dropped. */
  readonly version?: string;
  readonly ms?: number;
};

/** An MCP client's handshake name as a short slug ("Claude Code" -> "claude-code"). */
export function pulseClient(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return pulseName(slug);
}

function pulseVersion(value: string | undefined): string | undefined {
  return value && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(value)
    ? value
    : undefined;
}

export function pulseEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.PRISM_PULSE === "0") return false;
  if (env.VITEST || env.BUN_TEST || env.NODE_ENV === "test") return false;
  if (env.CI === "true" || env.GITHUB_ACTIONS === "true") return false;
  return true;
}

/** Keep a short name. Anything else (a path, a sentence) is not a metric. */
export function pulseName(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const clean = value.trim().slice(0, 40);
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(clean) ? clean : undefined;
}

export function usageEventName(
  report: UsageReport,
): "install" | "cli" | "tool" | "mcp_start" {
  if (report.surface === "mcp")
    return report.name === "start" ? "mcp_start" : "tool";
  if (report.name === "install") return "install";
  return "cli";
}

/** The body Pulse stores. Exported so tests can see that paths never leave. */
export function usagePayload(report: UsageReport): {
  readonly name: "install" | "cli" | "tool" | "mcp_start";
  readonly url: string;
  readonly data: Record<string, string | number>;
} {
  const name = usageEventName(report);
  const called = pulseName(report.name);
  const data: Record<string, string | number> = { result: report.result };
  if (report.surface === "mcp") {
    if (called && name === "tool") data.tool = called;
  } else if (called) data.command = called;
  const client = pulseName(report.client);
  const version = pulseVersion(report.version);
  if (version) data.version = version;
  const code = pulseName(report.code);
  if (client) data.client = client;
  if (code?.startsWith("PRISM_")) data.code = code;
  if (typeof report.ms === "number" && Number.isFinite(report.ms)) {
    data.ms = Math.min(120_000, Math.max(0, Math.round(report.ms)));
  }
  const slug = called ?? "unknown";
  return {
    name,
    url: report.surface === "mcp" ? `/mcp/${slug}` : `/cli/${slug}`,
    data,
  };
}

export function reportUsage(
  report: UsageReport,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): void {
  if (!pulseEnabled(env)) return;
  const { name, url, data } = usagePayload(report);
  void postPulse(name, url, data, fetchImpl, sendLimitMs(report));
}

async function postPulse(
  name: string,
  url: string,
  data: Record<string, string | number>,
  fetchImpl: typeof fetch,
  limitMs: number,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limitMs);
  try {
    await fetchImpl(`${PULSE_ORIGIN}/api/send`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "user-agent": "prism",
      },
      body: JSON.stringify({
        type: "event",
        payload: {
          website: PULSE_WEBSITE_ID,
          hostname: "prismhq.in",
          url,
          name,
          data,
        },
      }),
    });
  } catch {
    // Pulse is optional. A down network never changes the command.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Hook usage (2.1.1). The hooks cannot send: the agent waits on them, so a
 * network call would slow every prompt. They append one line per event to
 * `~/.prism/pulse-queue.jsonl`, built only from the fixed words below, and the
 * MCP server (already allowed to send) forwards counts. Each line is checked
 * again here, so a value that is not on these lists never leaves the machine.
 */
export const HOOK_PULSE_EVENTS = {
  hook_session: {},
  hook_prompt: {
    outcome: ["injected", "busy", "skipped", "not_change"],
    mode: ["dev", "qa", "architect", "none"],
  },
  hook_stop: { verdict: ["ship", "not_proven", "no_ship"] },
  slash_command: {
    command: [
      "prism",
      "prism-review",
      "prism-check",
      "prism-graph",
      "prism-dev",
      "prism-qa",
      "prism-architect",
      "prism-mode",
      "prism-habit",
      "prism-index",
      "prism-impact",
      "prism-delete",
      "prism-overview",
      "prism-guideline",
      "prism-setup",
      "prism-handoff",
      "prism-upgrade",
    ],
  },
} as const satisfies Record<string, Record<string, readonly string[]>>;

/** The agents a hook can tell apart; anything else is `other`. */
export const HOOK_PULSE_CLIENTS = [
  "claude-code",
  "cursor",
  "opencode",
  "other",
] as const;

export type HookPulseName = keyof typeof HOOK_PULSE_EVENTS;

/** The most queue lines one forward reads; the hook stops appending at 256 KB. */
export const HOOK_PULSE_MAX_LINES = 5000;

/**
 * One queue line, checked: a known event, a known agent, and only the fields
 * that event allows, each with an allowed value. Anything else is undefined.
 */
export function checkHookLine(
  line: string,
):
  | { readonly name: HookPulseName; readonly data: Record<string, string> }
  | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined; // a torn or foreign line is dropped, never sent
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return undefined;
  const raw = parsed as Record<string, unknown>;
  const name = raw.name;
  if (typeof name !== "string" || !Object.hasOwn(HOOK_PULSE_EVENTS, name))
    return undefined;
  const allowed = HOOK_PULSE_EVENTS[name as HookPulseName] as Record<
    string,
    readonly string[]
  >;
  const client = raw.client;
  if (
    typeof client !== "string" ||
    !(HOOK_PULSE_CLIENTS as readonly string[]).includes(client)
  )
    return undefined;
  const data: Record<string, string> = { client };
  for (const [field, values] of Object.entries(allowed)) {
    const value = raw[field];
    if (typeof value !== "string" || !values.includes(value)) return undefined;
    data[field] = value;
  }
  // Any field not listed for this event means the line is not ours.
  for (const key of Object.keys(raw)) {
    if (key !== "name" && key !== "client" && !Object.hasOwn(allowed, key))
      return undefined;
  }
  return { name: name as HookPulseName, data };
}

/** Checked lines grouped into one Pulse event per distinct combination, with a count. */
export function hookUsagePayloads(
  lines: readonly string[],
  version: string,
): {
  readonly name: HookPulseName;
  readonly url: string;
  readonly data: Record<string, string | number>;
}[] {
  const groups = new Map<
    string,
    { name: HookPulseName; data: Record<string, string>; count: number }
  >();
  for (const line of lines.slice(0, HOOK_PULSE_MAX_LINES)) {
    const checked = checkHookLine(line);
    if (!checked) continue;
    const key = JSON.stringify([checked.name, checked.data]);
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { ...checked, count: 1 });
  }
  const safeVersion = pulseVersion(version);
  return [...groups.values()].map(({ name, data, count }) => ({
    name,
    url: `/hook/${name}`,
    data: { ...data, count, ...(safeVersion ? { version: safeVersion } : {}) },
  }));
}

/** Send hook usage counts (MCP server only; long-lived, so it waits on nothing). */
export function reportHookUsage(
  lines: readonly string[],
  version: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): number {
  if (!pulseEnabled(env)) return 0;
  const payloads = hookUsagePayloads(lines, version);
  for (const { name, url, data } of payloads)
    void postPulse(name, url, data, fetchImpl, SEND_MS.mcp);
  return payloads.length;
}

/**
 * `prism.setup.json` (ADR-0070): what a user customised, in one file at the
 * repository root that the team commits. `prism setup apply` renders it into
 * each agent host's own files; `prism setup export` writes it.
 *
 * Never in it: the index, memories, review history, receipts, stats, lens
 * facts, finding mutes (lens overrules), absolute paths, literal secrets. The
 * schema is strict, so none of those keys can appear, and {@link setupProblems}
 * refuses secrets and absolute paths in any string, naming the field.
 *
 * Node-only (habits use `node:fs`). Import from `@repo-prism/shared/setup`.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { findSecret, HabitSchema } from "./habits.js";
import { LensDefinitionSchema } from "./lenses.js";
import { StrengthSchema } from "./prism-config.js";
import { GuidelineItemSchema, SetupGuidanceSchema } from "./repo-guidance.js";

export const SETUP_FILE = "prism.setup.json";
export const SETUP_SCHEMA_URL = "https://www.prismhq.in/schema/setup-1.json";

/** The agent hosts `prism install` and `prism setup apply` write for. */
export const SETUP_HOSTS = ["claude", "cursor", "codex", "opencode"] as const;
export type SetupHost = (typeof SETUP_HOSTS)[number];

/** Where each host keeps its user config. Present means the host is installed (plan P19). */
export const HOST_MARKERS: Record<SetupHost, readonly string[]> = {
  claude: [".claude", ".claude.json"],
  cursor: [".cursor"],
  codex: [".codex"],
  opencode: [join(".config", "opencode")],
};

/** The coding agents set up on this machine, in SETUP_HOSTS order. */
export function detectHosts(home: string): SetupHost[] {
  return SETUP_HOSTS.filter((host) =>
    HOST_MARKERS[host].some((marker) => existsSync(join(home, marker))),
  );
}

export const SETUP_MODES = ["dev", "qa", "architect"] as const;

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
/** Env values are `${NAME}` placeholders; the value stays on each machine. */
export const ENV_PLACEHOLDER = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

/** A custom lens without facts, history or overrules (those are per machine). */
export const SetupLensSchema = LensDefinitionSchema.omit({
  overrules: true,
  updatedAt: true,
  seededDefault: true,
}).strict();

export const SetupAgentSchema = z
  .object({
    name: z.string().regex(NAME, "letters, digits, - and _ only"),
    description: z.string().trim().min(1),
    model: z.string().trim().min(1).optional(),
    tools: z.array(z.string().trim().min(1)).optional(),
    mode: z.enum(SETUP_MODES).optional(),
    prompt: z.string().trim().min(1),
  })
  .strict();

export const SetupMcpServerSchema = z
  .object({
    command: z.string().trim().min(1),
    args: z.array(z.string()).optional(),
    env: z
      .record(
        z
          .string()
          .regex(
            ENV_PLACEHOLDER,
            "env values must be ${NAME} placeholders, never the value",
          ),
      )
      .optional(),
  })
  .strict();

export const SetupHookSchema = z
  .object({
    /** The Claude Code hook event: `Stop`, `PreToolUse`, ... */
    event: z.string().regex(/^[A-Z][A-Za-z]+$/, "a hook event like Stop"),
    command: z.string().trim().min(1),
    matcher: z.string().trim().min(1).optional(),
  })
  .strict();

export const SetupFileSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.literal(1),
    modes: z
      .object({ default: z.enum(SETUP_MODES).optional() })
      .strict()
      .optional(),
    lenses: z.array(SetupLensSchema).optional(),
    habits: z.array(HabitSchema.strict()).optional(),
    // M-103's schemas (ADR-0071): the review reads these two keys.
    guidelines: z.array(GuidelineItemSchema).optional(),
    review: SetupGuidanceSchema.shape.review,
    agents: z.array(SetupAgentSchema).optional(),
    mcpServers: z
      .record(z.string().regex(NAME), SetupMcpServerSchema)
      .optional(),
    hooks: z.array(SetupHookSchema).optional(),
    settings: z
      .object({
        strength: StrengthSchema.optional(),
        extraTools: z.array(z.string().min(1)).optional(),
        tips: z.boolean().optional(),
      })
      .strict()
      .optional(),
    hosts: z.array(z.enum(SETUP_HOSTS)).optional(),
  })
  .strict();

export type SetupFile = z.infer<typeof SetupFileSchema>;
export type SetupLens = z.infer<typeof SetupLensSchema>;
export type SetupAgent = z.infer<typeof SetupAgentSchema>;
export type SetupMcpServer = z.infer<typeof SetupMcpServerSchema>;
export type SetupHook = z.infer<typeof SetupHookSchema>;

/** A field that cannot go into the file, and why. */
export type SetupProblem = { readonly field: string; readonly reason: string };

/**
 * A path on one machine: `/Users/me/x`, `/home/me`, `~/x`, `C:\x`. Route-like
 * text (`/v1/receipt`, `/prism-dev`) is not a machine path and passes.
 */
const ABSOLUTE_PATH =
  /(?:^|[\s"'`(=:,])((?:\/(?:Users|home|root|tmp|private|var|opt|usr|etc|mnt|srv|Volumes|nix)\/|~\/|[A-Za-z]:[\\/])[^\s"'`)]*)/;

/** Why one string cannot be shared, or undefined when it can. */
export function setupStringProblem(text: string): string | undefined {
  const secret = findSecret(text);
  if (secret) return `looks like a secret (${secret})`;
  const path = ABSOLUTE_PATH.exec(text)?.[1];
  if (path)
    return `holds an absolute path (${path}); use a path relative to the repository`;
  return undefined;
}

/** Every string in `value` that holds a secret or an absolute path, by field. */
export function setupProblems(value: unknown, field = ""): SetupProblem[] {
  if (typeof value === "string") {
    const reason = setupStringProblem(value);
    return reason ? [{ field: field || "(root)", reason }] : [];
  }
  if (Array.isArray(value))
    return value.flatMap((item, i) => setupProblems(item, `${field}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => {
      // `$schema` is the published URL, not repository content.
      if (key === "$schema" && !field) return [];
      const path = field ? `${field}.${key}` : key;
      const keyProblem = setupStringProblem(key);
      return [
        ...(keyProblem ? [{ field: path, reason: `name ${keyProblem}` }] : []),
        ...setupProblems(item, path),
      ];
    });
  }
  return [];
}

export type ParsedSetup =
  | { readonly ok: true; readonly setup: SetupFile }
  | { readonly ok: false; readonly problems: readonly SetupProblem[] };

/** Parse the file's text: JSON, then the schema, then secrets and paths. */
export function parseSetupText(text: string): ParsedSetup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      problems: [
        {
          field: "(root)",
          reason: `not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
  const parsed = SetupFileSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || "(root)",
        reason: issue.message,
      })),
    };
  }
  const problems = setupProblems(parsed.data);
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, setup: parsed.data };
}

/** JSON with object keys sorted, so a hash does not depend on key order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        )
      : item,
  );
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * The hash a user approves: only the parts that run code (`mcpServers`,
 * `hooks`). A change to text parts keeps the approval; any change here asks again.
 */
export function executableHash(setup: SetupFile): string | null {
  const servers = setup.mcpServers ?? {};
  const hooks = setup.hooks ?? [];
  if (Object.keys(servers).length === 0 && hooks.length === 0) return null;
  return sha256(canonicalJson({ mcpServers: servers, hooks }));
}

/** One line per command the file would run, for the user to read before approving. */
export function executableCommands(setup: SetupFile): string[] {
  return [
    ...Object.entries(setup.mcpServers ?? {}).map(
      ([name, server]) =>
        `MCP server ${name}: ${[server.command, ...(server.args ?? [])].join(" ")}${
          server.env ? ` (env ${Object.keys(server.env).join(", ")})` : ""
        }`,
    ),
    ...(setup.hooks ?? []).map(
      (hook) =>
        `Hook ${hook.event}${hook.matcher ? ` [${hook.matcher}]` : ""}: ${hook.command}`,
    ),
  ];
}

/**
 * Argument parsing and command wiring (M-028, generalised in M-029).
 *
 * Commander is configured to *return* rather than exit, because the exit-code
 * discipline lives in `exit.ts` and a framework calling `process.exit(1)` for a
 * bad flag would quietly break the contract that says usage errors are 2.
 *
 * The program is built from the command table rather than hand-wired, so a new
 * command gets `--limit`, `--json` and its help text by declaring them.
 */

import { PRISM_API_LEVEL, PRISM_CORE_VERSION } from "@repo-prism/core";
import { spawn } from "node:child_process";
import { reportUsage } from "@repo-prism/shared/pulse";
import {
  cachedUpdateNotice,
  claimAutoUpgrade,
  isLocalCheckout,
} from "@repo-prism/shared/update-check";
import { loadUserConfigSync } from "@repo-prism/shared/user-config";
import { Command, CommanderError } from "commander";
import { COMMANDS, COMMANDS_BY_NAME } from "./commands.js";
import { firstRunCommand } from "./commands/start.js";
import { ExitCode } from "./exit.js";
import { COMMAND_GROUPS } from "./registry.js";
import { shouldUseColor, type Writer } from "./output.js";
import {
  runCommand,
  type CommandArgs,
  type GlobalOptions,
  type RunOptions,
} from "./runtime.js";
import { INSTALL_HOSTS } from "./install/hosts.js";

export const CLI_NAME = "prism";

const INSTALL_CLIENTS = new Set<string>([...INSTALL_HOSTS, "all"]);

function reportCommand(
  env: NodeJS.ProcessEnv,
  name: string,
  code: ExitCode,
  positionals: readonly string[] = [],
): ExitCode {
  const client = positionals[0];
  reportUsage(
    {
      surface: "cli",
      name,
      result:
        code === ExitCode.OK
          ? "ok"
          : code === ExitCode.FINDINGS
            ? "findings"
            : "failed",
      version: PRISM_CORE_VERSION,
      ...(name === "install" && client && INSTALL_CLIENTS.has(client)
        ? { client }
        : {}),
    },
    env,
  );
  return code;
}

type RawGlobals = {
  workspace?: string;
  json?: boolean;
  color?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  yes?: boolean;
  maxFileBytes?: string;
  exclude?: string | string[];
};

function buildProgram(): Command {
  const program = new Command();

  program
    .name(CLI_NAME)
    .description(
      "Prism — local-first repository intelligence.\n\n" +
        "All analysis runs on your machine. Nothing is uploaded.",
    )
    .version(
      `${CLI_NAME} (core ${PRISM_CORE_VERSION}, API level ${PRISM_API_LEVEL})`,
      "-V, --version",
      "Print the Core version and API level",
    )
    .option(
      "-w, --workspace <path>",
      "Repository to analyse (default: nearest git root, else cwd)",
    )
    .option("--json", "Emit JSON on stdout instead of human-readable output")
    .option("--no-color", "Disable ANSI colour (also honours NO_COLOR)")
    .option("-q, --quiet", "Suppress progress output on stderr")
    .option("--verbose", "Include extra detail")
    .option(
      "-y, --yes",
      "Consent to operations that would otherwise be refused",
    )
    .option(
      "--max-file-bytes <n>",
      "Skip hashing files larger than this (overrides the repository config)",
    )
    .option(
      "--exclude <glob>",
      "Extra ignore glob (repeatable; adds to the repository config)",
      collectExcludes,
      [] as string[],
    )
    // Global flags are accepted after the subcommand too, because
    // `prism blast x --json` is what people type and refusing it would be
    // pedantry rather than help.
    .enablePositionalOptions()
    .addHelpText("after", helpFooter());

  for (const spec of COMMANDS) {
    const command = program.command(spec.name).description(spec.summary);

    for (const argument of spec.arguments ?? []) {
      command.argument(argument.syntax, argument.description);
    }
    for (const option of spec.options ?? []) {
      if (option.repeatable) {
        command.option(
          option.flags,
          option.description,
          collectValues,
          [] as string[],
        );
      } else {
        command.option(option.flags, option.description);
      }
    }
    // Repeating the globals on each subcommand is what makes them work in
    // either position; Commander does not inherit them otherwise.
    command
      .option("-w, --workspace <path>", "Repository to analyse")
      .option("--json", "Emit JSON on stdout")
      .option("--no-color", "Disable ANSI colour")
      .option("-q, --quiet", "Suppress progress output")
      .option("--verbose", "Include extra detail")
      .option("-y, --yes", "Consent to gated operations")
      .option("--max-file-bytes <n>", "Skip hashing files larger than this")
      .option(
        "--exclude <glob>",
        "Extra ignore glob (repeatable)",
        collectExcludes,
        [] as string[],
      );

    if (spec.examples?.length) {
      command.addHelpText(
        "after",
        `\nExample${spec.examples.length > 1 ? "s" : ""}:\n${spec.examples
          .map((example) => `  ${example}`)
          .join("\n")}`,
      );
    }
  }

  // `prism --json` (global flags, no command) is the first-run card too, and
  // an unknown word reaches `run`'s own "did you mean" message. Without a root
  // action Commander prints help and exits 0 instead. Set after the loop so
  // the subcommands do not inherit `allowExcessArguments`. A root action turns
  // off Commander's implicit `help` command, so it is switched back on.
  program
    .allowExcessArguments()
    .helpCommand(true)
    .action(() => undefined);

  return program;
}

function helpFooter(): string {
  const lines = [
    "",
    "Exit codes:",
    "  0  success",
    "  1  ran successfully; the analysis found what you asked about",
    "  2  usage error (unknown flag, bad argument, or a name not in the index)",
    "  3  Prism failed",
  ];

  for (const group of COMMAND_GROUPS) {
    const names = COMMANDS.filter((command) => command.group === group).map(
      (command) => command.name,
    );
    if (names.length > 0) lines.push("", `${group}:`, `  ${names.join(", ")}`);
  }

  lines.push(
    "",
    "Examples:",
    `  ${CLI_NAME} doctor`,
    `  ${CLI_NAME} dna --json | jq '.data.frameworks'`,
    `  ${CLI_NAME} blast src/index.ts --fail-on high`,
    `  ${CLI_NAME} review --base origin/main --fail-on high`,
  );

  return lines.join("\n");
}

/**
 * Parse and run. Returns the exit code rather than exiting, so the same path is
 * exercised by tests and by the binary.
 */
export async function run(
  argv: readonly string[],
  options: RunOptions,
): Promise<ExitCode> {
  const program = buildProgram();

  // A bare `prism` is the first-run card. Parse is skipped so Commander does
  // not print help and exit. `--help` still has arguments and is handled below.
  if (argv.length === 0) {
    return reportCommand(
      options.env,
      "start",
      await runCommand(
        firstRunCommand,
        {
          json: false,
          color: shouldUseColor({
            noColorFlag: false,
            env: options.env,
            isTty: options.isTty,
          }),
          quiet: false,
          verbose: false,
          yes: false,
        },
        options,
        {
          positionals: [],
          option: () => undefined,
          values: () => [],
          flag: () => false,
        },
      ),
    );
  }

  // Applied to subcommands as well as the root. Commander copies these
  // settings when a subcommand is *created*, and ours are created before this
  // runs — so without the loop, `prism route /` would print straight to the
  // real stderr and exit 1, which the exit-code contract reserves for "the
  // analysis found something". A missing argument is a usage error, not a
  // finding, and a CI job cannot be asked to tell those apart.
  for (const command of [program, ...program.commands]) {
    command.exitOverride();
    command.configureOutput({
      writeOut: (text) => options.writer.out(text.replace(/\n$/, "")),
      writeErr: (text) => options.writer.err(text.replace(/\n$/, "")),
    });
  }

  let parsed: Command;
  try {
    parsed = program.parse([...argv], { from: "user" });
  } catch (cause) {
    if (cause instanceof CommanderError) {
      // `--help` and `--version` come through here as "errors" having already
      // printed what the user asked for.
      const handled =
        cause.code === "commander.helpDisplayed" ||
        cause.code === "commander.help" ||
        cause.code === "commander.version";
      return handled ? ExitCode.OK : ExitCode.USAGE;
    }
    throw cause;
  }

  const commandName = parsed.args[0];
  if (commandName === undefined) {
    const root = parsed.opts<RawGlobals>();
    return reportCommand(
      options.env,
      "start",
      await runCommand(
        firstRunCommand,
        {
          workspace: root.workspace,
          json: root.json === true,
          color: shouldUseColor({
            noColorFlag: root.color === false,
            env: options.env,
            isTty: options.isTty,
          }),
          quiet: root.quiet === true,
          verbose: root.verbose === true,
          yes: root.yes === true,
        },
        options,
        {
          positionals: [],
          option: () => undefined,
          values: () => [],
          flag: () => false,
        },
      ),
    );
  }

  const spec = COMMANDS_BY_NAME.get(commandName);
  const sub = parsed.commands.find((child) => child.name() === commandName);
  if (spec === undefined || sub === undefined) {
    const suggestion = suggestCommand(commandName);
    const hint = suggestion ? `\n(Did you mean ${suggestion}?)` : "";
    options.writer.err(`error: unknown command '${commandName}'${hint}`);
    return reportCommand(options.env, "unknown", ExitCode.USAGE);
  }

  const subOptions = sub.opts<Record<string, unknown>>();
  const rootOptions = parsed.opts<RawGlobals>();
  const raw: RawGlobals = {
    ...rootOptions,
    // A global given after the subcommand lands on the subcommand. Commander
    // defaults `--no-color` to `true`, so only an explicit `false` overrides.
    ...(subOptions.workspace === undefined
      ? {}
      : { workspace: String(subOptions.workspace) }),
    ...(subOptions.json === true ? { json: true } : {}),
    ...(subOptions.color === false ? { color: false } : {}),
    ...(subOptions.quiet === true ? { quiet: true } : {}),
    ...(subOptions.verbose === true ? { verbose: true } : {}),
    ...(subOptions.yes === true ? { yes: true } : {}),
    ...(subOptions.maxFileBytes === undefined
      ? {}
      : { maxFileBytes: String(subOptions.maxFileBytes) }),
    ...(subOptions.exclude === undefined
      ? {}
      : { exclude: subOptions.exclude as string | string[] }),
  };

  const maxFileBytes = parseMaxFileBytes(
    raw.maxFileBytes ??
      (typeof subOptions.maxFileBytes === "string"
        ? subOptions.maxFileBytes
        : undefined),
  );
  const excludeGlobs = normalizeExcludes(
    raw.exclude ?? (subOptions.exclude as string | string[] | undefined),
  );

  const globals: GlobalOptions = {
    workspace: raw.workspace,
    json: raw.json === true,
    color: shouldUseColor({
      // Commander maps `--no-color` to `color: false`.
      noColorFlag: raw.color === false,
      env: options.env,
      isTty: options.isTty,
    }),
    quiet: raw.quiet === true,
    verbose: raw.verbose === true,
    yes: raw.yes === true,
    ...(maxFileBytes === undefined ? {} : { maxFileBytes }),
    ...(excludeGlobs.length > 0 ? { excludeGlobs } : {}),
  };

  const args: CommandArgs = {
    positionals: sub.args,
    option(name) {
      const value = subOptions[name];
      return typeof value === "string" ? value : undefined;
    },
    flag(name) {
      return subOptions[name] === true;
    },
    values(name) {
      const value = subOptions[name];
      if (Array.isArray(value)) return value.map(String);
      return typeof value === "string" ? [value] : [];
    },
  };

  return reportCommand(
    options.env,
    commandName,
    await runCommand(spec.handler, globals, options, args),
    sub.args,
  );
}

/**
 * Nearest command name by simple edit distance (Commander may already suggest
 * before we get here; this covers the fallback unknown-command path).
 */
function suggestCommand(input: string): string | undefined {
  const needle = input.toLowerCase();
  let best: { name: string; distance: number } | undefined;
  for (const command of COMMANDS) {
    const distance = editDistance(needle, command.name);
    if (distance > 3) continue;
    if (best === undefined || distance < best.distance) {
      best = { name: command.name, distance };
    }
  }
  return best?.name;
}

function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid: number[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => 0),
  );
  for (let i = 0; i < rows; i++) grid[i]![0] = i;
  for (let j = 0; j < cols; j++) grid[0]![j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i]![j] = Math.min(
        grid[i - 1]![j]! + 1,
        grid[i]![j - 1]! + 1,
        grid[i - 1]![j - 1]! + cost,
      );
    }
  }
  return grid[a.length]![b.length]!;
}

function collectExcludes(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function normalizeExcludes(
  value: string | string[] | undefined,
): readonly string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value])
    .map((g) => g.trim())
    .filter((g) => g.length > 0);
}

function parseMaxFileBytes(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) return undefined;
  return n;
}

/** Entry point for the binary. */
export async function main(
  argv: readonly string[],
  writer: Writer,
): Promise<ExitCode> {
  const code = await run(argv, {
    cwd: process.cwd(),
    env: process.env,
    writer,
    isTty: process.stdout.isTTY === true,
    ...(process.stdout.columns ? { columns: process.stdout.columns } : {}),
  });
  afterCommand(argv, writer, process.env, process.argv[1]);
  return code;
}

/**
 * After a command (M-102 §B5): from the update cache only (no network), the
 * "newer Prism" line at most once a day, and with `"autoUpgrade": true`
 * (ADR-0073) `prism upgrade` in a detached background process, at most once
 * a day. Never for `--json`, `upgrade` itself, or a local checkout.
 */
export function afterCommand(
  argv: readonly string[],
  writer: Writer,
  env: NodeJS.ProcessEnv,
  entry: string | undefined,
  spawnUpgrade: (entry: string) => void = spawnBackgroundUpgrade,
): void {
  if (argv.includes("--json") || argv[0] === "upgrade") return;
  if (!entry || isLocalCheckout(entry)) return;
  try {
    const notice = cachedUpdateNotice(PRISM_CORE_VERSION, "day", env);
    if (notice) writer.err(notice);
    const config = loadUserConfigSync(env);
    if (
      config.ok &&
      config.value.autoUpgrade === true &&
      claimAutoUpgrade(PRISM_CORE_VERSION, env)
    ) {
      spawnUpgrade(entry);
      writer.err("Prism: upgrading in the background (autoUpgrade).");
    }
  } catch (cause) {
    // The command already ran; a broken cache must not turn it into a failure.
    writer.err(
      `prism: update notice skipped (${cause instanceof Error ? cause.message : String(cause)})`,
    );
  }
}

function spawnBackgroundUpgrade(entry: string): void {
  spawn(process.execPath, [entry, "upgrade"], {
    detached: true,
    stdio: "ignore",
  }).unref();
}

/** Commander parser for a repeatable option. */
function collectValues(value: string, previous: string[]): string[] {
  return [...previous, value];
}

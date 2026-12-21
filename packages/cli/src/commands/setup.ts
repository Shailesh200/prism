/**
 * `prism setup` (M-104, ADR-0070): share a Prism setup through the repository.
 *
 *   prism setup export [--out <path>]   write prism.setup.json from what you customised
 *   prism setup apply [--dry-run] [--host <h>] [--yes]
 *                                       render it into each agent host's files
 *   prism setup status                  is it applied here, and what drifted
 *
 * MCP servers and hooks run code: apply lists each command and writes them
 * only after `--yes` or a "y" at the prompt. Text parts apply without asking.
 */
import { createInterface } from "node:readline/promises";
import {
  setupApply,
  setupExport,
  setupStatus,
  type SetupApplyResult,
} from "@repo-prism/core";
import { err, ok, PrismErrorCode, prismError } from "@repo-prism/shared";
import { SETUP_HOSTS, type SetupHost } from "@repo-prism/shared/setup";
import { resolve } from "node:path";
import { renderHeading } from "../output.js";
import type { CommandHandler } from "../runtime.js";

const USAGE =
  "Usage: prism setup export [--out <path>] | apply [--dry-run] [--host claude|cursor|codex|opencode] [--yes] | status";

const usage = (message = USAGE) =>
  err(prismError(PrismErrorCode.VALIDATION, message));

/** Ask once on a terminal; anything but y/yes is no. Never asks without one. */
async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

export function renderApply(result: SetupApplyResult): string {
  const lines = [
    renderHeading(
      result.dryRun ? "Prism setup (dry run)" : "Prism setup",
      false,
    ),
    `Hosts: ${result.hosts.join(", ")}`,
  ];
  for (const file of result.files) {
    if (file.action === "same") continue;
    const waiting = result.awaitingApproval.includes(file.path);
    lines.push(
      `${waiting ? "waiting" : result.dryRun ? file.action : "wrote"}  ${file.path}${file.executable ? " (runs code)" : ""}`,
    );
    if (result.dryRun) lines.push(...file.diff.map((line) => `    ${line}`));
  }
  const unchanged = result.files.filter((f) => f.action === "same").length;
  if (unchanged > 0) lines.push(`unchanged ${unchanged} file(s)`);
  for (const [label, merge] of [
    ["lens", result.lenses],
    ["habit", result.habits],
  ] as const) {
    for (const id of merge.added)
      lines.push(
        `${result.dryRun ? "add" : "added"} ${label} ${id} to ~/.prism`,
      );
    for (const id of merge.conflicts)
      lines.push(
        `conflict: you already have a different ${label} ${id}; yours was kept`,
      );
  }
  for (const line of result.settings) lines.push(`set ${line}`);
  if (result.notApplied.length > 0)
    lines.push(
      `kept in the file, not applied by this Prism: ${result.notApplied.join(", ")}`,
    );
  if (result.awaitingApproval.length > 0) {
    lines.push(
      "",
      "Not written: these run code and were not approved.",
      ...result.trust.commands.map((c) => `  ${c}`),
      "Read them, then run `prism setup apply --yes`.",
    );
  }
  return lines.join("\n");
}

export const setupCommand: CommandHandler = async (context) => {
  const [action = "status"] = context.args.positionals;
  const root = context.workspace.path;

  if (action === "export") {
    const out = context.args.option("out");
    const exported = await setupExport(root, {
      ...(out ? { out: resolve(context.cwd, out) } : {}),
    });
    if (!exported.ok) return exported;
    const { path, setup, skipped } = exported.value;
    return ok({
      data: exported.value,
      human: () =>
        [
          `Wrote ${path}: ${setup.lenses?.length ?? 0} lens(es), ${setup.habits?.length ?? 0} habit(s), ${Object.keys(setup.mcpServers ?? {}).length} MCP server(s), ${setup.hooks?.length ?? 0} hook(s).`,
          ...skipped.map((s) => `left out ${s.field}: ${s.reason}`),
          "Commit it so your team and cloud agents get the same setup.",
        ].join("\n"),
    });
  }

  if (action === "apply") {
    const host = context.args.option("host");
    if (host !== undefined && !SETUP_HOSTS.includes(host as SetupHost))
      return usage(`--host must be one of ${SETUP_HOSTS.join(", ")}.`);
    const hosts = host ? [host as SetupHost] : undefined;
    const dryRun = context.args.flag("dry-run");
    let approve = context.options.yes;
    if (!dryRun && !approve) {
      // Look first: ask only when there is code nobody approved yet.
      const preview = await setupApply(root, {
        ...(hosts ? { hosts } : {}),
        dryRun: true,
      });
      if (!preview.ok) return preview;
      if (preview.value.awaitingApproval.length > 0 && !context.options.json) {
        process.stderr.write(
          `${["prism.setup.json wants to run:", ...preview.value.trust.commands.map((c) => `  ${c}`)].join("\n")}\n`,
        );
        approve = await confirm("Allow these commands? [y/N] ");
      }
    }
    const applied = await setupApply(root, {
      ...(hosts ? { hosts } : {}),
      dryRun,
      approve,
    });
    if (!applied.ok) return applied;
    return {
      ok: true,
      value: {
        data: applied.value,
        findings: !dryRun && applied.value.awaitingApproval.length > 0,
        human: () => renderApply(applied.value),
      },
    };
  }

  if (action === "status") {
    const status = await setupStatus(root);
    return ok({
      data: status,
      findings: status.present && (!status.valid || !status.applied),
      human: () =>
        !status.present
          ? "No prism.setup.json here. `prism setup export` writes one."
          : !status.valid
            ? `prism.setup.json is refused: ${status.problems.map((p) => `${p.field}: ${p.reason}`).join("; ")}`
            : [
                status.applied
                  ? `Applied ${status.appliedAt ?? ""}`.trim()
                  : "Not applied in this checkout: run `prism setup apply`.",
                ...(status.drift.length > 0
                  ? [`Differs from the file: ${status.drift.join(", ")}`]
                  : []),
                ...(status.trust?.needed && !status.trust.approved
                  ? ["Its MCP servers and hooks are not approved yet."]
                  : []),
              ].join("\n"),
    });
  }

  return usage();
};

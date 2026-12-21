/**
 * "What is this repository?" (M-029).
 *
 * These are the commands someone runs on day one in an unfamiliar codebase, so
 * the human rendering matters more here than anywhere else: the answer has to
 * be readable before it is complete.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  err,
  ok,
  prismError,
  PrismErrorCode,
  type TraceToCode,
} from "@repo-prism/shared";
import { paint, renderFields, renderHeading } from "../output.js";
import type { CommandHandler } from "../runtime.js";
import { plural, renderTable, wrap } from "../table.js";
import { toWorkspaceRelative } from "../target.js";
import { bound, parseLimit, truncationNote } from "../thresholds.js";

/** `prism explain --trace <file|->` (M-108 C6): Core's traceToCode, rendered. */
const traceCommand: CommandHandler = async (context) => {
  const source = context.args.option("trace")!;
  let text: string;
  try {
    text = readFileSync(
      source === "-" ? 0 : resolve(context.cwd, source),
      "utf8",
    );
  } catch (error) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `Cannot read the trace from ${source === "-" ? "stdin" : source}: ${(error as Error).message}`,
      ),
    );
  }
  const opened = await context.open();
  if (!opened.ok) return opened;
  const report = await opened.value.traceToCode(text);
  if (!report.ok) return report;
  const data: TraceToCode = report.value;
  return ok({
    data,
    human({ color, width }) {
      const rows = data.frames.map((f, i) => [
        `${i === data.top ? "→ " : "  "}${f.path ? `${f.path}:${f.line}` : `${f.file}:${f.line}`}`,
        f.inRepo ? (f.symbol?.name ?? f.function ?? "") : "outside the repo",
        f.commits[0]
          ? `${f.commits[0].sha} ${f.commits[0].date} ${f.commits[0].subject}`
          : "",
      ]);
      return [
        renderHeading("Stack trace", color),
        "",
        renderTable({
          columns: [
            { header: "FRAME", flex: true },
            { header: "SYMBOL" },
            { header: "LAST COMMIT" },
          ],
          rows: rows.map((row) => row.map((text) => ({ text }))),
          color,
          width,
        }),
        ...(data.blast
          ? [
              "",
              `Blast radius of the top frame: ${plural(data.blast.affectedFiles.length, "dependent file")}, risk ${Math.round(data.blast.risk)}`,
            ]
          : []),
        ...data.notes.map((note) => paint(note, "dim", color)),
      ].join("\n");
    },
  });
};

export const explainCommand: CommandHandler = async (context) => {
  if (context.args.option("trace") !== undefined) return traceCommand(context);
  const [input] = context.args.positionals;
  const path = toWorkspaceRelative(
    context.workspace.path,
    context.cwd,
    input ?? "",
  );
  if (!path.ok) return path;

  const opened = await context.open();
  if (!opened.ok) return opened;

  const report = await opened.value.explainArea(path.value);
  if (!report.ok) return report;

  const area = report.value;

  return ok({
    data: area,
    human({ color, width }) {
      return [
        renderHeading(area.path, color),
        "",
        ...wrap(area.summary, width),
        "",
        renderFields(
          [
            ["Domains", area.domains.join(", ") || "none detected"],
            [
              "Dependencies",
              `${plural(area.dependencyDegree.in, "dependent")} in, ${area.dependencyDegree.out} out`,
            ],
            [
              "Owners",
              area.owners.join(", ") || "unknown (no local git history)",
            ],
            ...(area.fileRole ? ([["Role", area.fileRole]] as const) : []),
          ],
          color,
          width,
        ),
      ].join("\n");
    },
  });
};

export const exploreCommand: CommandHandler = async (context) => {
  const limit = parseLimit(context.args.option("limit"));
  if (!limit.ok) return limit;

  const [input] = context.args.positionals;
  const symbol = context.args.flag("symbol");

  const path = symbol
    ? undefined
    : toWorkspaceRelative(context.workspace.path, context.cwd, input ?? "");
  if (path && !path.ok) return path;

  const opened = await context.open();
  if (!opened.ok) return opened;

  const inFile = context.args.option("in");
  const declaredIn = inFile
    ? toWorkspaceRelative(context.workspace.path, context.cwd, inFile)
    : undefined;
  if (declaredIn && !declaredIn.ok) return declaredIn;

  const report = await opened.value.exploreCode(
    symbol
      ? {
          kind: "symbol",
          name: input ?? "",
          ...(declaredIn?.ok ? { path: declaredIn.value } : {}),
        }
      : { kind: "file", path: path?.ok ? path.value : (input ?? "") },
  );
  if (!report.ok) return report;

  const explored = report.value;

  return ok({
    data: explored,
    human({ color, width }) {
      // One row per *file* rather than per reference. A file that uses a
      // helper forty times is one answer to "who uses this", not forty.
      const byFile = new Map<string, number>();
      for (const usage of explored.usages) {
        byFile.set(usage.path, (byFile.get(usage.path) ?? 0) + 1);
      }
      const usages = bound(
        [...byFile].sort((a, b) => b[1] - a[1]),
        limit.value,
      );

      // `explored.summary` is a machine one-liner restating the fields below.
      const lines = [
        renderHeading(explored.path, color),
        "",
        renderFields(
          [
            [
              "Usages",
              `${explored.usages.length} across ${plural(byFile.size, "file")}`,
            ],
            ["Similar files", String(explored.similar.length)],
            [
              "Owners",
              explored.ownership.contributors
                .slice(0, 3)
                .map((contributor) => contributor.author)
                .join(", ") || "unknown",
            ],
          ],
          color,
          width,
        ),
      ];

      if (usages.items.length > 0) {
        lines.push(
          "",
          renderTable({
            columns: [
              { header: "USED BY", flex: true },
              { header: "REFS", align: "right" },
            ],
            rows: usages.items.map(([usedBy, count]) => [
              { text: usedBy },
              { text: String(count) },
            ]),
            color,
            width,
          }),
        );
        const note = truncationNote(usages, "files");
        if (note) lines.push(paint(note, "dim", color));
      }

      return lines.join("\n");
    },
  });
};

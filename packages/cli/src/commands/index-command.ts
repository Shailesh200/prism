/**
 * `prism index` (M-028) — build or refresh the index.
 *
 * The one command whose progress output matters, and therefore the one that
 * proves progress goes to stderr: `prism index --json > out.json` must leave a
 * parseable file behind.
 */

import { scanOutcomes } from "@repo-prism/core";
import { ok } from "@repo-prism/shared";
import { paint, renderFields, renderHeading } from "../output.js";
import type { CommandHandler } from "../runtime.js";
import { plural, wrap } from "../table.js";

export const indexCommand: CommandHandler = async (context) => {
  const started = Date.now();
  const opened = await context.open();
  if (!opened.ok) return opened;

  const snapshot = opened.value.getIndex();
  if (!snapshot.ok) return snapshot;

  const elapsedMs = Date.now() - started;
  const { stats, warnings, indexedAt, rootPath } = snapshot.value;
  // M-105: reverts and fixes of changes Prism passed, since the last scan.
  const learned = await scanOutcomes(rootPath);

  return ok({
    data: {
      rootPath,
      indexedAt,
      stats,
      warnings,
      elapsedMs,
      pastMisses: learned.misses.length,
    },
    // Warnings are information, not a finding the user asked to be told about.
    findings: false,
    human({ color, width }) {
      const lines = [
        renderHeading("Index", color),
        "",
        renderFields(
          [
            ["Workspace", rootPath],
            ["Indexed at", indexedAt],
            ["Took", `${elapsedMs} ms`],
            ...Object.entries(stats).map(
              ([key, value]) => [key, String(value)] as const,
            ),
            ...(learned.misses.length > 0
              ? [
                  [
                    "Past misses",
                    learned.misses
                      .map(
                        (m) => `${m.path} (${m.commit.slice(0, 7)} ${m.kind})`,
                      )
                      .join(", "),
                  ] as const,
                ]
              : []),
          ],
          color,
          width,
        ),
      ];

      if (warnings.length > 0) {
        lines.push(
          "",
          paint(plural(warnings.length, "warning"), "yellow", color),
          ...warnings.flatMap((warning) => wrap(warning, width, "  ")),
        );
      }

      return lines.join("\n");
    },
  });
};

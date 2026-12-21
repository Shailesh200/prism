/**
 * `prism review-comments import <file>` (M-105): learn from pull-request
 * review comments the user exported, e.g.
 * `gh api repos/{owner}/{repo}/pulls/{n}/comments > comments.json`.
 * Prism reads the file only; it makes no network call. A comment said two or
 * more times (by simple word overlap) becomes a learned fact on the lens it
 * fits: tests → qa, structure → architect, everything else → dev.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { err, ok, PrismErrorCode, prismError } from "@repo-prism/shared";
import { addLearnedFacts } from "@repo-prism/shared/lens-store";
import type { CommandHandler } from "../runtime.js";

const USAGE = "Usage: prism review-comments import <file.json>";
/** Word overlap (Jaccard) at which two comments count as the same point. */
const SIMILAR = 0.5;

export type ReviewComment = { readonly body: string; readonly path?: string };

/** Comments from `gh api` JSON: one array, or pages of arrays. */
export function parseReviewComments(text: string): ReviewComment[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // `gh api --paginate` prints one array per page back to back.
    json = JSON.parse(`[${text.trim().replace(/\]\s*\[/g, "],[")}]`);
  }
  const rows = Array.isArray(json) ? json.flat(1) : [];
  return rows.flatMap((row: unknown) => {
    if (!row || typeof row !== "object") return [];
    const { body, path } = row as { body?: unknown; path?: unknown };
    if (typeof body !== "string" || !body.trim()) return [];
    return [{ body, ...(typeof path === "string" ? { path } : {}) }];
  });
}

/** The words a comment is compared on: no code, links or punctuation. */
export function commentWords(body: string): Set<string> {
  return new Set(
    body
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`[^`]*`/g, " ")
      .replace(/https?:\/\/\S+/g, " ")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 3),
  );
}

function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function lensForComment(body: string): "qa" | "architect" | "dev" {
  const text = body.toLowerCase();
  if (/\b(tests?|coverage|assert\w*|edge cases?|regression)\b/.test(text)) {
    return "qa";
  }
  if (
    /\b(imports?|packages?|boundar(y|ies)|dependency|dependencies|cycles?|layers?|architecture|modules?)\b/.test(
      text,
    )
  ) {
    return "architect";
  }
  return "dev";
}

export type RepeatedComment = {
  readonly lens: "qa" | "architect" | "dev";
  readonly count: number;
  readonly text: string;
  readonly source?: string;
};

/** Comments made at least twice, most repeated first. */
export function repeatedComments(
  comments: readonly ReviewComment[],
): RepeatedComment[] {
  const groups: { words: Set<string>; members: ReviewComment[] }[] = [];
  for (const comment of comments) {
    const words = commentWords(comment.body);
    const group = groups.find((g) => similarity(g.words, words) >= SIMILAR);
    if (group) group.members.push(comment);
    else groups.push({ words, members: [comment] });
  }
  return groups
    .filter((g) => g.members.length >= 2)
    .sort((a, b) => b.members.length - a.members.length)
    .map(({ members }) => {
      const first = members[0]!;
      const line = first.body.trim().split("\n")[0]!.slice(0, 200);
      return {
        lens: lensForComment(first.body),
        count: members.length,
        text: `Reviewers said this ${members.length} times: ${line}`,
        ...(first.path ? { source: first.path } : {}),
      };
    });
}

export const reviewCommentsCommand: CommandHandler = async (context) => {
  const [action, file] = context.args.positionals;
  if (action !== "import" || !file) {
    return err(prismError(PrismErrorCode.VALIDATION, USAGE));
  }
  let comments: ReviewComment[];
  try {
    comments = parseReviewComments(
      readFileSync(resolve(context.cwd, file), "utf8"),
    );
  } catch (error) {
    return err(
      prismError(
        PrismErrorCode.VALIDATION,
        `Could not read review comments from ${file}: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
  const repeated = repeatedComments(comments);
  const added = await addLearnedFacts(context.workspace.path, repeated);
  return ok({
    data: { comments: comments.length, repeated, added: added.length },
    human: () =>
      repeated.length === 0
        ? `Read ${comments.length} comments; none was repeated, so no lens facts were added.`
        : [
            `Read ${comments.length} comments; ${repeated.length} repeated, ${added.length} new lens facts:`,
            ...repeated.map((row) => `  ${row.lens.padEnd(9)} ${row.text}`),
          ].join("\n"),
  });
};

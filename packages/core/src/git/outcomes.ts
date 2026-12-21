/**
 * Learning from outcomes (M-105 E1). A SHIP receipt keeps the line ranges it
 * covered; later local commits that revert or fix those lines are recorded as
 * misses against the file and the receipt's lenses in the lens store.
 *
 * Local git only, no network. The scan is bounded (recent commits, a capped
 * number of `git show`) and async, so the daemon's event loop keeps answering.
 */

import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  LENS_ID,
  shipVerdict,
  type LensMiss,
  type ReceiptRange,
} from "@repo-prism/shared";
import { readLensStore, recordLensMisses } from "@repo-prism/shared/lens-store";
import { listStoredReceipts } from "@repo-prism/shared/receipt-store";

const run = promisify(execFile);

/** A SHIP receipt counts for this long after it was taken. */
export const OUTCOME_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;
/** At most this many new commits are read per scan. */
const MAX_COMMITS = 200;
/** At most this many revert/fix commits are diffed per scan. */
const MAX_SHOWN = 40;
const RECEIPTS_READ = 200;

export type FileHunks = { old: [number, number][]; new: [number, number][] };

function span(start: number, count: number): [number, number] {
  // A pure insertion or deletion (count 0) sits at one line.
  return [Math.max(1, start), Math.max(1, start) + Math.max(count, 1) - 1];
}

/** Hunk line ranges per file from `git diff -U0` / `git show -U0` output. */
export function parseUnifiedHunks(text: string): Map<string, FileHunks> {
  const files = new Map<string, FileHunks>();
  let oldPath: string | null = null;
  let current: FileHunks | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("--- ")) {
      oldPath = line === "--- /dev/null" ? null : line.slice(6);
      continue;
    }
    if (line.startsWith("+++ ")) {
      // shortcut: quoted paths (spaces, non-ASCII) are kept as git prints them.
      const path = line === "+++ /dev/null" ? oldPath : line.slice(6);
      current = null;
      if (!path) continue;
      current = files.get(path) ?? { old: [], new: [] };
      files.set(path, current);
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current) {
      current.old.push(span(Number(hunk[1]), Number(hunk[2] ?? 1)));
      current.new.push(span(Number(hunk[3]), Number(hunk[4] ?? 1)));
    }
  }
  return files;
}

function gitSync(root: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", ["--no-optional-locks", "-C", root, ...args], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      timeout: 5_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

/**
 * The changed line ranges of `paths` against HEAD, new side (M-105), and HEAD
 * itself. An untracked file counts whole. Null when git cannot answer.
 */
export function readDiffRanges(
  root: string,
  paths: readonly string[],
): { readonly head: string; readonly ranges: ReceiptRange[] } | null {
  const head = gitSync(root, ["rev-parse", "HEAD"])?.trim();
  if (!head || paths.length === 0) return null;
  const diff = gitSync(root, [
    "diff",
    "-U0",
    "--no-color",
    "--no-ext-diff",
    "--relative",
    "HEAD",
    "--",
    ...paths,
  ]);
  if (diff === null) return null;
  const hunks = parseUnifiedHunks(diff);
  const ranges: ReceiptRange[] = [];
  for (const path of paths) {
    const file = hunks.get(path);
    if (file) {
      for (const [start, end] of file.new) ranges.push({ path, start, end });
      continue;
    }
    const abs = join(root, path);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, "utf8").split("\n").length;
    ranges.push({ path, start: 1, end: Math.max(1, lines) });
  }
  return { head, ranges };
}

/** `revert`, `fix`, or null for any other commit subject and body. */
export function outcomeKind(
  subject: string,
  body: string,
): LensMiss["kind"] | null {
  if (
    subject.startsWith('Revert "') ||
    /This reverts commit [0-9a-f]{7,}/.test(body)
  ) {
    return "revert";
  }
  if (
    /^fix(\([^)]*\))?!?:/i.test(subject) ||
    /\b(hotfix|bug|bugfix)\b/i.test(subject)
  ) {
    return "fix";
  }
  return null;
}

type Commit = {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly at: string;
  readonly subject: string;
  readonly body: string;
};

async function git(root: string, args: readonly string[]): Promise<string> {
  const { stdout } = await run(
    "git",
    ["--no-optional-locks", "-C", root, ...args],
    { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 },
  );
  return stdout;
}

async function newCommits(
  root: string,
  from: string | undefined,
  now: number,
): Promise<Commit[]> {
  const since = new Date(
    now - (OUTCOME_WINDOW_DAYS + 1) * DAY_MS,
  ).toISOString();
  const base = [
    "log",
    "--no-merges",
    `--max-count=${MAX_COMMITS}`,
    `--since=${since}`,
    "--format=%H%x1f%P%x1f%cI%x1f%s%x1f%b%x1e",
  ];
  let out: string;
  try {
    out = await git(root, from ? [...base, `${from}..HEAD`] : base);
  } catch {
    // The last scanned commit is gone (a rebase): read the window again.
    out = from ? await git(root, base) : "";
  }
  return out
    .split("\x1e")
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) => {
      const [sha = "", parents = "", at = "", subject = "", body = ""] =
        row.split("\x1f");
      return {
        sha,
        parents: parents.split(" ").filter(Boolean),
        at,
        subject,
        body,
      };
    });
}

function overlaps(
  a: readonly [number, number][],
  b: readonly ReceiptRange[],
): boolean {
  return a.some(([s, e]) => b.some((r) => s <= r.end && r.start <= e));
}

export type OutcomeScan = {
  readonly scanned: number;
  readonly misses: readonly LensMiss[];
};

/**
 * Read local history since the last scan for reverts and fix commits that
 * touch lines a SHIP receipt covered in the previous 30 days, and record
 * each as a miss in the lens store. Safe to call often: with no SHIP receipt
 * that has ranges it only moves the scan mark.
 */
export async function scanOutcomes(
  root: string,
  options: { readonly env?: NodeJS.ProcessEnv; readonly now?: number } = {},
): Promise<OutcomeScan> {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  let head: string;
  try {
    head = (await git(root, ["rev-parse", "HEAD"])).trim();
  } catch {
    return { scanned: 0, misses: [] };
  }
  const store = await readLensStore(root, env);
  if (store.learnedThrough === head) return { scanned: 0, misses: [] };

  const ship = listStoredReceipts(root, env, RECEIPTS_READ).filter(
    (r) =>
      shipVerdict(r) === "SHIP" &&
      (r.touched.ranges?.length ?? 0) > 0 &&
      now - Date.parse(r.generatedAt) <= (OUTCOME_WINDOW_DAYS + 1) * DAY_MS,
  );
  if (ship.length === 0) {
    await recordLensMisses(root, [], head, env);
    return { scanned: 0, misses: [] };
  }

  const commits = await newCommits(root, store.learnedThrough, now);
  const misses: LensMiss[] = [];
  let shown = 0;
  for (const commit of commits) {
    const kind = outcomeKind(commit.subject, commit.body);
    if (!kind || shown >= MAX_SHOWN) continue;
    const committed = Date.parse(commit.at);
    const receipts = ship.filter((r) => {
      const taken = Date.parse(r.generatedAt);
      // The first commit on the receipt's HEAD is most likely the one that
      // landed the change itself, not a later fix of it.
      // shortcut: a landing commit made after another commit counts as a fix; compare blobs if that misfires.
      return (
        taken <= committed &&
        committed - taken <= OUTCOME_WINDOW_DAYS * DAY_MS &&
        r.head !== commit.parents[0]
      );
    });
    if (receipts.length === 0) continue;
    shown += 1;
    let diff: string;
    try {
      diff = await git(root, [
        "show",
        "-U0",
        "--no-color",
        "--no-ext-diff",
        "--relative",
        "--format=",
        commit.sha,
      ]);
    } catch {
      continue;
    }
    for (const [path, hunks] of parseUnifiedHunks(diff)) {
      for (const receipt of receipts) {
        const ranges = (receipt.touched.ranges ?? []).filter(
          (r) => r.path === path,
        );
        if (ranges.length === 0 || !overlaps(hunks.old, ranges)) continue;
        const lenses = [
          ...new Set([
            ...(receipt.lenses ?? []).map((l) => l.lens),
            ...(receipt.lensFindings ?? []).map((f) => f.lens),
          ]),
        ].filter((id) => LENS_ID.test(id));
        misses.push({
          commit: commit.sha.slice(0, 12),
          kind,
          subject: commit.subject.slice(0, 200),
          path,
          lenses: lenses.length > 0 ? lenses : ["qa"],
          receiptId: receipt.id,
          at: commit.at,
        });
        break;
      }
    }
  }
  const added = await recordLensMisses(root, misses, head, env);
  return { scanned: commits.length, misses: added };
}

/** `past miss: …` reasons per file, newest first, from the lens store. */
export async function pastMissReasons(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Map<string, string>> {
  const store = await readLensStore(root, env);
  const reasons = new Map<string, string>();
  for (const miss of [...(store.misses ?? [])].reverse()) {
    if (reasons.has(miss.path)) continue;
    reasons.set(
      miss.path,
      `past miss: ${miss.commit.slice(0, 7)} ${miss.kind === "revert" ? "reverted" : "fixed"} a change Prism passed`,
    );
  }
  return reasons;
}

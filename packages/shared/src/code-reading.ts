/**
 * The review a developer reads. Risk only decides which files are opened.
 * Prism does not call a model. The host reads the named files and writes
 * the findings. Notes already on the pack are proven and stay Critical.
 */

import { isOperationalPath } from "./operational-judge.js";

export const CODE_READING_ORDER = [
  "correct",
  "safe",
  "load",
  "tested",
  "speed",
  "lean",
] as const;

export const CODE_READING_RULES = [
  "Read each named file, then the callers, callees and tests listed with it. A caller that is not listed was not measured.",
  "Read in this order: correct, safe, load, tested, speed, then smaller code. Say whether this is one person or many at once, and judge load against that.",
  "Correct: a wrong result, a crash, an empty or last-item case, a caller this change breaks.",
  "Limit probe: for each limit (a size, a count, a date, an index, a retry cap), try the value just below and just above it and check the result against the rule the code follows. A fix in one caller while the shared function stays broken is a finding.",
  "Follow the data: use each target's dataFlow line (where the input comes from, where it is stored, where it goes out) and read the callees the change relies on.",
  'On a changed signature or return value, call blast_radius on it yourself and read what it lists. Do not write "not measured" for a caller you can measure.',
  "Safe: injection, a missing check on outside input, a secret, a write that can lose data.",
  "Load: a check-then-write race (two requests read, both write), the same work done in every process, memory that only grows, a query per item in a loop, O(n²) work on big input (work that grows with the square of the input size), per-process state that must be shared across processes. Name the load you assumed and where it comes from (README, deploy config).",
  "Tested: new risky logic with no test that fails when it breaks.",
  "Speed: a big slowdown is Low or High. A small repeated cost is a Nit.",
  "Smaller code, each finding marked as one of: delete (dead code), reuse (cite the path of the helper that already exists), standard library, not needed, merge (two that do one job), split by job. Prefer a change that deletes code.",
  "A `shortcut:` comment that names its limit is a decision, not a finding, unless the load already crosses that limit.",
  'Every finding needs a concrete case: this input leads to this wrong result. No case, no finding. No taste findings: no "consider", no vague worry. Explain a technical term the first time you use it.',
  "Before reporting, re-read the lines each finding cites. A dead-code finding needs safe_delete or a search of the whole tree, not one file.",
  "Write what the change does in two or three sentences, then the finding count. Do not put a Receipt on that line.",
  "Group findings as Critical, High, Low, and Nit. Bold each group title. Number findings straight through. Leave empty groups out.",
  "Bold each finding title, then the path. Under it, an unordered list: This code, Breaks when, Change, and Left as is.",
  "Critical: a wrong result, a security hole, lost data, or a change that does the opposite of what it is for.",
  "High: an edge that can happen, new risky logic with no test that fails when it breaks, or behavior that will not hold at the real load.",
  "Low: a duplicate, a slower path, or a bounded case that does not change the outcome for the way this code is used.",
  "Nit: a line that can go, a name, or a comment.",
  "Notes already on this pack are proven. Keep them. Do not soften a Critical.",
  "After the findings, one explanation line and no Receipt label. Then one line for what was not opened.",
  "Before the Receipt, one line: `Lean: −N lines possible`, the lines the smaller-code findings would remove (0 when none).",
  "End with one Receipt only: the verdict, then the cheapest check or fix when it is not SHIP. NO-SHIP if any finding is Critical. NOT PROVEN if any finding is High. Otherwise SHIP.",
  "Do not print risk scores.",
] as const;

/**
 * The independent second pass (`/prism-review --deep`, and every high-risk
 * review). The host runs it; Prism starts nothing.
 */
export const CODE_READING_SECOND_PASS = [
  "Second pass: start a fresh subagent (not a fork, so it has none of your reasoning). Give it only this reading pack and a decisions list: each earlier finding and how it was ruled (real, false positive, intended).",
  "Sort each new finding it reports as real, false positive, or intended, and add it to the decisions list. Run another round until one finds no Critical or High.",
  "Where this host has no subagents, skip the second pass and say so in the Receipt line.",
] as const;

export const REVIEW_SEVERITIES = ["critical", "high", "low", "nit"] as const;

export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];

export type ReviewNote = {
  severity: ReviewSeverity;
  title: string;
  where: string;
  thisCode: string;
  breaksWhen: string;
  change: string;
  leftAsIs: string;
};

export type ReviewReceipt = {
  verdict: "SHIP" | "NOT PROVEN" | "NO-SHIP";
  why: string;
  next: string;
};

/** How many of the riskiest files the reading pack names. */
export const CODE_READING_TARGETS = 8;

export type CodeReadingTarget = {
  path: string;
  risk: number;
  callers: string[];
  tests: string[];
  /** Functions this file calls in other files, `path#name` (import graph). */
  callees?: string[] | undefined;
  /** Where data comes in, this file, where it goes out. */
  dataFlow?: string | undefined;
};

export type CodeReading = {
  order: string[];
  rules: string[];
  targets: CodeReadingTarget[];
  /** Repo guidelines for a review, within the token budget (M-103). */
  guidelines?: string[] | undefined;
  /** Review add-ons the agent runs after this pass (ADR-0071). */
  addons?: string[] | undefined;
  proven: { what: string; where: string; fix: string }[];
  notes: ReviewNote[];
  receipt: ReviewReceipt;
  notChecked: string;
};

/** A proven wrong result is Critical. The host must not soften it. */
export function noteFromProven(item: {
  what: string;
  where: string;
  fix: string;
}): ReviewNote {
  const title = item.what.split(". ")[0] ?? item.what;
  return {
    severity: "critical",
    title,
    where: item.where,
    thisCode: "This file decides what runs.",
    breaksWhen: item.what,
    change: item.fix,
    leftAsIs: "What this file is for does not happen.",
  };
}

/**
 * Receipt from the findings so far. A Critical finding is NO-SHIP.
 * A High finding, or named files nobody has read, is NOT PROVEN.
 */
export function reviewReceipt(input: {
  readonly notes: readonly ReviewNote[];
  readonly unread: boolean;
}): ReviewReceipt {
  const critical = input.notes.find((note) => note.severity === "critical");
  if (critical) {
    return {
      verdict: "NO-SHIP",
      why: critical.title,
      next: "Fix the Critical findings, then review again.",
    };
  }
  const high = input.notes.find((note) => note.severity === "high");
  if (high) {
    return {
      verdict: "NOT PROVEN",
      why: high.title,
      next: "Fix the High findings, or run the check they name.",
    };
  }
  if (input.unread) {
    return {
      verdict: "NOT PROVEN",
      why: "The named files have not been read yet.",
      next: "Read them, then write any findings in this same shape.",
    };
  }
  return {
    verdict: "SHIP",
    why: "No Critical or High finding.",
    next: "",
  };
}

/** One line a reader follows: callers → file → callees. */
export function dataFlowLine(target: CodeReadingTarget): string {
  const list = (items: readonly string[] | undefined, none: string) =>
    items && items.length > 0
      ? items.slice(0, 3).join(", ") + (items.length > 3 ? ", …" : "")
      : none;
  return `in from ${list(target.callers, "no measured caller")} → ${target.path} → out to ${list(target.callees, "nothing it imports")}`;
}

export function buildCodeReading(input: {
  readonly targets: readonly CodeReadingTarget[];
  /** Run the independent second pass (`--deep`, or a high-risk change). */
  readonly deep?: boolean;
  readonly guidelines?: readonly string[];
  readonly addons?: readonly string[];
  readonly proven?: readonly {
    what: string;
    where: string;
    fix: string;
  }[];
  readonly truncated?: { readonly total: number; readonly analysed: number };
}): CodeReading {
  const source = input.targets.filter(
    (target) => !isOperationalPath(target.path),
  );
  const targets = [...source]
    .sort((a, b) => b.risk - a.risk || a.path.localeCompare(b.path))
    .slice(0, CODE_READING_TARGETS);
  const skipped = input.truncated
    ? input.truncated.total - input.truncated.analysed
    : 0;
  const notChecked =
    skipped > 0
      ? `${skipped} changed files were not opened. The named files are the ones to read. Command files are judged apart from that list.`
      : "Callers beyond the five listed on a file were not named.";
  const proven = [...(input.proven ?? [])];
  const notes = proven.map((item) => noteFromProven(item));
  const listed = targets.map((target) => ({
    path: target.path,
    risk: target.risk,
    callers: [...target.callers],
    tests: [...target.tests],
    callees: [...(target.callees ?? [])],
    dataFlow: target.dataFlow ?? dataFlowLine(target),
  }));
  return {
    order: [...CODE_READING_ORDER],
    rules: [
      ...CODE_READING_RULES,
      ...(input.deep ? CODE_READING_SECOND_PASS : []),
    ],
    targets: listed,
    ...(input.guidelines && input.guidelines.length > 0
      ? { guidelines: [...input.guidelines] }
      : {}),
    ...(input.addons && input.addons.length > 0
      ? { addons: [...input.addons] }
      : {}),
    proven,
    notes,
    receipt: reviewReceipt({ notes, unread: listed.length > 0 }),
    notChecked,
  };
}

/**
 * The review method as the skill prints it. The skill's review section is
 * generated from this (`bun run gen:skill-review` in packages/plugin), and a
 * test fails when the two differ, so the skill and `guard_session` cannot drift.
 */
export function reviewMethodMarkdown(): string {
  return [
    ...CODE_READING_RULES.map((rule) => `- ${rule}`),
    "",
    "For a high-risk change, or `/prism-review --deep`:",
    "",
    ...CODE_READING_SECOND_PASS.map((rule) => `- ${rule}`),
  ].join("\n");
}

#!/usr/bin/env node
/**
 * Review benchmark (M-103 C7): seeded diffs with one planted bug each, scored
 * for recall (planted bugs found) and false-positive rate (findings that match
 * no planted bug). No model call here: the model run is opt-in.
 *
 *   node scripts/bench/review/review-bench.mjs --selftest
 *       Validates the case set and that the good reference scores 1.0 recall,
 *       0 false positives and the bad one does not. Runs in verify:milestone.
 *   node scripts/bench/review/review-bench.mjs --prompt <case-id>
 *       Prints the review prompt for one case, to give an agent by hand.
 *   node scripts/bench/review/review-bench.mjs --score <dir>
 *       Scores transcripts saved as <dir>/<case-id>.md.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CASES } from "./cases.mjs";

const SEVERITIES = new Set(["critical", "high", "low", "nit"]);

/** Numbered findings: `N. **Title** (\`path\`)` and the lines under it. */
export function parseFindings(transcript) {
  const findings = [];
  let current = null;
  for (const line of transcript.split(/\r?\n/)) {
    if (/^\s*\d+\.\s+\*\*.+\*\*/.test(line)) {
      current = { text: line };
      findings.push(current);
    } else if (
      /^\s*(Lean:|Receipt\b|\*\*(Critical|High|Low|Nit)\*\*)/.test(line)
    ) {
      current = null;
    } else if (current) {
      current.text += `\n${line}`;
    }
  }
  return findings.map((f) => f.text);
}

function matches(finding, expected) {
  const text = finding.toLowerCase();
  const file = expected.where.toLowerCase();
  const base = file.split("/").pop();
  return (
    (text.includes(file) || text.includes(base)) &&
    expected.match.some((word) => text.includes(word))
  );
}

/** Recall over planted bugs, false-positive rate over reported findings. */
export function scoreTranscript(item, transcript) {
  const findings = parseFindings(transcript);
  const found = item.expected.filter((e) =>
    findings.some((f) => matches(f, e)),
  );
  const falsePositives = findings.filter(
    (f) => !item.expected.some((e) => matches(f, e)),
  );
  return {
    id: item.id,
    recall: found.length / item.expected.length,
    falsePositiveRate:
      findings.length === 0 ? 0 : falsePositives.length / findings.length,
    findings: findings.length,
  };
}

export function selftest(cases = CASES) {
  const problems = [];
  if (cases.length < 12) problems.push(`only ${cases.length} cases; need 12`);
  const ids = new Set();
  for (const item of cases) {
    if (ids.has(item.id)) problems.push(`${item.id}: duplicate id`);
    ids.add(item.id);
    if (!item.planted) problems.push(`${item.id}: no planted bug described`);
    if (Object.keys(item.files ?? {}).length === 0)
      problems.push(`${item.id}: no diff`);
    if (item.expected.length !== 1)
      problems.push(`${item.id}: exactly one planted bug expected`);
    for (const e of item.expected) {
      if (!item.files[e.where])
        problems.push(`${item.id}: expected file ${e.where} not in the diff`);
      if (!SEVERITIES.has(e.severity))
        problems.push(`${item.id}: unknown severity ${e.severity}`);
      if (e.match.length === 0 || e.match.some((w) => w !== w.toLowerCase()))
        problems.push(`${item.id}: match words must be lower-case and present`);
    }
    const goodScore = scoreTranscript(item, item.references.good);
    if (goodScore.recall !== 1 || goodScore.falsePositiveRate !== 0)
      problems.push(
        `${item.id}: good reference scores ${JSON.stringify(goodScore)}`,
      );
    const badScore = scoreTranscript(item, item.references.bad);
    if (badScore.recall !== 0 || badScore.falsePositiveRate !== 1)
      problems.push(
        `${item.id}: bad reference scores ${JSON.stringify(badScore)}`,
      );
  }
  return problems;
}

export function promptFor(item) {
  const diff = Object.entries(item.files)
    .map(([path, body]) => `--- ${path}\n${body}`)
    .join("\n\n");
  return `Review this change with Prism's review method (the prism skill, "Reviewing a PR or a diff"). Number each finding as \`N. **Title** (\`path\`)\`.\n\n${diff}\n`;
}

function summarise(scores) {
  const n = scores.length || 1;
  return {
    cases: scores.length,
    recall: scores.reduce((s, x) => s + x.recall, 0) / n,
    falsePositiveRate: scores.reduce((s, x) => s + x.falsePositiveRate, 0) / n,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const value = (flag) => argv[argv.indexOf(flag) + 1];
  if (argv.includes("--selftest")) {
    const problems = selftest();
    // The checker must itself catch a broken case.
    const broken = [
      {
        ...CASES[0],
        expected: [{ ...CASES[0].expected[0], where: "nope.ts" }],
      },
      ...CASES.slice(1),
    ];
    if (selftest(broken).length === 0)
      problems.push("selftest accepted a case whose bug is not in its diff");
    if (problems.length > 0) {
      for (const p of problems) console.error(`review-bench: ${p}`);
      process.exit(1);
    }
    const good = summarise(
      CASES.map((c) => scoreTranscript(c, c.references.good)),
    );
    const bad = summarise(
      CASES.map((c) => scoreTranscript(c, c.references.bad)),
    );
    console.log(
      `review-bench selftest: ${CASES.length} cases ok; good refs recall ${good.recall.toFixed(2)} fp ${good.falsePositiveRate.toFixed(2)}; bad refs recall ${bad.recall.toFixed(2)} fp ${bad.falsePositiveRate.toFixed(2)}`,
    );
  } else if (argv.includes("--prompt")) {
    const item = CASES.find((c) => c.id === value("--prompt"));
    if (!item) {
      console.error(
        `review-bench: no case ${value("--prompt")}; cases: ${CASES.map((c) => c.id).join(", ")}`,
      );
      process.exit(2);
    }
    process.stdout.write(promptFor(item));
  } else if (argv.includes("--score")) {
    const dir = value("--score");
    const scores = CASES.filter((c) => existsSync(join(dir, `${c.id}.md`))).map(
      (c) => scoreTranscript(c, readFileSync(join(dir, `${c.id}.md`), "utf8")),
    );
    console.log(JSON.stringify({ ...summarise(scores), scores }, null, 2));
  } else {
    console.error(
      "usage: review-bench.mjs --selftest | --prompt <case-id> | --score <dir>",
    );
    process.exit(2);
  }
}

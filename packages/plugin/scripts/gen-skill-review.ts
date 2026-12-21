/**
 * Write the review method from `@repo-prism/shared` (code-reading.ts) into the
 * skill's "Reviewing a PR or a diff" section, between the review-method
 * markers. `skill-review.test.ts` fails when the two differ.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reviewMethodMarkdown } from "../../shared/src/code-reading.ts";
import { withReviewMethod } from "../src/skill-review.ts";

const path = join(import.meta.dir, "..", "skills", "prism", "SKILL.md");
writeFileSync(
  path,
  withReviewMethod(readFileSync(path, "utf8"), reviewMethodMarkdown()),
);
console.log(`wrote ${path}`);

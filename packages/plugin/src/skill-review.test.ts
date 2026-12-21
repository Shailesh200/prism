import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// Source, not the built package: the plugin has no runtime deps.
import { reviewMethodMarkdown } from "../../shared/src/code-reading.js";
import { describe, expect, it } from "vitest";
import { withReviewMethod } from "./skill-review.js";

const skillPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "skills",
  "prism",
  "SKILL.md",
);

describe("the skill's review method", () => {
  it("is the method guard_session hands out (run gen:skill-review when this fails)", () => {
    const skill = readFileSync(skillPath, "utf8");
    expect(withReviewMethod(skill, reviewMethodMarkdown())).toBe(skill);
    expect(skill).toContain("Lean: −N lines possible");
    expect(skill).toContain("fresh subagent (not a fork");
  });
});

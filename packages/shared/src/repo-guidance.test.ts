import { describe, expect, it } from "vitest";
import {
  GuidelineItemSchema,
  ReviewAddonSchema,
  reviewAddonLines,
  selectReviewAddons,
  SetupGuidanceSchema,
} from "./repo-guidance.js";
import { LensDefinitionSchema } from "./lenses.js";

describe("review add-ons (ADR-0071)", () => {
  it("needs a skill or instructions and a known when", () => {
    expect(ReviewAddonSchema.safeParse({ when: "always" }).success).toBe(false);
    expect(
      ReviewAddonSchema.safeParse({ skill: "x", when: "sometimes" }).success,
    ).toBe(false);
    for (const when of ["always", "risk:high", "lens:qa"]) {
      expect(ReviewAddonSchema.safeParse({ skill: "x", when }).success).toBe(
        true,
      );
    }
  });

  it("selects by risk and lens", () => {
    const addons = [
      { skill: "a", when: "always" as const },
      { skill: "b", when: "risk:high" as const },
      { instructions: "check i18n", when: "lens:qa" },
    ];
    const low = selectReviewAddons(addons, { lenses: ["dev"], band: "low" });
    expect(low.map((a) => a.skill ?? a.instructions)).toEqual(["a"]);
    const high = selectReviewAddons(addons, { lenses: ["qa"], band: "high" });
    expect(high).toHaveLength(3);
  });

  it("ends the brief with the skill, and says when it is missing", () => {
    const lines = reviewAddonLines(
      [
        { skill: "llm-council", instructions: "Three votes.", when: "always" },
        { instructions: "Check the changelog.", when: "always" },
      ],
      () => false,
    );
    expect(lines[0]).toBe(
      "After Prism's pass, run skill `llm-council` on this pack. Skill `llm-council` is not installed here; say so in the review and go on. Three votes.",
    );
    expect(lines[1]).toBe("After Prism's pass: Check the changelog.");
    expect(
      reviewAddonLines([{ skill: "x", when: "always" }], () => undefined)[0],
    ).not.toContain("not installed");
  });

  it("lives on a lens definition and in prism.setup.json", () => {
    const lens = LensDefinitionSchema.parse({
      id: "perf",
      name: "Perf",
      role: "r",
      focus: "f",
      checklist: ["c"],
      evidence: ["blast"],
      addons: [{ skill: "llm-council", when: "risk:high" }],
    });
    expect(lens.addons?.[0]?.skill).toBe("llm-council");
    const setup = SetupGuidanceSchema.parse({
      version: 1,
      review: { addons: [{ instructions: "x", when: "always" }] },
    });
    expect(setup.review?.addons).toHaveLength(1);
    expect((setup as Record<string, unknown>).version).toBe(1);
  });

  it("refuses a guideline with neither text nor path", () => {
    expect(GuidelineItemSchema.safeParse({ modes: ["qa"] }).success).toBe(
      false,
    );
    expect(
      GuidelineItemSchema.safeParse({ text: "x", modes: ["nope"] }).success,
    ).toBe(false);
  });
});

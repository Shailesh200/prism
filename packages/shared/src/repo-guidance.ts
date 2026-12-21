/**
 * Repo guidance the review and the modes follow (M-103): guidelines and
 * review add-ons (ADR-0071). Schemas and pure selection only; reading the
 * files lives in `@repo-prism/intelligence` (guidelines/).
 */

import { z } from "zod";
import type { RiskBand } from "./risk-bands.js";

export const GUIDELINE_MODES = ["dev", "qa", "architect", "review"] as const;
export type GuidelineMode = (typeof GUIDELINE_MODES)[number];

/** Tokens per mode the guideline block may use (bytes ÷ 4). */
export const GUIDELINE_BUDGET_TOKENS = 600;

/**
 * One manual guideline: `~/.prism/workspaces/<key>/guidelines.json` holds an
 * array of these, and so does the `guidelines` key of `prism.setup.json`.
 */
export const GuidelineItemSchema = z
  .object({
    text: z.string().trim().min(1).optional(),
    path: z.string().trim().min(1).optional(),
    modes: z.array(z.enum(GUIDELINE_MODES)).optional(),
  })
  .refine((item) => item.text !== undefined || item.path !== undefined, {
    message: "A guideline needs text or a path.",
  });
export type GuidelineItem = z.infer<typeof GuidelineItemSchema>;

/** `always`, `risk:high`, or `lens:<id>` (a lens the review runs with). */
export const ReviewAddonWhenSchema = z.union([
  z.literal("always"),
  z.literal("risk:high"),
  z.string().regex(/^lens:[a-z][a-z0-9-]*$/, "lens:<id>"),
]);

/** Something the agent runs after Prism's own review pass, never instead of it. */
export const ReviewAddonSchema = z
  .object({
    skill: z.string().trim().min(1).optional(),
    instructions: z.string().trim().min(1).optional(),
    when: ReviewAddonWhenSchema,
  })
  .refine((a) => a.skill !== undefined || a.instructions !== undefined, {
    message: "A review add-on needs a skill or instructions.",
  });
export type ReviewAddon = z.infer<typeof ReviewAddonSchema>;

/**
 * The two keys of a repo-root `prism.setup.json` this milestone reads. The
 * file's full schema belongs to M-104; other keys pass through untouched.
 */
export const SetupGuidanceSchema = z
  .object({
    guidelines: z.array(GuidelineItemSchema).optional(),
    review: z
      .object({ addons: z.array(ReviewAddonSchema).default([]) })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type SetupGuidance = z.infer<typeof SetupGuidanceSchema>;

/** Add-ons that apply to this review, in the order they were written. */
export function selectReviewAddons(
  addons: readonly ReviewAddon[],
  context: { readonly lenses: readonly string[]; readonly band?: RiskBand },
): ReviewAddon[] {
  return addons.filter((addon) =>
    addon.when === "always"
      ? true
      : addon.when === "risk:high"
        ? context.band === "high"
        : context.lenses.includes(addon.when.slice("lens:".length)),
  );
}

/**
 * The lines that end a review brief. `installed` answers whether the host has
 * the skill: false says so and the review goes on; undefined means Prism
 * could not tell (another host).
 */
export function reviewAddonLines(
  addons: readonly ReviewAddon[],
  installed: (skill: string) => boolean | undefined,
): string[] {
  return addons.map((addon) => {
    const parts: string[] = [];
    if (addon.skill) {
      parts.push(
        `After Prism's pass, run skill \`${addon.skill}\` on this pack.`,
      );
      if (installed(addon.skill) === false) {
        parts.push(
          `Skill \`${addon.skill}\` is not installed here; say so in the review and go on.`,
        );
      }
    } else {
      parts.push("After Prism's pass:");
    }
    if (addon.instructions) parts.push(addon.instructions);
    return parts.join(" ");
  });
}

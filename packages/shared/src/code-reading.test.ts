import { describe, expect, it } from "vitest";
import { buildCodeReading } from "./code-reading.js";

describe("buildCodeReading", () => {
  it("keeps the eight riskiest files and the proven wrong results", () => {
    const targets = Array.from({ length: 10 }, (_, i) => ({
      path: `src/f${i}.ts`,
      risk: i,
      callers: [`src/use${i}.ts`],
      tests: [`src/f${i}.test.ts`],
    }));
    targets.push({
      path: ".github/workflows/ci.yml",
      risk: 100,
      callers: ["src/use0.ts"],
      tests: [],
    });
    const reading = buildCodeReading({
      targets,
      proven: [
        {
          what: "A command does the opposite of its job.",
          where: "ci/pipeline.yml",
          fix: "Make the command do that job.",
        },
      ],
      truncated: { total: 400, analysed: 102 },
    });
    expect(reading.order[0]).toBe("correct");
    expect(reading.targets).toHaveLength(8);
    expect(reading.targets[0]?.path).toBe("src/f9.ts");
    expect(reading.targets.some((target) => target.path.endsWith(".yml"))).toBe(
      false,
    );
    expect(reading.proven[0]?.where).toBe("ci/pipeline.yml");
    expect(reading.notes[0]?.severity).toBe("critical");
    expect(reading.notes[0]?.where).toBe("ci/pipeline.yml");
    expect(reading.notes[0]?.breaksWhen).toContain("opposite of its job");
    expect(reading.receipt.verdict).toBe("NO-SHIP");
    expect(reading.notChecked).toContain("298");
    expect(reading.rules.some((rule) => rule.includes("Critical"))).toBe(true);
    expect(
      reading.rules.some((rule) => rule.includes("No case, no finding")),
    ).toBe(true);
  });

  it("stays NOT PROVEN while named files have not been read", () => {
    const reading = buildCodeReading({
      targets: [
        {
          path: "src/a.ts",
          risk: 10,
          callers: ["src/b.ts"],
          tests: [],
        },
      ],
    });
    expect(reading.notes).toHaveLength(0);
    expect(reading.receipt.verdict).toBe("NOT PROVEN");
    expect(reading.receipt.why).toContain("not been read");
  });
});

describe("review method v2 (M-103 C1)", () => {
  it("carries the load, limit, re-check, shortcut and lean rules", () => {
    const reading = buildCodeReading({ targets: [] });
    const text = reading.rules.join("\n");
    for (const phrase of [
      "check-then-write race",
      "Limit probe",
      "blast_radius",
      "safe_delete",
      "`shortcut:`",
      "reuse (cite the path",
      "Lean: −N lines possible",
      'no "consider"',
    ]) {
      expect(text).toContain(phrase);
    }
    expect(text).not.toContain("fresh subagent");
  });

  it("adds the independent second pass only when asked", () => {
    const deep = buildCodeReading({ targets: [], deep: true });
    expect(deep.rules.join("\n")).toContain("fresh subagent (not a fork");
    expect(deep.rules.join("\n")).toContain("say so in the Receipt");
  });

  it("gives every target callees and a data-flow line", () => {
    const reading = buildCodeReading({
      targets: [
        {
          path: "src/a.ts",
          risk: 5,
          callers: ["src/b.ts"],
          tests: [],
          callees: ["src/db.ts#save"],
        },
        { path: "src/c.ts", risk: 1, callers: [], tests: [] },
      ],
      guidelines: ["CONTRIBUTING.md § Tests: every fix has a test"],
      addons: ["After Prism's pass, run skill `llm-council` on this pack."],
    });
    expect(reading.targets[0]?.dataFlow).toBe(
      "in from src/b.ts → src/a.ts → out to src/db.ts#save",
    );
    expect(reading.targets[1]?.callees).toEqual([]);
    expect(reading.targets[1]?.dataFlow).toContain("no measured caller");
    expect(reading.guidelines).toHaveLength(1);
    expect(reading.addons?.[0]).toContain("llm-council");
  });
});

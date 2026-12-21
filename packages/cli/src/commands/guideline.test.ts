import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../program.js";

const dirs: string[] = [];
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

async function prism(argv: string[], cwd: string) {
  let out = "";
  let err = "";
  const code = await run(argv, {
    cwd,
    env: process.env,
    isTty: false,
    writer: {
      out: (t) => (out += t),
      err: (t) => (err += t),
    },
  });
  return { code, out, err };
}

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "prism-guideline-"));
  dirs.push(dir);
  Object.assign(process.env, {
    HOME: dir,
    PRISM_HOME: join(dir, ".prism"),
    PRISM_DAEMON: "0",
  });
  return dir;
}

describe("prism guideline", () => {
  it("adds, lists and removes the owner's guidelines", async () => {
    const dir = home();
    const added = await prism(
      ["guideline", "add", "Money is integer cents", "--mode", "dev"],
      dir,
    );
    expect(added.code).toBe(0);
    expect(added.out).toContain("Saved guideline 1");
    const listed = await prism(["guideline", "list"], dir);
    expect(listed.out).toContain("1. Money is integer cents [dev]");
    const bad = await prism(["guideline", "add", "x", "--mode", "ops"], dir);
    expect(bad.code).not.toBe(0);
    expect(bad.err).toContain("Unknown mode ops");
    const removed = await prism(["guideline", "remove", "1"], dir);
    expect(removed.code).toBe(0);
    expect((await prism(["guideline", "list"], dir)).out).toContain(
      "None saved",
    );
    expect((await prism(["guideline", "remove", "3"], dir)).code).not.toBe(0);
  });
});

describe("prism lens add --addon-*", () => {
  it("stores a review add-on on the lens and refuses a bad one", async () => {
    const dir = home();
    const added = await prism(
      [
        "lens",
        "add",
        "council",
        "--trigger",
        "ask the council",
        "--addon-skill",
        "llm-council",
        "--addon-when",
        "risk:high",
      ],
      dir,
    );
    expect(added.err).toBe("");
    expect(added.code).toBe(0);
    const shown = await prism(["lens", "show", "council"], dir);
    expect(shown.out).toContain("after review (risk:high): skill llm-council");
    const bad = await prism(
      [
        "lens",
        "add",
        "other",
        "--trigger",
        "x y",
        "--addon-skill",
        "a",
        "--addon-when",
        "never",
      ],
      dir,
    );
    expect(bad.code).not.toBe(0);
    expect(bad.err).toContain("Review add-on refused");
  });
});

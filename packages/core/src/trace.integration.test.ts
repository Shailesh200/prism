import { createFixture } from "@repo-prism/test-support";
import { describe, expect, it } from "vitest";
import { Prism } from "./prism.js";

describe("workspace traceToCode (M-108 C6)", () => {
  it("maps in-repo frames to symbol and commits, lists the rest as outside the repo", async () => {
    const fixture = await createFixture({ name: "m108-trace" });
    try {
      await fixture.write(
        "package.json",
        JSON.stringify({ name: "trace-fixture", version: "0.0.0" }),
      );
      await fixture.write(
        "src/users.ts",
        [
          "export function fetchUser(id: string) {",
          "  const row = load(id);",
          "  return row.name;",
          "}",
          "function load(id: string) {",
          "  return undefined as unknown as { name: string };",
          "}",
          "",
        ].join("\n"),
      );
      await fixture.write(
        "src/api.ts",
        'import { fetchUser } from "./users.js";\nexport const handler = () => fetchUser("1");\n',
      );
      await fixture.write(
        "tools/job.py",
        "def run():\n    raise ValueError()\n",
      );
      fixture.commit("add users");

      const opened = Prism.create().openRepository(fixture.root);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;
      const indexed = await opened.value.index();
      expect(indexed.ok).toBe(true);

      const trace = [
        "TypeError: Cannot read properties of undefined (reading 'name')",
        "    at fetchUser (/home/runner/work/x/x/src/users.ts:3:14)",
        "    at handler (/home/runner/work/x/x/src/api.ts:2:30)",
        "    at node:internal/main/run_main_module:28:49",
        '  File "/ci/x/tools/job.py", line 2, in run',
      ].join("\n");
      const result = await opened.value.traceToCode(trace);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const { frames, top, blast } = result.value;
      expect(frames.map((f) => [f.path, f.inRepo])).toEqual([
        ["src/users.ts", true],
        ["src/api.ts", true],
        [undefined, false],
        ["tools/job.py", true],
      ]);
      expect(frames[0]?.symbol).toMatchObject({ name: "fetchUser", line: 1 });
      expect(frames[0]?.commits[0]?.subject).toBe("add users");
      expect(top).toBe(0);
      expect(blast?.affectedFiles.map((f) => f.path)).toContain("src/api.ts");
    } finally {
      await fixture.cleanup();
    }
  });
});

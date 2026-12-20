import { describe, expect, it } from "vitest";
import { downloadPublishedCli } from "./install.js";

describe("downloadPublishedCli", () => {
  it("accepts a clean npm install", () => {
    expect(
      downloadPublishedCli(() => ({ status: 0, stdout: "", stderr: "" })).ok,
    ).toBe(true);
  });

  it("reports npm's last line when the download fails", () => {
    const result = downloadPublishedCli(() => ({
      status: 1,
      stdout: "",
      stderr: "npm ERR! code E404\nnpm ERR! 404 not found",
    }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain("404 not found");
  });
});

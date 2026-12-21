import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildSoftImpactIndex } from "./soft-impact.js";

const FIXTURE = join(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../fixtures/m109-devops",
);

function listFiles(root: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, prefix || "."))) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(join(root, rel)).isDirectory())
      out.push(...listFiles(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

const index = buildSoftImpactIndex({
  workspaceRoot: FIXTURE,
  filePaths: listFiles(FIXTURE),
});

function reasons(from: string, to: string): string[] {
  return index.edges
    .filter((e) => e.from === from && e.to === to)
    .map((e) => e.reason);
}

describe("DevOps soft edges (M-109)", () => {
  it("docker-compose: build dockerfile, env_file and bind mounts; named volumes skipped", () => {
    expect(reasons("docker-compose.yml", "Dockerfile")).toContain(
      "compose build",
    );
    expect(reasons("docker-compose.yml", "config/web.env")).toContain(
      "compose env_file",
    );
    expect(reasons("docker-compose.yml", "config/app.conf")).toContain(
      "compose bind mount",
    );
    expect(
      index.edges.some(
        (e) => e.from === "docker-compose.yml" && e.to.includes("data"),
      ),
    ).toBe(false);
  });

  it("Dockerfile COPY sources stay linked", () => {
    expect(reasons("Dockerfile", "package.json")).toContain(
      "Dockerfile COPY/ADD source",
    );
  });

  it("Terraform: module source → module files; var./local./resource refs → declaring file", () => {
    expect(reasons("infra/main.tf", "infra/modules/net/main.tf")).toContain(
      "Terraform module source",
    );
    expect(reasons("infra/main.tf", "infra/variables.tf")).toContain(
      "Terraform var.region",
    );
    expect(reasons("infra/variables.tf", "infra/main.tf")).toContain(
      "Terraform aws_s3_bucket.logs",
    );
    // local.prefix is declared in the same file: no self edge.
    expect(reasons("infra/main.tf", "infra/main.tf")).toEqual([]);
  });

  it("Kustomize resources and generator files; Helm .Values reads", () => {
    expect(reasons("k8s/kustomization.yaml", "k8s/deployment.yaml")).toContain(
      "kustomize resources",
    );
    expect(reasons("k8s/kustomization.yaml", "k8s/app.properties")).toContain(
      "kustomize configMapGenerator",
    );
    const helm = index.edges.find(
      (e) =>
        e.from === "chart/templates/deployment.yaml" &&
        e.to === "chart/values.yaml",
    );
    expect(helm?.evidence).toEqual([".Values.replicas", ".Values.image.tag"]);
  });

  it("CI: local actions, run scripts by bare name, GitLab local includes", () => {
    expect(
      reasons(
        ".github/workflows/deploy.yml",
        ".github/actions/setup/action.yml",
      ),
    ).toContain("CI uses local action");
    expect(
      reasons(".github/workflows/deploy.yml", "scripts/deploy.sh"),
    ).toContain("CI run step references path");
    expect(reasons(".gitlab-ci.yml", "ci/templates.yml")).toContain(
      "CI include local",
    );
  });

  it("Sass: @use partial, @import extensionless, ~workspace package", () => {
    expect(reasons("styles/main.scss", "styles/_base.scss")).toEqual([
      "CSS @use",
    ]);
    expect(reasons("styles/main.scss", "styles/_vars.scss")).toEqual([
      "CSS @import",
    ]);
    expect(reasons("styles/main.scss", "packages/ui/theme.scss")).toEqual([
      "CSS @import",
    ]);
  });
});

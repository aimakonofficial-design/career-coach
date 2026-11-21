import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = path.resolve(import.meta.dirname, "../scripts/ci/content-exec-needed.sh");
const needed = (...files: string[]) => {
  const result = spawnSync("bash", [script], { input: files.join("\n"), encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
};

describe("does a change need the job that runs course code?", () => {
  it.each([
    ["content/courses/w01-python-that-runs-unattended/quiz.en.json"],
    ["content/tracks/frontier.json"],
    ["content/schemas/not-executed.json"],
    ["scripts/content/pyodide-pool.ts"],
    ["scripts/content/execute.ts"],
    ["src/content/py-harness.ts"],
    ["src/content/rules/quiz.ts"],
    ["tests/content-execute.pyodide.test.ts"],
    ["tests/pyodide-pool.pyodide.test.ts"],
    ["tests/fixtures/content/courses/w01-fixture-course/quiz.en.json"],
    ["vitest.pyodide.config.mts"],
    ["pnpm-lock.yaml"],
    ["package.json"],
    [".github/workflows/ci.yml"],
    [".github/workflows/content-exec.yml"],
    ["scripts/ci/content-exec-needed.sh"],
  ])("yes for %s", (file) => {
    expect(needed(file)).toBe("true");
    expect(needed("README.md", file, "src/app/[locale]/page.tsx")).toBe("true");
  });

  it.each([
    [["src/app/[locale]/courses/[courseId]/page.tsx", "messages/en.json", "e2e/course.spec.ts"]],
    [["src/server/content.ts", "tests/content-store.test.ts".replace("content-", "store-")]],
    [["docs/content-spec.md", "docs/decisions/0006-content-validation-runtime.md", "CLAUDE.md"]],
    [["prisma/schema.prisma", "src/server/repositories/users.ts"]],
    [[".github/workflows/content-links.yml", ".github/workflows/nightly-backup.yml"]],
    // Names that merely contain the words do not count.
    [["docs/content/notes.md", "src/components/content/content-html.tsx", "my-package.json.md"]],
  ])("no for %j", (files) => {
    expect(needed(...files)).toBe("false");
  });

  it("no for an empty change", () => {
    expect(needed()).toBe("false");
  });
});

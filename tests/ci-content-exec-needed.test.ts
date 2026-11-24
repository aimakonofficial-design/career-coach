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
    // The fixture server's content (plan item FX1).
    ["tests/fixtures/content/e2e/courses/w02-fixture-second/screens.ru.json"],
    ["vitest.pyodide.config.mts"],
    ["pnpm-lock.yaml"],
    ["package.json"],
    [".github/workflows/ci.yml"],
    [".github/workflows/content-exec.yml"],
    ["scripts/ci/content-exec-needed.sh"],
    [".github/workflows/content-nightly.yml"],
    ["pnpm-workspace.yaml"],
    ["tsconfig.json"],
    // The validator reads the list of locales from here.
    ["src/i18n/locales.ts"],
    // Any Pyodide test, wherever it is and whatever it is called.
    ["tests/anything.pyodide.test.ts"],
    ["tests/sub/folder/x.pyodide.test.ts"],
    ["tests/py-harness.test.ts"],
    ["tests/verify-wheels.test.ts"],
    ["tests/stubs/server-only.ts"],
    // Unit tests of the content code: broader than strictly needed, on the safe side.
    ["tests/content-store.test.ts"],
  ])("yes for %s", (file) => {
    expect(needed(file)).toBe("true");
    expect(needed("README.md", file, "src/app/[locale]/page.tsx")).toBe("true");
  });

  it.each([
    [["src/app/[locale]/courses/[courseId]/page.tsx", "messages/en.json", "e2e/course.spec.ts"]],
    [["src/server/content.ts", "src/server/auth.ts", "tests/messages.test.ts"]],
    [["src/i18n/navigation.ts", "src/i18n/request.ts", "tsconfig.json.bak"]],
    [["docs/content-spec.md", "docs/decisions/0006-content-validation-runtime.md", "CLAUDE.md"]],
    [["prisma/schema.prisma", "src/server/repositories/users.ts"]],
    [[".github/workflows/content-links.yml", ".github/workflows/nightly-backup.yml"]],
    // Names that merely contain the words do not count.
    [["docs/content/notes.md", "src/components/content/content-html.tsx", "my-package.json.md"]],
  ])("no for %j", (files) => {
    expect(needed(...files)).toBe("false");
  });

  it("yes for a content path that git quotes, and with Windows line endings", () => {
    expect(needed('"content/courses/a/\\321\\204\\320\\260\\320\\271\\320\\273.json"')).toBe(
      "true",
    );
    expect(needed('"content/courses/a/say \\"hi\\".json"')).toBe("true");
    expect(needed("package.json\r", "README.md\r")).toBe("true");
    expect(needed("pnpm-lock.yaml\r")).toBe("true");
  });

  it("reads a very long list to the end", () => {
    const many = Array.from({ length: 50_000 }, (_, i) => `src/app/file-${i}.tsx`);
    expect(needed("content/tracks/frontier.json", ...many)).toBe("true");
    expect(needed(...many)).toBe("false");
  });

  it("no for an empty change", () => {
    expect(needed()).toBe("false");
  });

  it("a file moved out of a watched folder still counts when renames are listed as two changes", () => {
    // What `git diff --no-renames --name-only` prints for such a move.
    expect(needed("content/courses/w01-x/quiz.en.json", "docs/quiz.en.json")).toBe("true");
    // What it would print with rename detection: the workflow must not use that form.
    expect(needed("docs/quiz.en.json")).toBe("false");
  });
});

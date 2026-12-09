import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = path.resolve(import.meta.dirname, "../scripts/ci/content-exec-needed.sh");
const needed = (...files: string[]) => {
  const result = spawnSync("bash", [script], { input: files.join("\n"), encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
};

// Plan item CI4 (the owner's decisions 1b of 2026-12-08 and 2026-12-09, decision 0025): the
// job runs for a path only if its own commands execute or import it, or read it as the
// content they check. The list lives in one place, scripts/ci/content-exec-needed.sh;
// tests/ci-content-exec-graph.test.ts proves it against the job's import graph.
describe("does a change need the job that runs course code?", () => {
  it.each([
    // 1. content, and its schemas
    ["content/courses/w01-python-that-runs-unattended/quiz.en.json"],
    ["content/tracks/frontier.json"],
    ["content/schemas/not-executed.json"],
    // 2. the fixture content the job validates and the Pyodide tests copy
    ["tests/fixtures/content/courses/w01-fixture-course/quiz.en.json"],
    ["tests/fixtures/content/e2e/courses/w02-fixture-second/screens.ru.json"],
    // 3. the validator and the code that executes Python, file by file
    ["scripts/content/validate.ts"],
    ["scripts/content/discover.ts"],
    ["scripts/content/report.ts"],
    ["scripts/content/link-status.ts"],
    ["scripts/content/pyodide-pool.ts"],
    ["scripts/content/execute.ts"],
    ["scripts/content/pyodide-worker.mjs"],
    ["scripts/content/python-parse.ts"],
    ["scripts/content/assert-scan-worker.mjs"],
    ["scripts/content/verify-wheels.ts"],
    // 4. the validator's rules and the harness, file by file, and every rule
    ["src/content/py-harness.ts"],
    ["src/content/types.ts"],
    ["src/content/schema-validator.ts"],
    ["src/content/rules/quiz.ts"],
    ["src/content/rules/a-new-rule.ts"],
    // 5. the validator reads the list of locales from here
    ["src/i18n/locales.ts"],
    // 6. what `pnpm test:content` runs: any Pyodide test and its one helper
    ["tests/content-execute.pyodide.test.ts"],
    ["tests/pyodide-pool.pyodide.test.ts"],
    ["tests/anything.pyodide.test.ts"],
    ["tests/sub/folder/x.pyodide.test.ts"],
    ["tests/py-harness-session.ts"],
    // 7. how those tests and the validator are compiled and resolved
    ["vitest.pyodide.config.mts"],
    ["tsconfig.json"],
    // 8. Pyodide's version and packages, tsx, vitest, ajv (a patch changes the lock file's hash)
    ["package.json"],
    ["pnpm-lock.yaml"],
    ["pnpm-workspace.yaml"],
    // 8b. `pnpm install` runs `prisma generate`, which executes this file
    ["prisma.config.ts"],
    // 8c. pnpm's configuration and install hooks, should either ever exist
    [".npmrc"],
    [".pnpmfile.cjs"],
    // 9. the job's own steps
    [".github/workflows/content-exec.yml"],
  ])("yes for %s", (file) => {
    expect(needed(file)).toBe("true");
    expect(needed("README.md", file, "src/app/[locale]/page.tsx")).toBe("true");
  });

  // Deliberately out (ruling for CI4, section 2): the job runs none of these files.
  it.each([
    ["scripts/ci/runner-journeys.json"],
    ["scripts/ci/fixture-journeys.json"],
    ["scripts/ci/content-exec-needed.sh"],
    ["scripts/ci/lighthouse-lesson.ts"],
    ["tests/content-rules.test.ts"],
    ["tests/content-store.test.ts"],
    ["tests/py-harness.test.ts"],
    ["tests/verify-wheels.test.ts"],
    [".github/workflows/ci.yml"],
    [".github/workflows/content-nightly.yml"],
    ["src/runner/worker-source.ts"],
    ["scripts/pyodide/core-files.json"],
    ["public/robots.txt"],
    ["patches/x.patch"],
    // Nothing the job runs imports these (2026-12-09 trace).
    ["tests/stubs/server-only.ts"],
    ["scripts/content/build.ts"],
    ["scripts/content/check-urls.ts"],
    ["scripts/content/kept-ids.ts"],
    ["scripts/content/out-dir.ts"],
    ["scripts/content/a-new-script.ts"],
    ["src/content/compile.ts"],
    ["src/content/compiled.ts"],
    ["src/content/deliverable-id.ts"],
    ["src/content/fallback.ts"],
    ["src/content/fingerprint.ts"],
    ["src/content/sanitize.ts"],
    ["src/content/types.ts.bak"],
    ["prisma/schema.prisma"],
  ])("no for %s", (file) => {
    expect(needed(file)).toBe("false");
    expect(needed("README.md", file, "src/app/[locale]/page.tsx")).toBe("false");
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

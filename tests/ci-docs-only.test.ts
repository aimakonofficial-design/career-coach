import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Plan item CI4 (decision 0025): a pull request whose changed files are all markdown outside
// the course content skips the Playwright jobs, the migrations job and course code. The script
// answers "true" only then; in every other case the full run happens.
const script = path.resolve(import.meta.dirname, "../scripts/ci/docs-only.sh");
const docsOnly = (input: string) => {
  const result = spawnSync("bash", [script], { input, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
};
const lines = (...paths: string[]) => `${paths.join("\n")}\n`;

describe("is a change documentation only?", () => {
  it.each([
    [["docs/a.md"]],
    [["CLAUDE.md", ".claude/agents/x.md"]],
    [["README.md", "docs/plans/phase-2.md", "docs/decisions/0025-x.md"]],
    // A space inside a name is printed as it is by git (core.quotepath=off quotes only
    // control characters, a double quote and a backslash).
    [["docs/meeting notes.md"]],
  ])("yes for %j", (paths) => {
    expect(docsOnly(lines(...paths))).toBe("true\n");
    // Without the last newline too.
    expect(docsOnly(paths.join("\n"))).toBe("true\n");
  });

  it.each([
    ["empty input", ""],
    ["only blank lines", "\n\n"],
    ["course content in markdown", lines("content/x/lesson.md")],
    ["fixture content in markdown", lines("tests/fixtures/content/x.md")],
    ["any file under tests/fixtures", lines("docs/a.md", "tests/fixtures/notes.md")],
    ["upper-case extension", lines("a.MD")],
    ["mdx", lines("a.mdx")],
    ["a name that only contains .md", lines("a.md.ts")],
    ["a path git quotes", lines('"docs/\\321\\204.md"')],
    ["a space after .md", lines("docs/a.md ")],
    ["a space before the extension's dot", lines("docs/a .md.txt")],
    ["a prototype", lines("docs/p.html")],
    [
      "one .ts among a hundred .md",
      lines(...Array.from({ length: 100 }, (_, i) => `docs/${i}.md`), "src/x.ts"),
    ],
    ["carriage returns", "docs/a.md\r\nREADME.md\r\n"],
    ["a markdown file and a workflow", lines("docs/a.md", ".github/workflows/ci.yml")],
  ])("no for %s", (_, input) => {
    expect(docsOnly(input)).toBe("false\n");
  });

  it("reads a very long list to the end", () => {
    const many = Array.from({ length: 50_000 }, (_, i) => `docs/file-${i}.md`);
    expect(docsOnly(lines(...many))).toBe("true\n");
    expect(docsOnly(lines(...many, "src/app/page.tsx"))).toBe("false\n");
  });
});

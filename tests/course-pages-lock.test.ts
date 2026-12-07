import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Issue #103 (security, conditions for K1, J1, X1) and security S3 on #154: every page under a
// course asks whether the course opens (`getCourse`), then whether it is locked (`lockOf`),
// before it reads anything of a lesson or the learner's progress in it. A source rule, in the
// style of tests/import-rules.test.ts: it reads the text, so it is a pin, not a proof.
const courseDir = path.join(__dirname, "..", "src", "app", "[locale]", "courses", "[courseId]");
const READERS = [
  ".getScreens(",
  ".getScreen(",
  ".lessonState(",
  ".courseState(",
  ".lessonsLocale(",
];

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return pages(full);
    return entry.name === "page.tsx" ? [full] : [];
  });
}

/** Each exported function of a page, by name, as its own text. */
function functionsOf(source: string): { name: string; body: string }[] {
  const starts = [...source.matchAll(/export (?:default )?async function (\w+)/g)];
  return starts.map((match, i) => ({
    name: match[1] ?? "",
    body: source.slice(match.index, starts[i + 1]?.index ?? source.length),
  }));
}

/** What breaks the order in one function, or null. */
function orderProblem(body: string): string | null {
  const read = READERS.map((reader) => body.indexOf(reader)).filter((at) => at >= 0);
  if (read.length === 0) return null;
  const course = body.indexOf(".getCourse(");
  const lock = body.indexOf(".lockOf(");
  const first = Math.min(...read);
  if (course < 0 || course > first) return "reads a lesson or a row before getCourse";
  if (lock < 0 || lock > first) return "reads a lesson or a row before lockOf";
  if (course > lock) return "asks lockOf before getCourse";
  return null;
}

describe("pages under a course ask getCourse, then lockOf, before reading a lesson or a row", () => {
  const found = pages(courseDir);

  it("finds the course page and the lesson page", () => {
    const names = found.map((file) => path.relative(courseDir, file)).sort();
    expect(names).toEqual(["lessons/[n]/page.tsx", "page.tsx"]);
  });

  it.each(found.map((file) => [path.relative(courseDir, file), file]))("%s", (_name, file) => {
    const fns = functionsOf(readFileSync(file, "utf8"));
    expect(fns.length).toBeGreaterThan(0);
    for (const { name, body } of fns) expect(orderProblem(body), name).toBeNull();
  });

  it("the course page reads no lesson at all: only titles (getCourse) and their language", () => {
    const source = readFileSync(path.join(courseDir, "page.tsx"), "utf8");
    expect(source).not.toContain(".getScreens(");
    expect(source).not.toContain(".getScreen(");
  });

  it("the rule notices each way of breaking it", () => {
    const ok = "a.getCourse(x); await a.lockOf(x); a.getScreen(x)";
    expect(orderProblem(ok)).toBeNull();
    expect(orderProblem("a.getScreen(x); a.getCourse(x); a.lockOf(x)")).not.toBeNull();
    expect(orderProblem("a.getCourse(x); a.courseState(x); a.lockOf(x)")).not.toBeNull();
    expect(orderProblem("a.getCourse(x); a.lessonState(x)")).not.toBeNull();
    expect(orderProblem("a.lockOf(x); a.getCourse(x); a.lessonsLocale(x)")).not.toBeNull();
    expect(orderProblem("nothing read")).toBeNull();
    const two = functionsOf(
      "export async function generateMetadata() { a.getScreen(x) }\nexport default async function P() { a.getCourse(x); a.lockOf(x) }",
    );
    expect(two.map(({ name }) => name)).toEqual(["generateMetadata", "P"]);
    expect(orderProblem(two[0]?.body ?? "")).not.toBeNull();
  });
});

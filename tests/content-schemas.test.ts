import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidators, type SchemaIssue } from "@/content/schema-validator";
import {
  contentKinds,
  type ContentKind,
  type CourseSource,
  type QuizSource,
  type ScreensSource,
} from "@/content/types";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

const schemas = Object.fromEntries(
  contentKinds.map((kind) => [
    kind,
    readJson(path.join(root, "content/schemas", `${kind}.schema.json`)),
  ]),
) as Record<ContentKind, object>;
const validators = createSchemaValidators(schemas);

const fixtureDir = path.join(root, "tests/fixtures/content");
const fixtureCourse = path.join(fixtureDir, "courses/w01-fixture-course");
const fixture = <T>(file: string) => structuredClone(readJson(path.join(fixtureCourse, file)) as T);
const text = (issues: SchemaIssue[]) => issues.map((i) => `${i.path} ${i.message}`).join("\n");

describe("fixture content is valid", () => {
  it.each([
    ["course", "course.json"],
    ["screens", "screens.en.json"],
    ["quiz", "quiz.en.json"],
    ["practice", "practice.en.json"],
  ] as const)("%s: %s", (kind, file) => {
    expect(text(validators.check(kind, fixture(file)))).toBe("");
  });

  it("track", () => {
    expect(
      text(validators.check("track", readJson(path.join(fixtureDir, "tracks/fixture.json")))),
    ).toBe("");
  });

  it("narrows the type", () => {
    const data: unknown = fixture("course.json");
    expect(validators.is("course", data) && data.title.en).toBe("Fixture course");
  });
});

describe("quiz schema rejects", () => {
  const broken = (change: (quiz: QuizSource) => void) => {
    const quiz = fixture<QuizSource>("quiz.en.json");
    change(quiz);
    return text(validators.check("quiz", quiz));
  };

  it("nine items", () => {
    expect(broken((q) => void q.pop())).toMatch(/fewer than 10 items \(has 9\)/);
  });
  it("eleven items", () => {
    expect(broken((q) => void q.push(q[0]!))).toMatch(/more than 10 items \(has 11\)/);
  });
  it("three options", () => {
    expect(broken((q) => void (q[0] as unknown[][])[1]!.pop())).toMatch(/^\/0\/1 .*fewer than 4/m);
  });
  it("duplicate options", () => {
    expect(
      broken((q) => void ((q[0] as unknown[][])[1]![1] = (q[0] as unknown[][])[1]![0])),
    ).toMatch(/\/0\/1 .*duplicate/);
  });
  it("correctIndex 4", () => {
    expect(broken((q) => void ((q[0] as unknown[])[2] = 4))).toMatch(/^\/0\/2 must be <= 3/m);
  });
  it("an unknown key on an output item, naming the key", () => {
    expect(broken((q) => void ((q[6] as unknown as Record<string, string>).hint = "x"))).toMatch(
      /^\/6 unknown key "hint"/m,
    );
  });
  it("an output item with no answers", () => {
    expect(broken((q) => void ((q[6] as { answers: string[] }).answers = []))).toMatch(
      /^\/6\/answers /m,
    );
  });
  it('an item whose type marker is not "out"', () => {
    expect(broken((q) => void ((q[6] as { t: string }).t = "mc"))).toMatch(
      /^\/6\/t must be "out"/m,
    );
  });
  it("an empty question", () => {
    expect(broken((q) => void ((q[0] as unknown[])[0] = ""))).toMatch(/^\/0\/0 /m);
  });
});

describe("course schema rejects", () => {
  const broken = (change: (course: CourseSource) => void) => {
    const course = fixture<CourseSource>("course.json");
    change(course);
    return text(validators.check("course", course));
  };

  it.each(["W01-Upper", "w1-short-week", "w01_underscore", "w01-", "intro"])("the id %s", (id) => {
    expect(broken((c) => void (c.id = id))).toMatch(/^\/id must match pattern/m);
  });
  it("a missing English title", () => {
    expect(broken((c) => void delete (c.title as Partial<CourseSource["title"]>).en)).toMatch(
      /^\/title missing "en"/m,
    );
  });
  it("an unknown locale", () => {
    expect(broken((c) => void ((c.title as Record<string, string>).de = "Kurs"))).toMatch(
      /^\/title unknown key "de"/m,
    );
  });
  it("an unknown deliverable kind, listing the allowed ones", () => {
    expect(broken((c) => void ((c.deliverables.en[0]!.kind as string) = "play"))).toMatch(
      /\/deliverables\/en\/0\/kind must be one of: learn, build, read, ship, watch/,
    );
  });
  it("a resource that is not a web address", () => {
    expect(broken((c) => void (c.deliverables.en[0]!.resources[0]![1] = "ftp://x"))).toMatch(
      /\/deliverables\/en\/0\/resources\/0\/1 /,
    );
  });
});

describe("screens schema", () => {
  const check = (change: (screens: ScreensSource) => void) => {
    const screens = fixture<ScreensSource>("screens.en.json");
    change(screens);
    return text(validators.check("screens", screens));
  };

  it("accepts an exercise without tests (rule S3 reports it, not the schema)", () => {
    expect(check((s) => void delete s[1]!.exercise!.tests)).toBe("");
  });
  it("accepts an example that does not say whether it is runnable yet", () => {
    expect(check((s) => void delete s[1]!.example!.runnable)).toBe("");
  });
  it("rejects runnable: true without an output", () => {
    expect(check((s) => void (s[1]!.example!.output = null))).toMatch(/^\/1\/example\/output /m);
  });
  it("rejects runnable: false without a reason", () => {
    expect(check((s) => void delete s[3]!.example!.why_not_runnable)).toMatch(
      /^\/3\/example missing "why_not_runnable"/m,
    );
  });
  it("rejects a reason on a runnable example", () => {
    expect(check((s) => void (s[1]!.example!.why_not_runnable = "x"))).not.toBe("");
  });
  it("rejects an unknown output_match", () => {
    expect(check((s) => void ((s[2]!.example!.output_match as string) = "contains"))).toMatch(
      /output_match must be one of: exact, endswith/,
    );
  });
  it("rejects an unknown key on an exercise", () => {
    expect(
      check((s) => void ((s[1]!.exercise as unknown as Record<string, string>).test = "x")),
    ).toMatch(/^\/1\/exercise unknown key "test"/m);
  });
  it("rejects a screen without the example key", () => {
    expect(check((s) => void delete (s[0] as Partial<ScreensSource[number]>).example)).toMatch(
      /^\/0 missing "example"/m,
    );
  });
});

describe("practice and track schemas reject", () => {
  it("two practice tasks", () => {
    const practice = fixture<unknown[]>("practice.en.json").slice(0, 2);
    expect(text(validators.check("practice", practice))).toMatch(/fewer than 3 items/);
  });
  it("an unknown track visibility", () => {
    const track = readJson(path.join(fixtureDir, "tracks/fixture.json")) as Record<string, unknown>;
    expect(text(validators.check("track", { ...track, visibility: "private" }))).toMatch(
      /^\/visibility must be one of: public, internal/m,
    );
  });
});

describe("the real content package matches the schemas", () => {
  const coursesDir = path.join(root, "content/courses");
  const courseIds = readdirSync(coursesDir).filter((name) => !name.startsWith("."));
  const failures: string[] = [];
  let checked = 0;

  const check = (kind: ContentKind, file: string) => {
    checked += 1;
    const issues = validators.check(kind, readJson(file));
    if (issues.length > 0) failures.push(`${path.relative(root, file)}\n${text(issues)}`);
  };

  it("has 62 courses", () => {
    expect(courseIds).toHaveLength(62);
  });

  it("every course, quiz, practice, screens and track file validates", () => {
    check("track", path.join(root, "content/tracks/frontier.json"));
    for (const id of courseIds) {
      const dir = path.join(coursesDir, id);
      check("course", path.join(dir, "course.json"));
      for (const locale of ["en", "ru", "uz"]) {
        for (const kind of ["quiz", "practice", "screens"] as const) {
          const file = path.join(dir, `${kind}.${locale}.json`);
          if (existsSync(file)) check(kind, file);
        }
      }
    }
    expect(failures.join("\n\n")).toBe("");
    // 1 track + 62 courses + 124 quizzes + 124 practice files + at least Course 1's screens.
    expect(checked).toBeGreaterThanOrEqual(312);
  });
});

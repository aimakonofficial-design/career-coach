import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createSchemaValidators, type SchemaIssue } from "@/content/schema-validator";
import {
  contentKinds,
  type ContentKind,
  type CourseSource,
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
/** The complete list, so an extra or misleading line fails the test. */
const lines = (issues: SchemaIssue[]) => issues.map((i) => `${i.path} ${i.message}`);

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

describe("quiz schema rejects, with exactly one actionable line", () => {
  type Loose = Record<string, unknown> & unknown[];
  const broken = (change: (quiz: Loose[]) => void) => {
    const quiz = fixture<Loose[]>("quiz.en.json");
    change(quiz);
    return lines(validators.check("quiz", quiz));
  };

  it.each([
    ["nine items", (q: Loose[]) => void q.pop(), " must NOT have fewer than 10 items (has 9)"],
    [
      "eleven items",
      (q: Loose[]) => void q.push(q[0]!),
      " must NOT have more than 10 items (has 11)",
    ],
    [
      "three options",
      (q: Loose[]) => void (q[0]![1] as string[]).pop(),
      "/0/1 must NOT have fewer than 4 items (has 3)",
    ],
    [
      "five options",
      (q: Loose[]) => void (q[0]![1] as string[]).push("e"),
      "/0/1 must NOT have more than 4 items (has 5)",
    ],
    ["correctIndex 4", (q: Loose[]) => void (q[0]![2] = 4), "/0/2 must be <= 3"],
    ["correctIndex as text", (q: Loose[]) => void (q[0]![2] = "1"), "/0/2 must be integer"],
    [
      "a multiple-choice item with a fifth element",
      (q: Loose[]) => void q[0]!.push("extra"),
      "/0 must NOT have more than 4 items (has 5)",
    ],
    [
      "an unknown key on an output item",
      (q: Loose[]) => void (q[6]!.hint = "x"),
      '/6 unknown key "hint"',
    ],
    ["a misspelled key", (q: Loose[]) => void delete q[6]!.expl, '/6 missing "expl"'],
    ["a type marker that is not out", (q: Loose[]) => void (q[6]!.t = "mc"), '/6/t must be "out"'],
    [
      "an output item with no answers",
      (q: Loose[]) => void (q[6]!.answers = []),
      "/6/answers must NOT have fewer than 1 items (has 0)",
    ],
    ["an empty question", (q: Loose[]) => void (q[0]![0] = ""), "/0/0 must not be blank"],
    [
      "a question that is only spaces",
      (q: Loose[]) => void (q[0]![0] = " \n\t"),
      "/0/0 must not be blank",
    ],
    [
      "an item that is neither form",
      (q: Loose[]) => void (q[3] = 7 as unknown as Loose),
      "/3 must be object",
    ],
  ])("%s", (_name, change, expected) => {
    expect(broken(change)).toEqual([expected]);
  });

  it("duplicate options", () => {
    const [line, ...rest] = broken(
      (q) => void ((q[0]![1] as string[])[1] = (q[0]![1] as string[])[0]!),
    );
    expect(line).toMatch(/^\/0\/1 lists "[^"]+" more than once$/);
    expect(rest).toEqual([]);
  });

  it("a root that is not a list", () => {
    expect(lines(validators.check("quiz", { items: [] }))).toEqual([" must be array"]);
  });
});

describe("retired-courses schema (owner, 2026-11-24)", () => {
  const check = (data: unknown) => lines(validators.check("retired-courses", data));
  it("accepts a list of course ids, empty or not", () => {
    expect(check({ retired_course_ids: [] })).toEqual([]);
    expect(check({ retired_course_ids: ["w07-gone", "w08-also-gone"] })).toEqual([]);
  });
  it("rejects a malformed id, a repeated id and anything else", () => {
    expect(check({ retired_course_ids: ["intro"] })).toEqual([
      "/retired_course_ids/0 must be a course id: w, two digits, then lowercase words joined by hyphens (w01-like-this)",
    ]);
    expect(check({ retired_course_ids: ["w07-gone", "w07-gone"] })).toEqual([
      '/retired_course_ids lists "w07-gone" more than once',
    ]);
    expect(check({ retired_course_ids: [], note: "x" })).toEqual(
      ['unknown key "note"'].map((m) => ` ${m}`),
    );
    expect(check({})).toEqual([' missing "retired_course_ids"']);
  });
});

describe("course schema rejects", () => {
  const broken = (change: (course: CourseSource) => void) => {
    const course = fixture<CourseSource>("course.json");
    change(course);
    return lines(validators.check("course", course));
  };

  it.each(["W01-Upper", "w1-short-week", "w01_underscore", "w01-", "intro"])("the id %s", (id) => {
    const result = broken((c) => void (c.id = id));
    expect(result).toHaveLength(1);
    expect(result[0]).toMatch(/^\/id must be a course id: /);
  });
  it("a missing English title", () => {
    expect(broken((c) => void delete (c.title as Partial<CourseSource["title"]>).en)).toEqual([
      '/title missing "en"',
    ]);
  });
  it("an unknown locale", () => {
    expect(broken((c) => void ((c.title as Record<string, string>).de = "Kurs"))).toEqual([
      '/title unknown key "de"',
    ]);
  });
  it("an unknown deliverable kind, listing the allowed ones", () => {
    expect(broken((c) => void ((c.deliverables.en[0]!.kind as string) = "play"))).toEqual([
      "/deliverables/en/0/kind must be one of: learn, build, read, ship, watch",
    ]);
  });
  describe("a deliverable id (plan item DK1)", () => {
    const id = (value: string) => broken((c) => void (c.deliverables.ru![0]!.id = value));
    const at = "/deliverables/ru/0/id";
    const shape = `${at} must be a deliverable id: lowercase letters and digits, words joined by single hyphens, starting with a letter (d01, setup-2)`;
    const digit = `${at} must contain a digit (d01, not a bare word)`;

    it.each([
      ["upper case", "D01"],
      ["an underscore", "d_01"],
      ["a leading digit", "1d"],
      ["a trailing hyphen", "d01-"],
      ["two hyphens", "d--01"],
    ])("with %s", (_, value) => {
      expect(id(value)).toEqual([shape]);
    });
    it("with no digit, for that reason alone", () => {
      for (const value of ["intro", "constructor", "prototype", "then", "setup-guide"]) {
        expect(id(value), value).toEqual([digit]);
      }
    });
    it("of one character, and of 25", () => {
      expect(id("d")).toEqual([digit, `${at} must be at least 2 characters long (has 1)`]);
      expect(id("7")).toEqual([shape, `${at} must be at least 2 characters long (has 1)`]);
      expect(id(`d${"0".repeat(24)}`)).toEqual([
        `${at} must be at most 24 characters long (has 25)`,
      ]);
    });
    it("accepts 2 and 24 characters", () => {
      for (const value of ["d1", "d01", "setup-2", `d${"0".repeat(23)}`, "a1-b-c"]) {
        expect(id(value), value).toEqual([]);
      }
    });
    it("missing, in any locale", () => {
      expect(broken((c) => void delete (c.deliverables.ru![0] as { id?: string }).id)).toEqual([
        '/deliverables/ru/0 missing "id": give each deliverable a stable id such as "d01" (docs/content-spec.md, section 1.1)',
      ]);
    });
    it("a 41st deliverable", () => {
      const result = broken((c) => {
        const first = c.deliverables.en[0]!;
        c.deliverables.en = Array.from({ length: 41 }, (_, i) => ({ ...first, id: `d${i + 1}` }));
      });
      expect(result).toEqual(["/deliverables/en must NOT have more than 40 items (has 41)"]);
      expect(
        broken((c) => {
          const first = c.deliverables.en[0]!;
          c.deliverables.en = Array.from({ length: 40 }, (_, i) => ({ ...first, id: `d${i + 1}` }));
        }),
      ).toEqual([]);
    });
    it("a retired id with the same rules, each listed once", () => {
      expect(broken((c) => void (c.retired_deliverable_ids = ["d07", "x9"]))).toEqual([]);
      expect(broken((c) => void (c.retired_deliverable_ids = ["Old1"]))).toEqual([
        "/retired_deliverable_ids/0 must be a deliverable id: lowercase letters and digits, words joined by single hyphens, starting with a letter (d01, setup-2)",
      ]);
      expect(broken((c) => void (c.retired_deliverable_ids = ["d07", "d07"]))).toEqual([
        '/retired_deliverable_ids lists "d07" more than once',
      ]);
    });
  });
  it("a resource that is not a web address", () => {
    const result = broken((c) => void (c.deliverables.en[0]!.resources[0]![1] = "ftp://x"));
    expect(result).toHaveLength(1);
    expect(result[0]).toMatch(
      /^\/deliverables\/en\/0\/resources\/0\/1 must be a web address starting with http/,
    );
  });
  it("a project with no deliverables key, without suggesting null", () => {
    expect(broken((c) => void (c.project.en = {} as CourseSource["project"]["en"]))).toEqual([
      '/project/en missing "deliverables"',
    ]);
  });
  it("zero hours and a fractional week", () => {
    expect(broken((c) => void ((c.hours = 0), (c.week = 1.5)))).toEqual([
      "/week must be integer",
      "/hours must be > 0",
    ]);
  });
  it("a prerequisite that is not a course id", () => {
    const result = broken((c) => void (c.prerequisites = ["python basics"]));
    expect(result).toHaveLength(1);
    expect(result[0]).toMatch(/^\/prerequisites\/0 must be a course id: /);
  });
  it("home_track must be a track id, in plain words; a blank phase is blank", () => {
    expect(
      broken((c) => void ((c.home_track = "Frontier Track"), (c.home_track_phase = "  "))),
    ).toEqual([
      "/home_track must be an id: lowercase letters, digits and single hyphens (not a display name)",
      "/home_track_phase must not be blank",
    ]);
  });
  it("accepts fractional hours and Uzbek text", () => {
    expect(broken((c) => void ((c.hours = 1.5), (c.title.uz = "Kurs")))).toEqual([]);
  });
});

describe("screens schema", () => {
  const check = (change: (screens: ScreensSource) => void) => {
    const screens = fixture<ScreensSource>("screens.en.json");
    change(screens);
    return lines(validators.check("screens", screens));
  };
  const loose = (value: unknown) => value as Record<string, unknown>;

  it("accepts an exercise without tests (rule S3 reports it, not the schema)", () => {
    expect(check((s) => void delete s[1]!.exercise!.tests)).toEqual([]);
  });
  it("accepts an example that does not say whether it is runnable yet", () => {
    expect(check((s) => void delete s[1]!.example!.runnable)).toEqual([]);
  });
  it("accepts a runnable example that prints nothing", () => {
    expect(check((s) => void (s[1]!.example!.output = ""))).toEqual([]);
  });
  it("rejects runnable: true without an output", () => {
    expect(check((s) => void (s[1]!.example!.output = null))).toEqual([
      "/1/example/output must be string",
    ]);
  });
  it("rejects runnable: false without a reason", () => {
    expect(check((s) => void delete s[3]!.example!.why_not_runnable)).toEqual([
      '/3/example missing "why_not_runnable"',
    ]);
  });
  it("rejects a reason on a runnable example, naming the key", () => {
    expect(check((s) => void (s[1]!.example!.why_not_runnable = "x"))).toEqual([
      '/1/example/why_not_runnable "why_not_runnable" is not allowed here',
    ]);
  });
  it("rejects runnable given as text", () => {
    expect(check((s) => void (loose(s[1]!.example).runnable = "true"))).toEqual([
      "/1/example/runnable must be boolean",
    ]);
  });
  it("rejects an unknown output_match and output_stream", () => {
    expect(
      check((s) => {
        loose(s[2]!.example).output_match = "contains";
        loose(s[2]!.example).output_stream = "STDERR";
      }),
    ).toEqual([
      "/2/example/output_stream must be one of: stdout, stderr",
      "/2/example/output_match must be one of: exact, endswith",
    ]);
  });
  it("rejects an example without code, without suggesting null", () => {
    expect(check((s) => void delete loose(s[1]!.example).code)).toEqual([
      '/1/example missing "code"',
    ]);
  });
  it("rejects a misspelled key on an exercise", () => {
    expect(check((s) => void (loose(s[1]!.exercise).test = "x"))).toEqual([
      '/1/exercise unknown key "test"',
    ]);
  });
  it("rejects a screen without the example key", () => {
    expect(check((s) => void delete loose(s[0]).example)).toEqual(['/0 missing "example"']);
  });
  it("rejects tests that are only blank lines", () => {
    expect(check((s) => void (s[1]!.exercise!.tests = "\n\n"))).toEqual([
      "/1/exercise/tests must not be blank",
    ]);
  });
  it("test_messages maps messages to non-blank text", () => {
    expect(
      check((s) => void (s[1]!.exercise!.test_messages = { "must be 6": "должно быть 6" })),
    ).toEqual([]);
    expect(check((s) => void (s[1]!.exercise!.test_messages = {}))).toEqual([
      "/1/exercise/test_messages must NOT have fewer than 1 properties",
    ]);
    expect(check((s) => void (s[1]!.exercise!.test_messages = { a: " " }))).toEqual([
      "/1/exercise/test_messages/a must not be blank",
    ]);
  });
  it("rejects an empty file", () => {
    expect(lines(validators.check("screens", []))).toEqual([
      " must NOT have fewer than 1 items (has 0)",
    ]);
  });
});

describe("practice and track schemas reject", () => {
  const track = () =>
    structuredClone(
      readJson(path.join(fixtureDir, "tracks/fixture.json")) as Record<string, unknown>,
    );

  it("two practice tasks, and five", () => {
    const practice = fixture<unknown[]>("practice.en.json");
    expect(lines(validators.check("practice", practice.slice(0, 2)))).toEqual([
      " must NOT have fewer than 3 items (has 2)",
    ]);
    expect(lines(validators.check("practice", [...practice, practice[0], practice[1]]))).toEqual([
      " must NOT have more than 4 items (has 5)",
    ]);
  });
  it("an unknown track visibility", () => {
    expect(lines(validators.check("track", { ...track(), visibility: "private" }))).toEqual([
      "/visibility must be one of: public, internal",
    ]);
  });
  it("a phase that lists a course twice, and a phase without its course list", () => {
    const twice = track() as { phases: { courses: string[] }[] };
    twice.phases[0]!.courses.push("w01-fixture-course");
    const result = lines(validators.check("track", twice));
    expect(result).toHaveLength(1);
    expect(result[0]).toMatch(/^\/phases\/0\/courses lists "w01-fixture-course" more than once$/);

    const missing = track() as { phases: Record<string, unknown>[] };
    delete missing.phases[0]!.courses;
    expect(lines(validators.check("track", missing))).toEqual(['/phases/0 missing "courses"']);
  });
  it("assumes is an optional list of course ids", () => {
    expect(lines(validators.check("track", { ...track(), assumes: [] }))).toEqual([]);
    expect(lines(validators.check("track", { ...track(), assumes: ["w00-intro"] }))).toEqual([]);
    expect(
      lines(validators.check("track", { ...track(), assumes: ["Intro", "w00-a", "w00-a"] })),
    ).toEqual([
      "/assumes/0 must be a course id: w, two digits, then lowercase words joined by hyphens (w01-like-this)",
      '/assumes lists "w00-a" more than once',
    ]);
  });
  it("the old model: a top-level course list on a track, a phase on a course", () => {
    expect(
      lines(validators.check("track", { ...track(), courses: ["w01-fixture-course"] })),
    ).toEqual([' unknown key "courses"']);
    const course = { ...fixture<Record<string, unknown>>("course.json"), phase: "p0" };
    expect(lines(validators.check("course", course))).toEqual([' unknown key "phase"']);
  });
});

describe("issues carry the failing keyword", () => {
  it("for grouping in the validator report", () => {
    expect(validators.check("quiz", [])).toEqual([
      { path: "", message: "must NOT have fewer than 10 items (has 0)", keyword: "minItems" },
    ]);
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

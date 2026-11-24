import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checklistOf, checklistProblems, isDeliverableId } from "@/content/deliverable-id";
import { createSchemaValidators } from "@/content/schema-validator";
import {
  contentKinds,
  type ContentKind,
  type CourseSource,
  type Deliverable,
} from "@/content/types";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
const validators = createSchemaValidators(
  Object.fromEntries(
    contentKinds.map((kind) => [
      kind,
      readJson(path.join(root, "content/schemas", `${kind}.schema.json`)),
    ]),
  ) as Record<ContentKind, object>,
);
const fixture = readJson(
  path.join(root, "tests/fixtures/content/courses/w01-fixture-course/course.json"),
) as CourseSource;

const item = (id: string, kind: Deliverable["kind"] = "build") => ({ id, kind });

describe("isDeliverableId (plan item DK1)", () => {
  const samples = [
    "d01",
    "d1",
    "setup-2",
    "a1-b-c",
    `d${"0".repeat(23)}`,
    "D01",
    "d_01",
    "1d",
    "d01-",
    "d--01",
    "intro",
    "constructor",
    "__proto__",
    "toString",
    "d",
    "7",
    `d${"0".repeat(24)}`,
    "",
    "d01\n",
    "build-0123456789ab",
  ];

  it("agrees with the schema's definition on every sample", () => {
    for (const id of samples) {
      const course = structuredClone(fixture);
      course.deliverables.en[0]!.id = id;
      course.deliverables.ru![0]!.id = id;
      const schemaSays = validators.check("course", course).length === 0;
      expect(isDeliverableId(id), JSON.stringify(id)).toBe(schemaSays);
    }
    expect(samples.filter(isDeliverableId)).toEqual([
      "d01",
      "d1",
      "setup-2",
      "a1-b-c",
      `d${"0".repeat(23)}`,
      "build-0123456789ab",
    ]);
  });

  it("matches a predicate built from the schema's own pattern and limits", () => {
    const schema = readJson(path.join(root, "content/schemas/course.schema.json")) as {
      $defs: {
        deliverableId: { minLength: number; maxLength: number; allOf: { pattern: string }[] };
        deliverables: { maxItems: number };
      };
    };
    const { minLength, maxLength, allOf } = schema.$defs.deliverableId;
    const patterns = allOf.map(({ pattern }) => new RegExp(pattern, "u"));
    const fromSchema = (id: string) =>
      id.length >= minLength && id.length <= maxLength && patterns.every((p) => p.test(id));
    const alphabet = ["a", "z", "0", "9", "-", "_", "A", ".", " "];
    const generated = alphabet.flatMap((x) =>
      alphabet.flatMap((y) => [x + y, `d${x}${y}`, `${x}1${y}`]),
    );
    for (const id of [...samples, ...generated]) {
      expect(isDeliverableId(id), JSON.stringify(id)).toBe(fromSchema(id));
    }
    expect(
      checklistOf(
        Array.from({ length: schema.$defs.deliverables.maxItems }, (_, i) => item(`d${i + 1}`)),
      ),
    ).toBeDefined();
    expect(
      checklistOf(
        Array.from({ length: schema.$defs.deliverables.maxItems + 1 }, (_, i) => item(`d${i + 1}`)),
      ),
    ).toBeUndefined();
  });

  it("is false for what is not a string", () => {
    for (const value of [undefined, null, 1, ["d01"], { id: "d01" }]) {
      expect(isDeliverableId(value)).toBe(false);
    }
  });
});

describe("checklistOf", () => {
  it("keys each item by its id alone, in the content's order", () => {
    expect(checklistOf([item("d02", "learn"), item("d01", "ship")])).toEqual([
      { key: "d02", kind: "learn" },
      { key: "d01", kind: "ship" },
    ]);
    expect(checklistOf([])).toEqual([]);
  });

  it("gives no checklist for a course whose ids fail the rules, rather than pass them through", () => {
    expect(checklistOf(undefined)).toBeUndefined();
    expect(checklistOf([item("d01"), item("D02")])).toBeUndefined();
    expect(checklistOf([item("d01"), item("constructor")])).toBeUndefined();
    expect(checklistOf([item("d01"), item("d01")])).toBeUndefined();
    expect(checklistOf([{ kind: "build" } as Deliverable])).toBeUndefined();
    const forty = Array.from({ length: 40 }, (_, i) => item(`d${i + 1}`));
    expect(checklistOf(forty)).toHaveLength(40);
    expect(checklistOf([...forty, item("d41")])).toBeUndefined();
  });

  it("gives every course in content/ a checklist", () => {
    const dir = path.join(root, "content/courses");
    let courses = 0;
    for (const id of readdirSync(dir)) {
      let source: CourseSource;
      try {
        source = readJson(path.join(dir, id, "course.json")) as CourseSource;
      } catch {
        continue;
      }
      courses += 1;
      const items = checklistOf(source.deliverables.en);
      expect(
        items?.map((entry) => entry.key),
        id,
      ).toEqual(source.deliverables.en.map((_, i) => `d${String(i + 1).padStart(2, "0")}`));
    }
    expect(courses).toBe(62);
  });
});

describe("checklistProblems", () => {
  it("names each course and locale whose list gives no checklist", () => {
    const good = structuredClone(fixture);
    const bad = structuredClone(fixture);
    bad.deliverables.ru![0]!.id = "D01";
    expect(
      checklistProblems([
        { id: "w01-good", course: good },
        { id: "w02-bad", course: bad },
        { id: "w03-missing", course: null },
      ]),
    ).toEqual(["w02-bad · deliverables.ru: the ids give no checklist"]);
  });
});

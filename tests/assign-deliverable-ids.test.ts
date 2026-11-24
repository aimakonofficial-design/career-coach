import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assignDeliverableIds, assignInTree } from "../scripts/content/assign-deliverable-ids";

const item = (kind: string, title: string) => ({
  kind,
  title,
  note: "Ünïcode — “quotes” \\ and `code`",
  resources: [["label", "https://example.test/a"]],
});

/** A course.json as the content files are written: one-space indent, no final newline. */
const course = (deliverables: Record<string, unknown[]>, extra: Record<string, unknown> = {}) =>
  JSON.stringify(
    { id: "w01-x", week: 1, title: { en: "T" }, deliverables, project: { en: null }, ...extra },
    null,
    1,
  );

const idLine = /^\s*"id": "d[0-9]{2}",$/;

describe("assignDeliverableIds (plan item DK1, run once)", () => {
  it("writes d01, d02, ... into every locale's list, in order, as each item's first field", () => {
    const before = course({
      en: [item("learn", "A"), item("build", "B")],
      ru: [item("learn", "А"), item("build", "Б")],
    });
    const { text, changed } = assignDeliverableIds(before);
    expect(changed).toBe(true);
    const parsed = JSON.parse(text) as { deliverables: Record<string, Record<string, unknown>[]> };
    for (const locale of ["en", "ru"]) {
      const list = parsed.deliverables[locale] ?? [];
      expect(list.map((d) => d.id)).toEqual(["d01", "d02"]);
      for (const d of list) expect(Object.keys(d)[0]).toBe("id");
    }
  });

  it("adds only id lines: every other byte, the indentation and the missing final newline stay", () => {
    const before = course({ en: [item("learn", "A"), item("ship", "B"), item("read", "C")] });
    const { text } = assignDeliverableIds(before);
    expect(text.endsWith("}")).toBe(true);
    const added = text.split("\n").filter((line) => idLine.test(line));
    expect(added).toHaveLength(3);
    expect(
      text
        .split("\n")
        .filter((line) => !idLine.test(line))
        .join("\n"),
    ).toBe(before);
  });

  it("changes nothing on a second run", () => {
    const once = assignDeliverableIds(
      course({ en: [item("learn", "A")], uz: [item("learn", "Á")] }),
    );
    const twice = assignDeliverableIds(once.text);
    expect(twice.changed).toBe(false);
    expect(twice.text).toBe(once.text);
  });

  it("refuses a file that is not in the canonical form rather than reformat it", () => {
    const tabbed = JSON.stringify(JSON.parse(course({ en: [item("learn", "A")] })), null, "\t");
    expect(() => assignDeliverableIds(tabbed)).toThrow(/canonical/);
    expect(() => assignDeliverableIds(`${course({ en: [item("learn", "A")] })}\n`)).toThrow(
      /canonical/,
    );
  });

  it("never renumbers: a course that already has some ids, or other ids, is refused", () => {
    const partial = course({ en: [{ id: "d01", ...item("learn", "A") }, item("build", "B")] });
    expect(() => assignDeliverableIds(partial)).toThrow(/already/);
    const other = course({ en: [{ id: "d02", ...item("learn", "A") }] });
    expect(() => assignDeliverableIds(other)).toThrow(/already/);
  });

  it("refuses more than 99 items rather than write a three-digit id", () => {
    const many = Array.from({ length: 100 }, (_, i) => item("learn", `T${i}`));
    expect(() => assignDeliverableIds(course({ en: many }))).toThrow(/99/);
  });
});

describe("assignInTree", () => {
  const temps: string[] = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("rewrites each course.json under courses/ and reports how many it changed", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ids-"));
    temps.push(root);
    for (const id of ["w01-a", "w02-b"]) {
      mkdirSync(path.join(root, id));
      writeFileSync(path.join(root, id, "course.json"), course({ en: [item("learn", id)] }));
    }
    mkdirSync(path.join(root, "notes"));
    expect(assignInTree(root)).toEqual({ files: 2, changed: 2 });
    expect(assignInTree(root)).toEqual({ files: 2, changed: 0 });
    const written = JSON.parse(readFileSync(path.join(root, "w01-a", "course.json"), "utf8")) as {
      deliverables: { en: { id: string }[] };
    };
    expect(written.deliverables.en[0]?.id).toBe("d01");
  });
});

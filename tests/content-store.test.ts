import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildContent } from "../scripts/content/build";
import { createContentStore } from "@/server/content";

const repo = path.resolve(import.meta.dirname, "..");
const course = "w01-fixture-course";
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(change?: (courseDir: string, root: string) => void): { root: string; out: string } {
  const root = mkdtempSync(path.join(tmpdir(), "content-build-"));
  temps.push(root);
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  change?.(path.join(root, "courses", course), root);
  return { root, out: path.join(root, ".content") };
}

describe("content store", () => {
  const store = () => {
    const { root, out } = tree();
    buildContent(root, out);
    return createContentStore(out);
  };

  it("lists courses in track order and returns one course per locale", () => {
    const content = store();
    expect(content.listCourses("en").map((c) => c.id)).toEqual([course]);
    expect(content.getCourse("ru", course)?.title).toBe("Тестовый курс");
    expect(content.getTrack("fixture")).toMatchObject({
      visibility: "internal",
      assumes: [],
      phases: [{ id: "p0", courses: [course] }],
    });
  });

  it("returns a lesson by its 1-based number, with the total and the language it is in", () => {
    const content = store();
    expect(content.getScreen("uz", course, "2")).toMatchObject({
      screen: { n: 2, title: "Doubling a number" },
      total: 4,
      sourceLocale: "en",
    });
    expect(content.getScreen("en", course, 4)?.screen.n).toBe(4);
  });

  it.each(["0", "5", "-1", "1.5", "abc", "01", "1e0", " 1", "", "99999"])(
    "lesson number %j does not exist",
    (n) => {
      expect(store().getScreen("en", course, n)).toBeNull();
    },
  );

  it.each([
    "w09-unknown",
    "../tracks",
    `${course}/../${course}`,
    "..",
    "",
    "__proto__",
    "constructor",
  ])("course id %j is not found and reads no file", (id) => {
    const content = store();
    expect(content.getCourse("en", id)).toBeNull();
    expect(content.getScreens("en", id)).toBeNull();
    expect(content.getScreen("en", id, "1")).toBeNull();
    expect(content.getTrack(id)).toBeNull();
  });

  it("an unknown locale is not found", () => {
    expect(store().getCourse("de" as "en", course)).toBeNull();
  });

  it("says what to run when nothing has been built", () => {
    const { root } = tree();
    expect(() => createContentStore(path.join(root, "nope")).listCourses("en")).toThrow(
      /Run "pnpm content:build" first/,
    );
  });
});

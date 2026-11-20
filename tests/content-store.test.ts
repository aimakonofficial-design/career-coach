import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildContent } from "../scripts/content/build";
import { createContentStore } from "@/server/content";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

/** Makes the next read of a file whose path ends with `suffix` fail as if it were not there. */
function missOnce(suffix: string, before?: () => void) {
  let done = false;
  const real = vi.mocked(readFileSync).getMockImplementation()!;
  vi.mocked(readFileSync).mockImplementation(((...args: Parameters<typeof readFileSync>) => {
    if (!done && String(args[0]).endsWith(suffix)) {
      done = true;
      before?.();
      throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
    }
    return real(...args);
  }) as typeof readFileSync);
}

const repo = path.resolve(import.meta.dirname, "..");
const course = "w01-fixture-course";
const temps: string[] = [];
afterEach(() => {
  vi.mocked(readFileSync).mockReset();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(change?: (courseDir: string, root: string) => void): { root: string; out: string } {
  const base = mkdtempSync(path.join(tmpdir(), "content-store-"));
  temps.push(base);
  const root = path.join(base, "content");
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true });
  change?.(path.join(root, "courses", course), root);
  return { root, out: path.join(base, ".content") };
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
    // The fixture track is internal: it is not handed out unless asked for.
    expect(content.getTrack("fixture")).toBeNull();
    expect(content.getTrack("fixture", { internal: true })).toMatchObject({
      visibility: "internal",
      assumes: [],
      phases: [{ id: "p0", courses: [course] }],
    });
  });

  it("hands out a public track without being asked", () => {
    const { root, out } = tree((_dir, base) => {
      const file = path.join(base, "tracks", "fixture.json");
      const track = JSON.parse(readFileSync(file, "utf8")) as { visibility: string };
      track.visibility = "public";
      writeFileSync(file, JSON.stringify(track));
    });
    expect(buildContent(root, out).ok).toBe(true);
    expect(createContentStore(out).getTrack("fixture")).toMatchObject({ visibility: "public" });
  });

  it("picks up a rebuild, and does not remember a miss from the instant a build swaps the folder", () => {
    const { root, out } = tree();
    buildContent(root, out);
    const content = createContentStore(out);
    expect(content.getCourse("en", course)?.title).toBe("Fixture course");
    // A course without screens is an ordinary miss.
    rmSync(path.join(root, "courses", course, "screens.en.json"));
    utimesSync(path.join(root, "courses", course), new Date(), new Date());
    const next = new Date(Date.now() + 5000);
    buildContent(root, out);
    utimesSync(path.join(out, "manifest.json"), next, next);
    expect(content.getScreens("en", course)).toBeNull();
    expect(content.getCourse("en", course)?.has.screens).toBe(false);
    // With the folder gone for longer than an instant, the store says what to run; once
    // it is back the same store reads on.
    const aside = `${out}.aside`;
    renameSync(out, aside);
    expect(() => content.getCourse("en", course)).toThrow(/Run "pnpm content:build" first/);
    renameSync(aside, out);
    expect(content.getCourse("en", course)?.title).toBe("Fixture course");
  });

  it("a build that finishes during a read is read instead; the miss is not remembered", () => {
    const { root, out } = tree();
    buildContent(root, out);
    const content = createContentStore(out);
    expect(content.listCourses("en")).toHaveLength(1); // the store has seen this build
    const file = path.join("ru", "courses", course, "course.json");
    // The file is not there at the moment of the read, and by then a newer build is in place.
    const later = new Date(Date.now() + 5000);
    missOnce(file, () => utimesSync(path.join(out, "manifest.json"), later, later));
    expect(content.getCourse("ru", course)?.title).toBe("Тестовый курс");
    expect(content.getCourse("ru", course)?.title).toBe("Тестовый курс");
  });

  it("a file that is missing for an instant within one build is looked for once more", () => {
    const { root, out } = tree();
    buildContent(root, out);
    const content = createContentStore(out);
    missOnce(path.join("ru", "courses", course, "course.json"));
    expect(content.getCourse("ru", course)?.title).toBe("Тестовый курс");
  });

  it("a compiled file that is not JSON is an error that names the file", () => {
    const { root, out } = tree();
    buildContent(root, out);
    writeFileSync(path.join(out, "en", "courses", course, "course.json"), "{ not json");
    expect(() => createContentStore(out).getCourse("en", course)).toThrow(
      /Compiled content file en\/courses\/w01-fixture-course\/course\.json in .* is not valid JSON/,
    );
  });

  it("a store that has never seen a build fails at once, without waiting", () => {
    const { root } = tree();
    const started = Date.now();
    expect(() => createContentStore(path.join(root, "nope")).listCourses("en")).toThrow(
      /Run "pnpm content:build" first/,
    );
    expect(Date.now() - started).toBeLessThan(50);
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

  it.each(["de", "EN", "../en", "en/courses/x/..", "", "__proto__"])(
    "locale %j is not found and lists nothing",
    (locale) => {
      const content = store();
      expect(content.getCourse(locale as "en", course)).toBeNull();
      expect(content.getScreens(locale as "en", course)).toBeNull();
      expect(content.listCourses(locale as "en")).toEqual([]);
    },
  );

  it.each([NaN, 1.5, 0, -1, Infinity, ["1"], [1], { toString: () => "1" }])(
    "lesson number %j given as something other than a whole number or its text does not exist",
    (n) => {
      expect(store().getScreen("en", course, n as number)).toBeNull();
    },
  );

  it("a crafted track id reads nothing, also when internal tracks are asked for", () => {
    const content = store();
    vi.mocked(readFileSync).mockClear(); // forget what the build itself read
    for (const id of [`../en/courses/${course}/answers`, "../manifest", "..", ""]) {
      expect(content.getTrack(id, { internal: true })).toBeNull();
    }
    const read = vi.mocked(readFileSync).mock.calls.map((call) => String(call[0]));
    expect(read.filter((file) => /answers|quiz|practice/.test(file))).toEqual([]);
  });

  it("says what to run when nothing has been built", () => {
    const { root } = tree();
    expect(() => createContentStore(path.join(root, "nope")).listCourses("en")).toThrow(
      /Run "pnpm content:build" first/,
    );
  });
});

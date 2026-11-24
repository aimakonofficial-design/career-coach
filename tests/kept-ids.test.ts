import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkKeptIds, idsOf, keptIdProblems } from "../scripts/content/kept-ids";

const course = (ids: string[], retired?: string[]) =>
  JSON.stringify({
    id: "w01-a",
    deliverables: {
      en: ids.map((id) => ({ id, kind: "build", title: id })),
      ru: ids.map((id) => ({ id, kind: "build", title: id })),
    },
    ...(retired ? { retired_deliverable_ids: retired } : {}),
  });

describe("idsOf", () => {
  it("reads every locale's ids and the retired list", () => {
    expect(idsOf(course(["d01", "d02"], ["d03"]))).toEqual({
      live: ["d01", "d02"],
      retired: ["d03"],
    });
  });
  it("reads a course from before ids (main before DK1) as having none", () => {
    const old = JSON.stringify({ deliverables: { en: [{ kind: "learn", title: "x" }] } });
    expect(idsOf(old)).toEqual({ live: [], retired: [] });
  });
  it("counts an id in any locale, so a translation cannot drop one silently", () => {
    const text = JSON.stringify({
      deliverables: { en: [{ id: "d01" }], ru: [{ id: "d09" }] },
    });
    expect(idsOf(text).live.sort()).toEqual(["d01", "d09"]);
  });
});

describe("keptIdProblems (plan item DK1, rule 12)", () => {
  const base = { "w01-a": { live: ["d01", "d02", "d03"], retired: ["d04"] } };

  it("passes when every published id is still live or retired", () => {
    expect(keptIdProblems(base, base)).toEqual([]);
    const moved = { "w01-a": { live: ["d03", "d01", "d05"], retired: ["d04", "d02"] } };
    expect(keptIdProblems(base, moved)).toEqual([]);
  });

  it("refuses an id removed without being retired, and a renamed id", () => {
    const head = { "w01-a": { live: ["d01", "d03", "intro-2"], retired: ["d04"] } };
    expect(keptIdProblems(base, head)).toEqual([
      'w01-a: deliverable id "d02" is on main but no longer in course.json; an id is never changed or removed: keep it, or move it to retired_deliverable_ids',
    ]);
  });

  it("refuses an id taken off the retired list (never un-retired)", () => {
    const head = { "w01-a": { live: ["d01", "d02", "d03", "d04"], retired: [] } };
    expect(keptIdProblems(base, head)).toEqual([
      'w01-a: retired deliverable id "d04" is on main but no longer in retired_deliverable_ids; a retired id stays retired and is never used again',
    ]);
  });

  it("refuses a course whose course.json is gone unless its id is retired (never renamed)", () => {
    expect(keptIdProblems(base, {})).toEqual([
      "course w01-a is on main, but its course.json is gone; a published course id is never renamed (change its title instead), and a course is removed only by adding its id to content/retired-courses.json",
    ]);
  });

  it("passes a removed course only if the head retires its id, and keeps retired courses retired", () => {
    expect(keptIdProblems(base, {}, "main", { base: [], head: ["w01-a"] })).toEqual([]);
    const other = { "w09-z": { live: [], retired: [] } };
    expect(keptIdProblems(other, other, "main", { base: ["w05-old"], head: [] })).toEqual([
      "course w05-old is retired on main but no longer in retired-courses.json; a retired course id stays retired and is never used again",
    ]);
  });

  it("names the base it was given", () => {
    const head = { "w01-a": { live: ["d01", "d02", "d03"], retired: [] } };
    expect(keptIdProblems(base, head, "origin/main")).toEqual([
      'w01-a: retired deliverable id "d04" is on origin/main but no longer in retired_deliverable_ids; a retired id stays retired and is never used again',
    ]);
  });

  it("names the given base in every message, never a fixed 'main'", () => {
    const head = { "w01-a": { live: ["d01", "d03"], retired: [] } };
    const twoCourses = { ...base, "w02-b": { live: [], retired: [] } };
    expect(
      keptIdProblems(twoCourses, head, "release at abc1234", { base: ["w05-old"], head: [] }),
    ).toEqual([
      "course w05-old is retired on release at abc1234 but no longer in retired-courses.json; a retired course id stays retired and is never used again",
      'w01-a: deliverable id "d02" is on release at abc1234 but no longer in course.json; an id is never changed or removed: keep it, or move it to retired_deliverable_ids',
      'w01-a: retired deliverable id "d04" is on release at abc1234 but no longer in retired_deliverable_ids; a retired id stays retired and is never used again',
      "course w02-b is on release at abc1234, but its course.json is gone; a published course id is never renamed (change its title instead), and a course is removed only by adding its id to content/retired-courses.json",
    ]);
  });
});

describe("checkKeptIds against a git repository", () => {
  const temps: string[] = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("compares the working tree's course files with the base commit's", () => {
    const repo = mkdtempSync(path.join(tmpdir(), "kept-ids-"));
    temps.push(repo);
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], {
        cwd: repo,
        encoding: "utf8",
      }).trim();
    git("init", "-q");
    const file = (id: string, text: string) => {
      mkdirSync(path.join(repo, "content/courses", id), { recursive: true });
      writeFileSync(path.join(repo, "content/courses", id, "course.json"), text);
    };
    file("w01-a", course(["d01", "d02"]));
    file("w02-b", course(["d01"]));
    git("add", ".");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");

    expect(checkKeptIds(repo, base, "main")).toEqual({ compared: 2, problems: [] });
    file("w01-a", course(["d01"], ["d02"]));
    file("w03-c", course(["d01"]));
    // A new course has nothing published to compare.
    expect(checkKeptIds(repo, base, "main")).toEqual({ compared: 2, problems: [] });
    file("w02-b", course(["d02"]));
    expect(checkKeptIds(repo, base, "main").problems).toEqual([
      'w02-b: deliverable id "d01" is on main but no longer in course.json; an id is never changed or removed: keep it, or move it to retired_deliverable_ids',
    ]);
    file("w02-b", course(["d01"]));
    // A renamed folder: the old course is gone, and the new one is not compared.
    rmSync(path.join(repo, "content/courses/w02-b"), { recursive: true });
    file("w02-b-renamed", course(["d01"]));
    expect(checkKeptIds(repo, base, "main")).toEqual({
      compared: 1,
      problems: [
        "course w02-b is on main, but its course.json is gone; a published course id is never renamed (change its title instead), and a course is removed only by adding its id to content/retired-courses.json",
      ],
    });
    expect(checkKeptIds(repo, base).problems[0]).toContain(`is on ${base},`);
    // Retiring the old id makes the rename a removal plus a new course: it passes.
    writeFileSync(
      path.join(repo, "content/retired-courses.json"),
      JSON.stringify({ retired_course_ids: ["w02-b"] }),
    );
    expect(checkKeptIds(repo, base, "main")).toEqual({ compared: 1, problems: [] });
    git("add", ".");
    git("commit", "-q", "-m", "retire");
    const retiredBase = git("rev-parse", "HEAD");
    rmSync(path.join(repo, "content/retired-courses.json"));
    expect(checkKeptIds(repo, retiredBase, "main").problems).toEqual([
      "course w02-b is retired on main but no longer in retired-courses.json; a retired course id stays retired and is never used again",
    ]);
    // A retired list that is not a list of strings is an error of this check itself.
    for (const value of [
      '{"retired_course_ids": "w02-b"}',
      '{"retired_course_ids": [7]}',
      "{}",
      "[nope",
    ]) {
      writeFileSync(path.join(repo, "content/retired-courses.json"), value);
      const message =
        value === "[nope"
          ? "content/retired-courses.json: could not be read as JSON"
          : 'content/retired-courses.json: "retired_course_ids" must be a list of course ids';
      expect(checkKeptIds(repo, retiredBase, "main").problems[0], value).toBe(message);
    }
    writeFileSync(
      path.join(repo, "content/retired-courses.json"),
      JSON.stringify({ retired_course_ids: ["w02-b"] }),
    );
    // A course.json that is there but unreadable is reported once, as unreadable.
    writeFileSync(path.join(repo, "content/courses/w01-a/course.json"), "{ broken");
    expect(checkKeptIds(repo, retiredBase, "main")).toEqual({
      compared: 2,
      problems: ["w01-a: course.json could not be read as JSON"],
    });
    expect(() => checkKeptIds(repo, "0".repeat(40))).toThrow();
    expect(() => checkKeptIds(repo, "--output=/tmp/x")).toThrow(/not a commit/);
  });
});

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

  it("leaves a course that is not in the pull request to the other checks", () => {
    expect(keptIdProblems(base, {})).toEqual([]);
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

    expect(checkKeptIds(repo, base)).toEqual({ courses: 2, problems: [] });
    file("w01-a", course(["d01"], ["d02"]));
    file("w03-c", course(["d01"]));
    expect(checkKeptIds(repo, base)).toEqual({ courses: 2, problems: [] });
    file("w02-b", course(["d02"]));
    expect(checkKeptIds(repo, base).problems).toEqual([
      'w02-b: deliverable id "d01" is on main but no longer in course.json; an id is never changed or removed: keep it, or move it to retired_deliverable_ids',
    ]);
    expect(() => checkKeptIds(repo, "0".repeat(40))).toThrow();
  });
});

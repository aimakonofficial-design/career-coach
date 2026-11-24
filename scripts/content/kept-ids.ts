/**
 * pnpm content:kept-ids <base commit>
 * A published deliverable id is never changed or removed (plan item DK1, rule 12;
 * docs/content-spec.md, section 1.1). One tree cannot show that, so on a pull request this
 * compares each course.json with the base commit's: every id there must still be a live id
 * or in `retired_deliverable_ids`, and every retired id must still be retired.
 *
 * Reads files and runs `git ls-tree` and `git show`; no course code, no network, no secrets.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type CourseIds = { live: string[]; retired: string[] };

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** The ids a course.json holds: in any locale's list, and retired. */
export function idsOf(text: string): CourseIds {
  const course = JSON.parse(text) as {
    deliverables?: Record<string, { id?: unknown }[]>;
    retired_deliverable_ids?: unknown;
  };
  const lists = Object.values(course.deliverables ?? {}).filter(Array.isArray);
  const live = new Set(strings(lists.flat().map((item) => item?.id)));
  return { live: [...live], retired: strings(course.retired_deliverable_ids) };
}

export function keptIdProblems(
  base: Record<string, CourseIds>,
  head: Record<string, CourseIds>,
): string[] {
  const problems: string[] = [];
  for (const [course, before] of Object.entries(base)) {
    const after = head[course];
    if (!after) continue; // a removed course is not this check's question
    const live = new Set(after.live);
    const retired = new Set(after.retired);
    for (const id of before.live) {
      if (!live.has(id) && !retired.has(id)) {
        problems.push(
          `${course}: deliverable id "${id}" is on main but no longer in course.json; an id is never changed or removed: keep it, or move it to retired_deliverable_ids`,
        );
      }
    }
    for (const id of before.retired) {
      if (!retired.has(id)) {
        problems.push(
          `${course}: retired deliverable id "${id}" is on main but no longer in retired_deliverable_ids; a retired id stays retired and is never used again`,
        );
      }
    }
  }
  return problems;
}

/** Compares `<repo>/content/courses/*\/course.json` with the same files at `base`. */
export function checkKeptIds(repo: string, base: string): { courses: number; problems: string[] } {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const before: Record<string, CourseIds> = {};
  const files = git("ls-tree", "-r", "--name-only", base, "--", "content/courses").split("\n");
  for (const file of files) {
    const match = /^content\/courses\/([^/]+)\/course\.json$/.exec(file);
    if (match) before[match[1]!] = idsOf(git("show", `${base}:${file}`));
  }
  const after: Record<string, CourseIds> = {};
  const problems: string[] = [];
  const dir = path.join(repo, "content/courses");
  for (const id of Object.keys(before)) {
    const file = path.join(dir, id, "course.json");
    if (!existsSync(file)) continue;
    try {
      after[id] = idsOf(readFileSync(file, "utf8"));
    } catch {
      problems.push(`${id}: course.json could not be read as JSON`);
    }
  }
  // A course new in the pull request has nothing published to keep.
  return {
    courses: Object.keys(before).length,
    problems: [...problems, ...keptIdProblems(before, after)],
  };
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!base) {
    console.error("Deliverable ids: give the base commit, e.g. pnpm content:kept-ids origin/main");
    process.exitCode = 2;
  } else {
    try {
      const { courses, problems } = checkKeptIds(process.cwd(), base);
      for (const problem of problems) console.error(`  ${problem}`);
      console.log(
        problems.length === 0
          ? `Deliverable ids: every id of ${courses} published course files is kept.`
          : `Deliverable ids: ${problems.length} problem(s).`,
      );
      process.exitCode = problems.length === 0 ? 0 : 1;
    } catch (error) {
      console.error(`Deliverable ids: could not compare with ${base}: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
}

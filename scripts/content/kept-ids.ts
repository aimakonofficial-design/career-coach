/**
 * pnpm content:kept-ids <base commit>
 * A published deliverable id is never changed or removed (plan item DK1, rule 12;
 * docs/content-spec.md, section 1.1). One tree cannot show that, so on a pull request this
 * compares each course.json with the base commit's: every id there must still be a live id
 * or in `retired_deliverable_ids`, and every retired id must still be retired. A course on
 * the base whose course.json is gone (removed, or its folder renamed) is an error unless its
 * id is in content/retired-courses.json, and a course id retired on the base must stay on
 * that list (owner, 2026-11-24: a published course id is never renamed or reused).
 *
 * Reads files and runs `git ls-tree` and `git show`; no course code, no network, no secrets.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type CourseIds = { live: string[]; retired: string[] };
const RETIRED = "content/retired-courses.json";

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

/**
 * The ids in a retired-courses.json (owner, 2026-11-24). Throws unless the file is JSON whose
 * `retired_course_ids` is an array of strings, so this check never depends on the validator.
 */
export function retiredCoursesOf(text: string): string[] {
  let list: unknown;
  try {
    list = (JSON.parse(text) as { retired_course_ids?: unknown } | null)?.retired_course_ids;
  } catch {
    throw new Error("could not be read as JSON");
  }
  if (!Array.isArray(list) || strings(list).length !== list.length) {
    throw new Error('"retired_course_ids" must be a list of course ids');
  }
  return list as string[];
}

export function keptIdProblems(
  base: Record<string, CourseIds>,
  /** null: the course.json is there but unreadable (reported by the caller). */
  head: Record<string, CourseIds | null>,
  baseName = "main",
  retiredCourses: { base: string[]; head: string[] } = { base: [], head: [] },
): string[] {
  const problems: string[] = [];
  const retiredNow = new Set(retiredCourses.head);
  for (const course of retiredCourses.base) {
    if (!retiredNow.has(course)) {
      problems.push(
        `course ${course} is retired on ${baseName} but no longer in retired-courses.json; a retired course id stays retired and is never used again`,
      );
    }
  }
  for (const [course, before] of Object.entries(base)) {
    const after = head[course];
    if (after === null) continue;
    if (!after) {
      if (retiredNow.has(course)) continue; // removed on purpose
      problems.push(
        `course ${course} is on ${baseName}, but its course.json is gone; a published course id is never renamed (change its title instead), and a course is removed only by adding its id to content/retired-courses.json`,
      );
      continue;
    }
    const live = new Set(after.live);
    const retired = new Set(after.retired);
    for (const id of before.live) {
      if (!live.has(id) && !retired.has(id)) {
        problems.push(
          `${course}: deliverable id "${id}" is on ${baseName} but no longer in course.json; an id is never changed or removed: keep it, or move it to retired_deliverable_ids`,
        );
      }
    }
    for (const id of before.retired) {
      if (!retired.has(id)) {
        problems.push(
          `${course}: retired deliverable id "${id}" is on ${baseName} but no longer in retired_deliverable_ids; a retired id stays retired and is never used again`,
        );
      }
    }
  }
  return problems;
}

/**
 * Compares `<repo>/content/courses/*\/course.json` with the same files at `base`, and answers
 * how many courses were compared (present on both sides) and every problem.
 */
export function checkKeptIds(
  repo: string,
  base: string,
  baseName = base,
): { compared: number; problems: string[] } {
  if (base.startsWith("-")) throw new Error(`"${base}" is not a commit`);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const before: Record<string, CourseIds> = {};
  const listed = git(
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    "--end-of-options",
    base,
    "--",
    "content/courses",
    RETIRED,
  );
  const show = (file: string) => git("show", "--end-of-options", `${base}:${file}`);
  const retiredCourses = { base: [] as string[], head: [] as string[] };
  for (const file of listed.split("\0")) {
    const match = /^content\/courses\/([^/]+)\/course\.json$/.exec(file);
    if (match) before[match[1]!] = idsOf(show(file));
    if (file === RETIRED) retiredCourses.base = retiredCoursesOf(show(file));
  }
  const after: Record<string, CourseIds | null> = {};
  const problems: string[] = [];
  if (existsSync(path.join(repo, RETIRED))) {
    try {
      retiredCourses.head = retiredCoursesOf(readFileSync(path.join(repo, RETIRED), "utf8"));
    } catch (error) {
      problems.push(`${RETIRED}: ${(error as Error).message}`);
    }
  }
  const dir = path.join(repo, "content/courses");
  for (const id of Object.keys(before)) {
    const file = path.join(dir, id, "course.json");
    if (!existsSync(file)) continue; // reported by keptIdProblems
    try {
      after[id] = idsOf(readFileSync(file, "utf8"));
    } catch {
      after[id] = null;
      problems.push(`${id}: course.json could not be read as JSON`);
    }
  }
  // A course new in the pull request has nothing published to keep.
  return {
    compared: Object.values(after).filter(Boolean).length,
    problems: [...problems, ...keptIdProblems(before, after, baseName, retiredCourses)],
  };
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const usage =
    "Usage: pnpm content:kept-ids <base commit> [name]\n" +
    "Checks that every deliverable id in the base commit's course files is still a live or\n" +
    "retired id in the working tree (docs/content-spec.md, section 1.1). [name] is how\n" +
    "messages call the base (default: the commit as given).";
  const [base, name] = process.argv.slice(2);
  if (base === "--help" || base === "-h") {
    console.log(usage);
  } else if (!base || base.startsWith("-")) {
    console.error(`Deliverable ids: give the base commit, not "${base ?? ""}".\n${usage}`);
    process.exitCode = 2;
  } else {
    try {
      const { compared, problems } = checkKeptIds(process.cwd(), base, name ?? base);
      for (const problem of problems) console.error(`  ${problem}`);
      console.log(
        problems.length === 0
          ? `Deliverable ids: ${compared} course files compared with ${name ?? base}; every id is kept.`
          : `Deliverable ids: ${problems.length} problem(s); ${compared} course files compared with ${name ?? base}.`,
      );
      process.exitCode = problems.length === 0 ? 0 : 1;
    } catch (error) {
      console.error(`Deliverable ids: could not compare with ${base}: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
}

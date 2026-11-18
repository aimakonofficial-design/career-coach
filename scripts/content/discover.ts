/**
 * Reads the content tree from disk and applies the file-level rules:
 *   F1 every .json parses (UTF-8, no BOM)      F2 every file matches its schema
 *   F3 required files exist                    F4 screens.en.json missing ("lessons pending")
 *   F5 translation without English; unknown file
 *   F6 translation missing
 * Files that fail F1 or F2 are left out of the tree, so later rules never see broken data.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Finding } from "../../src/content/findings";
import { createSchemaValidators, type SchemaValidators } from "../../src/content/schema-validator";
import { localizedKinds, type ContentTree, type CourseEntry } from "../../src/content/tree";
import { contentKinds, type ContentKind, type ContentSourceByKind } from "../../src/content/types";
import { locales, type AppLocale } from "../../src/i18n/locales";

const translations = locales.filter((locale) => locale !== "en");
/** Not content, but allowed to sit next to it (the pedagogy reviewer's log). */
const allowedExtras = new Set(["review-log.md"]);

export type DiscoverResult = { tree: ContentTree; findings: Finding[] };

export function loadSchemas(root: string): SchemaValidators {
  const read = (kind: ContentKind) =>
    JSON.parse(readFileSync(path.join(root, "schemas", `${kind}.schema.json`), "utf8")) as object;
  return createSchemaValidators(
    Object.fromEntries(contentKinds.map((kind) => [kind, read(kind)])) as Record<
      ContentKind,
      object
    >,
  );
}

const visible = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => !name.startsWith("."))
        .sort()
    : [];

export function discover(
  root: string,
  schemas: SchemaValidators,
  options: { course?: string } = {},
): DiscoverResult {
  const findings: Finding[] = [];

  function readJson<K extends ContentKind>(
    kind: K,
    file: string,
    course: string | null,
  ): ContentSourceByKind[K] | null {
    const report = (rule: string, message: string, at?: string) =>
      findings.push({ level: "error", rule, course, file, at, message });
    const text = readFileSync(path.join(root, file), "utf8");
    if (text.charCodeAt(0) === 0xfeff) {
      report("F1", "starts with a byte-order mark; save as UTF-8 without BOM");
      return null;
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      report("F1", `is not valid JSON: ${(error as Error).message}`);
      return null;
    }
    const issues = schemas.check(kind, data);
    for (const issue of issues) report("F2", issue.message, issue.path || "/");
    return issues.length === 0 ? (data as ContentSourceByKind[K]) : null;
  }

  const tracks = visible(path.join(root, "tracks")).flatMap((name) => {
    const file = `tracks/${name}`;
    if (!name.endsWith(".json")) {
      findings.push({ level: "error", rule: "F5", course: null, file, message: "unknown file" });
      return [];
    }
    const track = readJson("track", file, null);
    return track ? [{ file, track }] : [];
  });
  if (tracks.length === 0) {
    findings.push({
      level: "error",
      rule: "F3",
      course: null,
      file: "tracks/",
      message: "no valid track file",
    });
  }

  const coursesDir = path.join(root, "courses");
  const courses: CourseEntry[] = [];
  for (const id of visible(coursesDir)) {
    if (options.course && options.course !== id) continue;
    if (!statSync(path.join(coursesDir, id)).isDirectory()) {
      findings.push({
        level: "error",
        rule: "F5",
        course: null,
        file: `courses/${id}`,
        message: "unknown file; a course is a folder",
      });
      continue;
    }
    const names = new Set(visible(path.join(coursesDir, id)));
    const rel = (name: string) => `courses/${id}/${name}`;
    const add = (level: Finding["level"], rule: string, name: string, message: string) =>
      findings.push({ level, rule, course: id, file: rel(name), message });
    const take = (name: string) => names.delete(name);

    const entry: CourseEntry = {
      id,
      course: null,
      quiz: {},
      practice: {},
      screens: {},
      lessonHtml: {},
    };

    if (take("course.json")) entry.course = readJson("course", rel("course.json"), id);
    else add("error", "F3", "course.json", "missing");

    for (const kind of [...localizedKinds, "lesson"] as const) {
      const fileName = (locale: AppLocale) =>
        kind === "lesson" ? `lesson.${locale}.html` : `${kind}.${locale}.json`;
      const present = Object.fromEntries(
        locales.map((locale) => [locale, take(fileName(locale))]),
      ) as Record<AppLocale, boolean>;

      for (const locale of locales) {
        if (!present[locale]) continue;
        const file = rel(fileName(locale));
        if (kind === "lesson") {
          entry.lessonHtml[locale] = readFileSync(path.join(root, file), "utf8");
        } else {
          const data = readJson(kind, file, id);
          if (data) (entry[kind] as Record<string, unknown>)[locale] = data;
        }
      }

      if (!present.en) {
        if (kind === "screens") {
          add("warning", "F4", fileName("en"), "lessons pending: this course has no screens yet");
        } else {
          add("error", "F3", fileName("en"), "missing");
        }
      }
      for (const locale of translations) {
        if (present[locale] && !present.en) {
          add("error", "F5", fileName(locale), `translation exists but ${fileName("en")} does not`);
        } else if (!present[locale] && present.en) {
          add(locale === "ru" ? "warning" : "info", "F6", fileName(locale), "not translated yet");
        }
      }
    }

    for (const name of names) {
      if (!allowedExtras.has(name)) add("error", "F5", name, "unknown file in a course folder");
    }
    courses.push(entry);
  }

  if (options.course && courses.length === 0) {
    findings.push({
      level: "error",
      rule: "F3",
      course: options.course,
      file: `courses/${options.course}`,
      message: "no such course folder",
    });
  }

  return { tree: { tracks, courses }, findings };
}

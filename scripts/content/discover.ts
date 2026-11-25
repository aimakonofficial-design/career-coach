/**
 * Reads the content tree from disk and applies the file-level rules:
 *   F1 every file is valid UTF-8 without a BOM; every .json parses and repeats no key
 *   F2 every .json matches its schema
 *   F3 required files exist                 F4 screens.en.json missing ("lessons pending")
 *   F5 translation without English; unknown file; not a regular file
 *   F6 translation missing
 *   L1 content/landing/exercise.en.json missing ("landing exercise pending", a warning)
 * Files that fail F1 or F2 are left out of the tree, and so is a translation
 * whose English file is missing or invalid: rules that compare a translation
 * with English can rely on `en` being present.
 */
import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import path from "node:path";
import type { Finding } from "../../src/content/findings";
import { findDuplicateKeys } from "../../src/content/json";
import { createSchemaValidators, type SchemaValidators } from "../../src/content/schema-validator";
import type { ContentTree, CourseEntry, PerLocale } from "../../src/content/tree";
import {
  contentKinds,
  type ContentKind,
  type ContentSourceByKind,
  type LandingSource,
} from "../../src/content/types";
import { locales, type AppLocale } from "../../src/i18n/locales";

const translations = locales.filter((locale) => locale !== "en");
/** Not content, but allowed to sit next to it (the pedagogy reviewer's log). */
const allowedExtras = new Set(["review-log.md"]);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type DiscoverResult = { tree: ContentTree; findings: Finding[] };

/** The schemas in `dir`: the tree's own `schemas` folder unless another is named (`--schemas`). */
export function loadSchemas(root: string, dir = path.join(root, "schemas")): SchemaValidators {
  const read = (kind: ContentKind): object => {
    const file = path.join(dir, `${kind}.schema.json`);
    try {
      return JSON.parse(readFileSync(file, "utf8")) as object;
    } catch (error) {
      throw new Error(`cannot load schema ${file}: ${(error as Error).message}`);
    }
  };
  const schemas = Object.fromEntries(contentKinds.map((kind) => [kind, read(kind)]));
  try {
    return createSchemaValidators(schemas as Record<ContentKind, object>);
  } catch (error) {
    throw new Error(`a schema in ${dir} is invalid: ${(error as Error).message}`);
  }
}

/** Directory entries by name, without dotfiles, in a stable order. */
function entries(dir: string): Map<string, Dirent> {
  if (!existsSync(dir)) return new Map();
  const visible = readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith("."));
  return new Map(visible.sort((a, b) => (a.name < b.name ? -1 : 1)).map((e) => [e.name, e]));
}

const notAFile = (entry: Dirent) =>
  entry.isSymbolicLink() ? "symbolic links are not allowed in content" : "expected a file";

export function discover(
  root: string,
  schemas: SchemaValidators,
  options: { course?: string } = {},
): DiscoverResult {
  const findings: Finding[] = [];
  const add = (
    level: Finding["level"],
    rule: string,
    course: string | null,
    file: string,
    message: string,
    at?: string,
  ) => findings.push({ level, rule, course, file, at, message });

  /** F1 for any text file. Returns null (and reports) when the file cannot be used. */
  function readText(file: string, course: string | null): string | null {
    let bytes: Buffer;
    try {
      bytes = readFileSync(path.join(root, file));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
      add("error", "F1", course, file, `cannot be read (${code})`);
      return null;
    }
    let text: string;
    try {
      text = utf8.decode(bytes);
    } catch {
      add("error", "F1", course, file, "is not valid UTF-8; save as UTF-8 without BOM");
      return null;
    }
    if (text.includes("\u0000")) {
      add("error", "F1", course, file, "contains NUL bytes (UTF-16?); save as UTF-8 without BOM");
      return null;
    }
    if (text.charCodeAt(0) === 0xfeff) {
      add("error", "F1", course, file, "starts with a byte-order mark; save as UTF-8 without BOM");
      return null;
    }
    if (text.trim() === "") {
      add("error", "F1", course, file, "is empty");
      return null;
    }
    return text;
  }

  function readJson<K extends ContentKind>(
    kind: K,
    file: string,
    course: string | null,
  ): ContentSourceByKind[K] | null {
    const text = readText(file, course);
    if (text === null) return null;
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (error) {
      add("error", "F1", course, file, `is not valid JSON: ${(error as Error).message}`);
      return null;
    }
    let duplicates: string[];
    try {
      duplicates = findDuplicateKeys(text);
    } catch {
      add("error", "F1", course, file, "is nested too deeply to check");
      return null;
    }
    for (const pointer of duplicates) {
      add(
        "error",
        "F1",
        course,
        file,
        "this key appears more than once in the same object",
        pointer,
      );
    }
    if (duplicates.length > 0) return null;
    const issues = schemas.check(kind, data);
    for (const issue of issues) add("error", "F2", course, file, issue.message, issue.path || "/");
    return issues.length === 0 ? (data as ContentSourceByKind[K]) : null;
  }

  const tracks: ContentTree["tracks"] = [];
  let brokenTracks = 0;
  for (const [name, entry] of entries(path.join(root, "tracks"))) {
    const file = `tracks/${name}`;
    const track = !entry.isFile()
      ? (add("error", "F5", null, file, notAFile(entry)), null)
      : !name.endsWith(".json")
        ? (add("error", "F5", null, file, "unknown file"), null)
        : readJson("track", file, null);
    if (track) tracks.push({ file, track });
    else brokenTracks += 1;
  }
  // A broken track file is its own finding; "no track" is only for a tree without any.
  if (tracks.length === 0 && brokenTracks === 0) {
    add("error", "F3", null, "tracks/", "no track file");
  }

  // Optional: absent means no course has been retired (owner, 2026-11-24).
  const retiredFile = "retired-courses.json";
  const retired = existsSync(path.join(root, retiredFile))
    ? readJson("retired-courses", retiredFile, null)
    : null;
  const retiredCourseIds = retired?.retired_course_ids ?? [];

  const courses: CourseEntry[] = [];
  const courseIds: string[] = [];
  for (const [id, folder] of entries(path.join(root, "courses"))) {
    const dir = `courses/${id}`;
    if (!folder.isDirectory()) {
      const why = folder.isSymbolicLink() ? notAFile(folder) : "unknown file; a course is a folder";
      add("error", "F5", null, dir, why);
      continue;
    }
    courseIds.push(id);
    if (options.course !== undefined && options.course !== id) continue;

    const names = entries(path.join(root, dir));
    const rel = (name: string) => `${dir}/${name}`;
    /** True when `name` is a regular file; removes it from the unknown-file list either way. */
    const blocked = new Set<string>();
    const take = (name: string): boolean => {
      const entry = names.get(name);
      if (!entry) return false;
      names.delete(name);
      if (entry.isFile()) return true;
      add("error", "F5", id, rel(name), notAFile(entry));
      blocked.add(name); // already reported; do not also call it missing
      return false;
    };

    const course: CourseEntry = {
      id,
      course: null,
      quiz: {},
      practice: {},
      screens: {},
      lessonHtml: {},
    };

    if (take("course.json")) course.course = readJson("course", rel("course.json"), id);
    else if (!blocked.has("course.json")) add("error", "F3", id, rel("course.json"), "missing");

    for (const kind of ["quiz", "practice", "screens", "lesson"] as const) {
      const fileName = (locale: AppLocale) =>
        kind === "lesson" ? `lesson.${locale}.html` : `${kind}.${locale}.json`;
      const present = Object.fromEntries(
        locales.map((locale) => [locale, take(fileName(locale))]),
      ) as Record<AppLocale, boolean>;

      /** Loads one locale's file into the tree; false when it is absent or unusable. */
      const load = (locale: AppLocale): boolean => {
        if (!present[locale]) return false;
        const file = rel(fileName(locale));
        switch (kind) {
          case "lesson": {
            const html = readText(file, id);
            if (html !== null) course.lessonHtml[locale] = html;
            return html !== null;
          }
          case "quiz": {
            const data = readJson("quiz", file, id);
            if (data) course.quiz[locale] = data;
            return data !== null;
          }
          case "practice": {
            const data = readJson("practice", file, id);
            if (data) course.practice[locale] = data;
            return data !== null;
          }
          case "screens": {
            const data = readJson("screens", file, id);
            if (data) course.screens[locale] = data;
            return data !== null;
          }
        }
      };

      const englishUsable = load("en");
      if (!present.en && !blocked.has(fileName("en"))) {
        if (kind === "screens") {
          const message = "lessons pending: this course has no screens yet";
          add("warning", "F4", id, rel(fileName("en")), message);
        } else {
          add("error", "F3", id, rel(fileName("en")), "missing");
        }
      }
      for (const locale of translations) {
        const name = fileName(locale);
        if (present[locale] && !present.en) {
          add("error", "F5", id, rel(name), `translation exists but ${fileName("en")} does not`);
        } else if (present[locale] && englishUsable) {
          load(locale);
        } else if (!present[locale] && present.en) {
          add(locale === "ru" ? "warning" : "info", "F6", id, rel(name), "not translated yet");
        }
        // A translation next to an English file that failed F1/F2 is not loaded:
        // fix the English file first.
      }
    }

    for (const [name, entry] of names) {
      if (!allowedExtras.has(name)) {
        add("error", "F5", id, rel(name), "unknown file in a course folder");
      } else if (!entry.isFile()) {
        add("error", "F5", id, rel(name), notAFile(entry));
      }
    }
    courses.push(course);
  }

  if (courseIds.length === 0) {
    add("error", "F3", null, "courses/", "no course folders");
  } else if (options.course !== undefined && courses.length === 0) {
    add("error", "F3", options.course, `courses/${options.course}`, "no such course folder");
  }

  // The landing page's exercise (plan section 7.8) is not a course: --course leaves it out.
  const landing = options.course === undefined ? discoverLanding() : undefined;
  return {
    tree: { tracks, brokenTracks, courses, courseIds, retiredCourseIds, landing },
    findings,
  };

  /** content/landing/: optional until it is written (content item C2), so absent is a warning. */
  function discoverLanding(): PerLocale<LandingSource> {
    const landing: PerLocale<LandingSource> = {};
    const folder = entries(root).get("landing");
    if (folder && !folder.isDirectory()) {
      add(
        "error",
        "F5",
        null,
        "landing",
        folder.isSymbolicLink()
          ? notAFile(folder)
          : "unknown file; the landing exercise is landing/exercise.<locale>.json",
      );
    }
    const names = folder?.isDirectory()
      ? entries(path.join(root, "landing"))
      : new Map<string, Dirent>();
    const file = (locale: AppLocale) => `landing/exercise.${locale}.json`;
    const present = new Set<AppLocale>();
    for (const locale of locales) {
      const entry = names.get(`exercise.${locale}.json`);
      names.delete(`exercise.${locale}.json`);
      if (entry?.isFile()) present.add(locale);
      else if (entry) add("error", "F5", null, file(locale), notAFile(entry));
    }
    for (const [name, entry] of names) {
      const why = entry.isFile()
        ? "unknown file; the landing exercise is exercise.<locale>.json"
        : notAFile(entry);
      add("error", "F5", null, `landing/${name}`, why);
    }
    if (present.has("en")) {
      const english = readJson("landing", file("en"), null);
      if (english) landing.en = english;
    } else {
      const message =
        "landing exercise pending: the landing page has no exercise until this file is written";
      add("warning", "L1", null, file("en"), message);
    }
    for (const locale of translations) {
      if (present.has(locale) && !present.has("en")) {
        add("error", "F5", null, file(locale), "translation exists but exercise.en.json does not");
      } else if (present.has(locale) && landing.en) {
        const data = readJson("landing", file(locale), null);
        if (data) landing[locale] = data;
      } else if (!present.has(locale) && present.has("en")) {
        add(locale === "ru" ? "warning" : "info", "F6", null, file(locale), "not translated yet");
      }
    }
    return landing;
  }
}

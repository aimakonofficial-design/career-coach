import type { CompiledCourse } from "./compiled";
import type { ContentLocale } from "./types";

/**
 * How much of a course page is shown in a language other than the page's
 * (English, when a translation is missing): nothing, all of it, or part.
 * A course without a project has nothing to translate there, so that field
 * does not count.
 */
export function fallbackKind(
  course: Pick<CompiledCourse, "fieldLocales" | "project">,
  locale: ContentLocale,
): "none" | "course" | "part" {
  const shown = (["title", "goal", "deliverables", "project"] as const).filter(
    (field) => field !== "project" || course.project !== null,
  );
  const fallbacks = shown.filter((field) => course.fieldLocales[field] !== locale).length;
  return fallbacks === 0 ? "none" : fallbacks === shown.length ? "course" : "part";
}

/** The `lang` attribute for a field: set only when its text is not in the page's language. */
export function fieldLang(
  course: Pick<CompiledCourse, "fieldLocales">,
  field: keyof CompiledCourse["fieldLocales"],
  locale: ContentLocale,
): ContentLocale | undefined {
  return course.fieldLocales[field] === locale ? undefined : course.fieldLocales[field];
}

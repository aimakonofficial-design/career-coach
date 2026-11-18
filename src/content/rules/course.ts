import type { Finding } from "../findings";
import type { ContentTree } from "../tree";
import { locales } from "../../i18n/locales";
import type { CourseSource, Deliverable } from "../types";

const translations = locales.filter((locale) => locale !== "en");

/**
 * C1 course.json id equals its folder (so ids are unique, as folder names are);
 *    its phase exists in each track that lists it; every prerequisite exists
 *    and comes earlier in that track.
 * C2 a track lists only existing courses; every course is in at least one track.
 * C3 deliverables match English in number, kind and resource URLs (error);
 *    a project in English with none in a translation (warning).
 */
export function courseRules(tree: ContentTree): Finding[] {
  const findings: Finding[] = [];
  const known = new Set(tree.courseIds);

  for (const { file, track } of tree.tracks) {
    track.courses.forEach((id, index) => {
      if (!known.has(id)) {
        findings.push({
          level: "error",
          rule: "C2",
          course: null,
          file,
          at: `/courses/${index}`,
          message: `lists "${id}", but there is no such course folder`,
        });
      }
    });
  }

  for (const entry of tree.courses) {
    const file = `courses/${entry.id}/course.json`;
    const add = (level: Finding["level"], rule: string, message: string, at?: string) =>
      findings.push({ level, rule, course: entry.id, file, at, message });

    const tracks = tree.tracks.filter(({ track }) => track.courses.includes(entry.id));
    // While a track file is broken we cannot know what it lists; fix that file first.
    if (tree.tracks.length > 0 && tree.brokenTracks === 0 && tracks.length === 0) {
      add("error", "C2", "is not listed in any track");
    }

    const { course } = entry;
    if (!course) continue; // missing or invalid: already reported by F1-F3

    if (course.id !== entry.id) {
      add("error", "C1", `id "${course.id}" must equal the folder name "${entry.id}"`, "/id");
    }
    for (const { file: trackFile, track } of tracks) {
      if (!track.phases.some((phase) => phase.id === course.phase)) {
        add("error", "C1", `phase "${course.phase}" is not a phase of ${trackFile}`, "/phase");
      }
      const position = track.courses.indexOf(entry.id);
      course.prerequisites.forEach((id, index) => {
        const at = `/prerequisites/${index}`;
        const before = track.courses.indexOf(id);
        if (!known.has(id)) {
          add("error", "C1", `prerequisite "${id}" does not exist`, at);
        } else if (before === -1) {
          add(
            "error",
            "C1",
            `prerequisite "${id}" is not in ${trackFile}, which lists this course`,
            at,
          );
        } else if (before >= position) {
          add("error", "C1", `prerequisite "${id}" must come earlier in ${trackFile}`, at);
        }
      });
    }
    findings.push(...deliverableParity(entry.id, course, file));
  }
  return findings;
}

const shape = (deliverable: Deliverable) =>
  JSON.stringify([deliverable.kind, deliverable.resources.map(([, url]) => url)]);

function deliverableParity(id: string, course: CourseSource, file: string): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding["level"], message: string, at: string) =>
    findings.push({ level, rule: "C3", course: id, file, at, message });

  for (const locale of translations) {
    const translated = course.deliverables[locale];
    if (translated) {
      const english = course.deliverables.en;
      const at = `/deliverables/${locale}`;
      if (translated.length !== english.length) {
        add("error", `has ${translated.length} deliverables, English has ${english.length}`, at);
      } else {
        translated.forEach((deliverable, index) => {
          if (shape(deliverable) !== shape(english[index]!)) {
            add("error", "kind and resource URLs must be the same as in English", `${at}/${index}`);
          }
        });
      }
    }
    // `undefined` means the locale is not translated at all (handled by fallback);
    // an explicit null next to an English project is a missing translation.
    if (course.project.en && course.project[locale] === null) {
      add("warning", "English has a project checklist; this locale has none", `/project/${locale}`);
    }
  }
  return findings;
}

import type { Finding } from "../findings";
import { trackCourseIds, type ContentTree } from "../tree";
import { locales } from "../../i18n/locales";
import type { CourseSource, Deliverable } from "../types";

const translations = locales.filter((locale) => locale !== "en");

/**
 * Phases belong to tracks (SPEC section 6); course.json's home_track fields are
 * information for authors and are not checked here.
 * C1 course.json id equals its folder (so ids are unique, as folder names are);
 *    every prerequisite exists and, in each track that lists the course, comes
 *    earlier or is in that track's `assumes` list.
 * C2 a track lists only existing courses, each at most once; its phase ids are
 *    unique; it assumes only existing courses that it does not also teach; every
 *    course is in at least one track.
 * C3 deliverables match English in number, kind and resource URLs (error);
 *    a project in English with none in a translation (warning).
 * C5 a retired course id (retired-courses.json) is never a course folder again; tracks and
 *    prerequisites that name one are told it is retired (C2, C1).
 * C4 deliverable ids (plan item DK1; their form and the limit of 40 are the schema's):
 *    unique in the course, the same ids in the same order in every locale, and no retired
 *    id in use (error). That a published id is never removed without being retired is
 *    checked against main on pull requests (scripts/content/kept-ids.ts).
 */
export function courseRules(tree: ContentTree): Finding[] {
  const findings: Finding[] = [];
  const known = new Set(tree.courseIds);
  const retired = new Set(tree.retiredCourseIds ?? []);
  const missing = (id: string) =>
    retired.has(id) ? "that course is retired" : "there is no such course folder";
  (tree.retiredCourseIds ?? []).forEach((id, index) => {
    if (known.has(id)) {
      const message = `"${id}" is a retired course id and is never used again, but courses/${id} exists`;
      findings.push({
        level: "error",
        rule: "C5",
        course: null,
        file: "retired-courses.json",
        at: `/retired_course_ids/${index}`,
        message,
      });
    }
  });
  const order = tree.tracks.map(({ file, track }) => ({
    file,
    courses: trackCourseIds(track),
    assumes: new Set(track.assumes ?? []),
  }));

  for (const { file, track } of tree.tracks) {
    const trackError = (message: string, at: string) =>
      findings.push({ level: "error", rule: "C2", course: null, file, at, message });
    const phaseOf = new Map<string, number>(); // course id -> index of the phase that lists it
    const phaseIds = new Set<string>();
    (track.assumes ?? []).forEach((id, index) => {
      const at = `/assumes/${index}`;
      if (!known.has(id)) trackError(`assumes "${id}", but ${missing(id)}`, at);
      else if (trackCourseIds(track).includes(id)) {
        trackError(`"${id}" is both assumed and taught in this track; keep one`, at);
      }
    });
    track.phases.forEach((phase, p) => {
      if (phaseIds.has(phase.id)) {
        trackError(
          `phase id "${phase.id}" is used by an earlier phase of this track`,
          `/phases/${p}/id`,
        );
      }
      phaseIds.add(phase.id);
      phase.courses.forEach((id, index) => {
        const at = `/phases/${p}/courses/${index}`;
        if (!known.has(id)) trackError(`lists "${id}", but ${missing(id)}`, at);
        const earlier = phaseOf.get(id);
        if (earlier === undefined) phaseOf.set(id, p);
        else if (earlier !== p) {
          const name = track.phases[earlier]!.id;
          trackError(
            `"${id}" is already in phase "${name}" (/phases/${earlier}) of this track`,
            at,
          );
        }
        // The same id twice within one phase is a schema error (uniqueItems).
      });
    });
  }

  for (const entry of tree.courses) {
    const file = `courses/${entry.id}/course.json`;
    const add = (level: Finding["level"], rule: string, message: string, at?: string) =>
      findings.push({ level, rule, course: entry.id, file, at, message });

    const tracks = order.filter(({ courses }) => courses.includes(entry.id));
    // While a track file is broken we cannot know what it lists; fix that file first.
    if (tree.tracks.length > 0 && tree.brokenTracks === 0 && tracks.length === 0) {
      add("error", "C2", "is not listed in any track");
    }

    const { course } = entry;
    if (!course) continue; // missing or invalid: already reported by F1-F3

    if (course.id !== entry.id) {
      add("error", "C1", `id "${course.id}" must equal the folder name "${entry.id}"`, "/id");
    }
    course.prerequisites.forEach((id, index) => {
      const at = `/prerequisites/${index}`;
      if (!known.has(id)) {
        const why = retired.has(id) ? "is a retired course" : "does not exist";
        add("error", "C1", `prerequisite "${id}" ${why}`, at);
        return;
      }
      for (const { file: trackFile, courses, assumes } of tracks) {
        if (assumes.has(id)) continue; // learners of this track are expected to have it already
        const before = courses.indexOf(id);
        if (before === -1) {
          const message =
            `prerequisite "${id}" is not in ${trackFile}, which lists this course. ` +
            `Add it earlier in that track, or to the track's "assumes" list`;
          add("error", "C1", message, at);
        } else if (before >= courses.indexOf(entry.id)) {
          add("error", "C1", `prerequisite "${id}" must come earlier in ${trackFile}`, at);
        }
      }
    });
    findings.push(...deliverableParity(entry.id, course, file));
    findings.push(...deliverableIds(entry.id, course, file));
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
    const [project, own] = [course.project.en, course.project[locale]];
    if (project && own && own.deliverables.length !== project.deliverables.length) {
      const message = `has ${own.deliverables.length} items, English has ${project.deliverables.length}`;
      add("error", message, `/project/${locale}/deliverables`);
    }
    if (course.project.en && course.project[locale] === null) {
      add("warning", "English has a project checklist; this locale has none", `/project/${locale}`);
    }
  }
  return findings;
}

function deliverableIds(id: string, course: CourseSource, file: string): Finding[] {
  const findings: Finding[] = [];
  const add = (message: string, at: string) =>
    findings.push({ level: "error", rule: "C4", course: id, file, at, message });
  const english = course.deliverables.en;
  const first = new Map<string, number>();
  english.forEach((deliverable, index) => {
    const earlier = first.get(deliverable.id);
    if (earlier === undefined) first.set(deliverable.id, index);
    else {
      const message = `"${deliverable.id}" is already the id of /deliverables/en/${earlier}; each deliverable needs its own id`;
      add(message, `/deliverables/en/${index}/id`);
    }
  });
  for (const locale of translations) {
    const translated = course.deliverables[locale];
    // A list of another length is reported by C3; its ids are not compared position by position.
    if (!translated || translated.length !== english.length) continue;
    translated.forEach((deliverable, index) => {
      const wanted = english[index]!.id;
      if (deliverable.id !== wanted) {
        const message = `is "${deliverable.id}", English has "${wanted}" here; every locale lists the same ids in the same order`;
        add(message, `/deliverables/${locale}/${index}/id`);
      }
    });
  }
  (course.retired_deliverable_ids ?? []).forEach((retired, index) => {
    const live = first.get(retired);
    if (live !== undefined) {
      const message = `"${retired}" is retired, but /deliverables/en/${live} still uses it; a retired id is never used again`;
      add(message, `/retired_deliverable_ids/${index}`);
    }
  });
  return findings;
}

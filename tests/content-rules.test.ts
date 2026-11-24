import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Finding } from "@/content/findings";
import { sameCodeIgnoringComments, stripPythonComments } from "@/content/python";
import { structureRules } from "@/content/rules";
import { isAssertionMessage, localizeTestMessage } from "@/content/test-messages";
import { parseHostList } from "@/content/host-list";
import { checkLink, extractHrefs } from "@/content/links";
import { countWords } from "@/content/words";
import type { ContentTree, CourseEntry } from "@/content/tree";
import type {
  CourseSource,
  ScreensSource,
  PracticeSource,
  QuizMultipleChoiceSource,
  QuizOutputSource,
  QuizSource,
  TrackSource,
} from "@/content/types";

const dir = path.resolve(import.meta.dirname, "fixtures/content");
const id = "w01-fixture-course";
const read = <T>(file: string) => JSON.parse(readFileSync(path.join(dir, file), "utf8")) as T;

/** A fresh, valid in-memory tree: one track, one course, English plus a Russian copy. */
function tree(change?: (entry: CourseEntry, tree: ContentTree) => void): ContentTree {
  const quiz = () => read<QuizSource>(`courses/${id}/quiz.en.json`);
  const practice = () => read<PracticeSource>(`courses/${id}/practice.en.json`);
  const entry: CourseEntry = {
    id,
    course: read<CourseSource>(`courses/${id}/course.json`),
    quiz: { en: quiz(), ru: quiz() },
    practice: { en: practice(), ru: practice() },
    screens: {},
    lessonHtml: {},
  };
  const result: ContentTree = {
    tracks: [{ file: "tracks/fixture.json", track: read<TrackSource>("tracks/fixture.json") }],
    brokenTracks: 0,
    courses: [entry],
    courseIds: [id],
  };
  change?.(entry, result);
  return result;
}

const brief = (findings: Finding[]) =>
  findings.map((f) => `${f.level} ${f.rule} ${f.file}${f.at ? ` ${f.at}` : ""}: ${f.message}`);
const hostList = parseHostList(
  JSON.parse(readFileSync(path.join(dir, "validation/hosts.json"), "utf8")),
);
const htmlCase = (name: string) => readFileSync(path.join(dir, "html-cases", name), "utf8").trim();
const run = (change?: Parameters<typeof tree>[0]) =>
  brief(structureRules(tree(change), { hostList }));
const courseFile = `courses/${id}/course.json`;
const choice = (quiz: QuizSource | undefined, i: number) => quiz![i] as QuizMultipleChoiceSource;
const output = (quiz: QuizSource | undefined, i: number) => quiz![i] as QuizOutputSource;

it("the valid fixture has one finding: the Russian project checklist is missing", () => {
  expect(run()).toEqual([
    `warning C3 ${courseFile} /project/ru: English has a project checklist; this locale has none`,
  ]);
});

describe("course rules", () => {
  const errors = (change: Parameters<typeof tree>[0]) =>
    run(change).filter((line) => line.startsWith("error"));

  it("C1: id must equal the folder name", () => {
    expect(errors((e) => void (e.course!.id = "w01-renamed"))).toEqual([
      `error C1 ${courseFile} /id: id "w01-renamed" must equal the folder name "${id}"`,
    ]);
  });

  it("C1: home_track fields are information only and are never checked", () => {
    expect(
      errors((e) => {
        e.course!.home_track = "no-such-track";
        e.course!.home_track_phase = "p9";
      }),
    ).toEqual([]);
  });

  it("C1: order runs across phases, so a prerequisite in an earlier phase is fine", () => {
    expect(
      errors((e, t) => {
        t.courseIds.unshift("w00-intro");
        t.tracks[0]!.track.phases.unshift({
          id: "pre",
          name: "Before",
          blurb: "",
          courses: ["w00-intro"],
        });
        e.course!.prerequisites = ["w00-intro"];
      }),
    ).toEqual([]);
  });

  it("C2: a course may be in a track only once, even across phases", () => {
    expect(
      errors((_e, t) => {
        t.tracks[0]!.track.phases.push({ id: "p1", name: "Phase 1", blurb: "", courses: [id] });
      }),
    ).toEqual([
      `error C2 tracks/fixture.json /phases/1/courses/0: "${id}" is already in phase "p0" (/phases/0) of this track`,
    ]);
  });

  it("C2: phase ids must be unique, and a copied phase does not hide a repeated course", () => {
    expect(
      errors((_e, t) => {
        t.tracks[0]!.track.phases.push({
          id: "p0",
          name: "Copy",
          blurb: "",
          courses: [id, "w09-ghost"],
        });
      }),
    ).toEqual([
      'error C2 tracks/fixture.json /phases/1/id: phase id "p0" is used by an earlier phase of this track',
      `error C2 tracks/fixture.json /phases/1/courses/0: "${id}" is already in phase "p0" (/phases/0) of this track`,
      'error C2 tracks/fixture.json /phases/1/courses/1: lists "w09-ghost", but there is no such course folder',
    ]);
  });

  it("C1: a missing prerequisite is reported once, however many tracks list the course", () => {
    expect(
      errors((e, t) => {
        t.tracks.push({ file: "tracks/second.json", track: structuredClone(t.tracks[0]!.track) });
        e.course!.prerequisites = ["w77-nothing"];
      }),
    ).toEqual([
      `error C1 ${courseFile} /prerequisites/0: prerequisite "w77-nothing" does not exist`,
    ]);
  });

  it("C1: prerequisites must exist and come earlier in the track", () => {
    expect(
      errors((e, t) => {
        t.courseIds.push("w02-later");
        t.tracks[0]!.track.phases[0]!.courses.push("w02-later");
        e.course!.prerequisites = ["w00-missing", "w02-later", id];
      }),
    ).toEqual([
      `error C1 ${courseFile} /prerequisites/0: prerequisite "w00-missing" does not exist`,
      `error C1 ${courseFile} /prerequisites/1: prerequisite "w02-later" must come earlier in tracks/fixture.json`,
      `error C1 ${courseFile} /prerequisites/2: prerequisite "${id}" must come earlier in tracks/fixture.json`,
    ]);
  });

  it("C1: a prerequisite that exists but is not in the course's track", () => {
    expect(
      errors((e, t) => {
        t.courseIds.unshift("w00-elsewhere");
        e.course!.prerequisites = ["w00-elsewhere"];
      }).filter((line) => line.includes(" C1 ")),
    ).toEqual([
      `error C1 ${courseFile} /prerequisites/0: prerequisite "w00-elsewhere" is not in tracks/fixture.json, which lists this course. Add it earlier in that track, or to the track's "assumes" list`,
    ]);
  });

  it("C1: a prerequisite in the track's assumes list is accepted, in that track only", () => {
    expect(
      errors((e, t) => {
        t.courseIds.unshift("w00-elsewhere");
        t.tracks[0]!.track.assumes = ["w00-elsewhere"];
        t.tracks.push({
          file: "tracks/second.json",
          track: { ...structuredClone(t.tracks[0]!.track), id: "second", assumes: [] },
        });
        e.course!.prerequisites = ["w00-elsewhere"];
      }),
    ).toEqual([
      `error C1 ${courseFile} /prerequisites/0: prerequisite "w00-elsewhere" is not in tracks/second.json, which lists this course. Add it earlier in that track, or to the track's "assumes" list`,
    ]);
  });

  it("C2: a prerequisite that is both earlier in the track and assumed is reported as 'both'", () => {
    expect(
      errors((e, t) => {
        t.courseIds.unshift("w00-intro");
        t.tracks[0]!.track.phases[0]!.courses.unshift("w00-intro");
        t.tracks[0]!.track.assumes = ["w00-intro"];
        e.course!.prerequisites = ["w00-intro"];
      }),
    ).toEqual([
      'error C2 tracks/fixture.json /assumes/0: "w00-intro" is both assumed and taught in this track; keep one',
    ]);
  });

  it("C2: a track may assume only existing courses that it does not also teach", () => {
    expect(
      errors((_e, t) => {
        t.tracks[0]!.track.assumes = ["w09-ghost", id];
      }),
    ).toEqual([
      'error C2 tracks/fixture.json /assumes/0: assumes "w09-ghost", but there is no such course folder',
      `error C2 tracks/fixture.json /assumes/1: "${id}" is both assumed and taught in this track; keep one`,
    ]);
  });

  it("C1: with two tracks, each track that lists the course is checked", () => {
    expect(
      errors((e, t) => {
        t.courseIds.unshift("w00-intro");
        t.tracks[0]!.track.phases[0]!.courses.unshift("w00-intro");
        t.tracks.push({
          file: "tracks/second.json",
          track: {
            ...t.tracks[0]!.track,
            id: "second",
            phases: [
              { id: "foundations", name: "Foundations", blurb: "", courses: [id, "w00-intro"] },
            ],
          },
        });
        e.course!.prerequisites = ["w00-intro"];
      }),
    ).toEqual([
      `error C1 ${courseFile} /prerequisites/0: prerequisite "w00-intro" must come earlier in tracks/second.json`,
    ]);
  });

  it("C1: an earlier prerequisite is fine, also when only one course is being checked", () => {
    expect(
      errors((e, t) => {
        t.courseIds.unshift("w00-intro");
        t.tracks[0]!.track.phases[0]!.courses.unshift("w00-intro");
        e.course!.prerequisites = ["w00-intro"];
      }),
    ).toEqual([]);
  });

  it("C2: a track must list only existing courses, and every course must be in a track", () => {
    expect(errors((_e, t) => void (t.tracks[0]!.track.phases[0]!.courses = ["w09-ghost"]))).toEqual(
      [
        'error C2 tracks/fixture.json /phases/0/courses/0: lists "w09-ghost", but there is no such course folder',
        `error C2 ${courseFile}: is not listed in any track`,
      ],
    );
  });

  it("C2: does not call a course unlisted while another track file is broken", () => {
    expect(
      errors((_e, t) => {
        t.tracks[0]!.track.phases[0]!.courses = [];
        t.brokenTracks = 1;
      }),
    ).toEqual([]);
  });

  it("C2: says nothing about tracks when no track loaded (already reported as F3)", () => {
    expect(errors((_e, t) => void (t.tracks = []))).toEqual([]);
  });

  it("C3: deliverables must match English in number, kind and resource URLs", () => {
    expect(
      errors((e) => void e.course!.deliverables.ru!.push(e.course!.deliverables.ru![0]!)),
    ).toEqual([`error C3 ${courseFile} /deliverables/ru: has 2 deliverables, English has 1`]);
    expect(errors((e) => void (e.course!.deliverables.ru![0]!.kind = "read"))).toEqual([
      `error C3 ${courseFile} /deliverables/ru/0: kind and resource URLs must be the same as in English`,
    ]);
    expect(
      errors(
        (e) =>
          void (e.course!.deliverables.ru![0]!.resources[0]![1] = "https://docs.python.org/ru/"),
      ),
    ).toEqual([
      `error C3 ${courseFile} /deliverables/ru/0: kind and resource URLs must be the same as in English`,
    ]);
  });

  it("C3: a translated project checklist must have as many items as English", () => {
    expect(
      errors((e) => {
        e.course!.project = {
          en: { deliverables: ["Repository link", "Write-up"] },
          ru: { deliverables: ["Ссылка на репозиторий"] },
        };
      }),
    ).toEqual([`error C3 ${courseFile} /project/ru/deliverables: has 1 items, English has 2`]);
  });

  it("C3: translated titles, notes and link labels may differ; an untranslated locale is not a finding", () => {
    expect(
      run((e) => {
        e.course!.deliverables.ru![0]!.resources[0]![0] = "Документация Python";
        e.course!.project = { en: null };
        delete e.course!.deliverables.ru;
      }),
    ).toEqual([]);
  });

  describe("C4: deliverable ids (plan item DK1)", () => {
    /** Two items, d01 and d02, in English and Russian; then `change`. */
    const two = (change: (course: CourseSource) => void) => (e: CourseEntry) => {
      const course = e.course!;
      for (const list of [course.deliverables.en, course.deliverables.ru!]) {
        list.push({ ...structuredClone(list[0]!), id: "d02" });
      }
      change(course);
    };

    it("two items with their own ids, in the same order in every locale, are fine; uz may be absent", () => {
      expect(errors(two(() => {}))).toEqual([]);
    });

    it("a duplicate id in English", () => {
      expect(
        errors(
          two((c) => {
            c.deliverables.en[1]!.id = "d01";
            c.deliverables.ru![1]!.id = "d01";
          }),
        ),
      ).toEqual([
        `error C4 ${courseFile} /deliverables/en/1/id: "d01" is already the id of /deliverables/en/0; each deliverable needs its own id`,
      ]);
    });

    it("a locale whose ids differ from English", () => {
      expect(errors(two((c) => void (c.deliverables.ru![1]!.id = "d03")))).toEqual([
        `error C4 ${courseFile} /deliverables/ru/1/id: is "d03", English has "d02" here; every locale lists the same ids in the same order`,
      ]);
    });

    it("a locale whose order differs from English", () => {
      expect(errors(two((c) => void c.deliverables.ru!.reverse()))).toEqual([
        `error C4 ${courseFile} /deliverables/ru/0/id: is "d02", English has "d01" here; every locale lists the same ids in the same order`,
        `error C4 ${courseFile} /deliverables/ru/1/id: is "d01", English has "d02" here; every locale lists the same ids in the same order`,
      ]);
    });

    it("a locale whose length differs from English (C3, ids not compared then)", () => {
      expect(errors(two((c) => void c.deliverables.ru!.pop()))).toEqual([
        `error C3 ${courseFile} /deliverables/ru: has 1 deliverables, English has 2`,
      ]);
    });

    it("an uz list is held to the same ids", () => {
      expect(
        errors(
          two((c) => {
            c.deliverables.uz = structuredClone(c.deliverables.en);
            c.deliverables.uz[0]!.id = "d09";
          }),
        ),
      ).toEqual([
        `error C4 ${courseFile} /deliverables/uz/0/id: is "d09", English has "d01" here; every locale lists the same ids in the same order`,
      ]);
    });

    it("a retired id that is also a live id", () => {
      expect(errors(two((c) => void (c.retired_deliverable_ids = ["d03", "d02"])))).toEqual([
        `error C4 ${courseFile} /retired_deliverable_ids/1: "d02" is retired, but /deliverables/en/1 still uses it; a retired id is never used again`,
      ]);
      expect(errors(two((c) => void (c.retired_deliverable_ids = ["d03"])))).toEqual([]);
    });
  });

  describe("C5: retired course ids (owner, 2026-11-24)", () => {
    it("a retired id is never reused: no course folder may have it", () => {
      expect(errors((_e, t) => void (t.retiredCourseIds = ["w07-gone"]))).toEqual([]);
      expect(errors((_e, t) => void (t.retiredCourseIds = [id]))).toEqual([
        `error C5 retired-courses.json /retired_course_ids/0: "${id}" is a retired course id and is never used again, but courses/${id} exists`,
      ]);
    });
    it("nothing may refer to a retired course: tracks and prerequisites say it is retired", () => {
      expect(
        errors((e, t) => {
          t.retiredCourseIds = ["w00-gone"];
          t.tracks[0]!.track.phases[0]!.courses.push("w00-gone");
          t.tracks[0]!.track.assumes = ["w00-gone"];
          e.course!.prerequisites = ["w00-gone"];
        }),
      ).toEqual([
        'error C2 tracks/fixture.json /assumes/0: assumes "w00-gone", but that course is retired',
        'error C2 tracks/fixture.json /phases/0/courses/1: lists "w00-gone", but that course is retired',
        `error C1 ${courseFile} /prerequisites/0: prerequisite "w00-gone" is a retired course`,
      ]);
    });
  });

  it("skips a course whose course.json did not load", () => {
    expect(run((e) => void (e.course = null))).toEqual([]);
  });
});

describe("quiz rules", () => {
  const quizErrors = (change: Parameters<typeof tree>[0]) =>
    run(change).filter((line) => line.includes("/quiz."));
  const en = `courses/${id}/quiz.en.json`;
  const ru = `courses/${id}/quiz.ru.json`;

  it("Q2: needs exactly 6 multiple-choice and 4 output items", () => {
    expect(
      quizErrors((e) => {
        for (const locale of ["en", "ru"] as const) e.quiz[locale]![6] = e.quiz[locale]![5]!;
      }),
    ).toEqual([
      `error Q2 ${en}: needs 6 multiple-choice and 4 output items; has 7 and 3`,
      `error Q2 ${ru}: needs 6 multiple-choice and 4 output items; has 7 and 3`,
    ]);
  });

  it("Q5: the correct option must be in at least three different positions", () => {
    expect(
      quizErrors((e) => {
        [1, 1, 2, 1, 1, 1].forEach((index, i) => {
          choice(e.quiz.en, i)[2] = index as 1 | 2;
          choice(e.quiz.ru, i)[2] = index as 1 | 2;
        });
      }),
    ).toEqual([
      `error Q5 ${en}: the correct option must be in at least 3 different positions across the multiple-choice items; correctIndex values are 1, 1, 2, 1, 1, 1`,
      `error Q5 ${ru}: the correct option must be in at least 3 different positions across the multiple-choice items; correctIndex values are 1, 1, 2, 1, 1, 1`,
    ]);
  });

  it("Q6: output code may have at most 12 lines", () => {
    const code = (lines: number) =>
      Array.from({ length: lines }, (_, i) => `x${i} = ${i}`).join("\n");
    expect(
      quizErrors((e) => {
        for (const locale of ["en", "ru"] as const) {
          output(e.quiz[locale], 6).code = code(12) + "\n";
          output(e.quiz[locale], 7).code = code(13);
          output(e.quiz[locale], 8).code = code(13).replaceAll("\n", "\r\n");
          output(e.quiz[locale], 9).code = code(12).replaceAll("\n", "\r\n") + "\r\n";
        }
      }),
    ).toEqual([
      `error Q6 ${en} /7/code: code has 13 lines; the limit is 12`,
      `error Q6 ${en} /8/code: code has 13 lines; the limit is 12`,
      `error Q6 ${ru} /7/code: code has 13 lines; the limit is 12`,
      `error Q6 ${ru} /8/code: code has 13 lines; the limit is 12`,
    ]);
  });

  it("Q4: an accepted answer that differs by more than spacing is a warning", () => {
    expect(
      quizErrors((e) => {
        for (const locale of ["en", "ru"] as const)
          output(e.quiz[locale], 9).answers.push("(2, 1)");
      }),
    ).toEqual([
      `warning Q4 ${en} /9/answers: an accepted answer differs from answers[0] by more than spacing`,
      `warning Q4 ${ru} /9/answers: an accepted answer differs from answers[0] by more than spacing`,
    ]);
  });

  it("Q3: a translation must keep item kinds, correctIndex, code and answers", () => {
    expect(
      quizErrors((e) => {
        const quiz = e.quiz.ru!;
        choice(quiz, 0)[2] = 3; // still three distinct positions overall
        output(quiz, 6).code = "print(1 + 1)  # два";
        output(quiz, 7).answers = ["aa "];
        [quiz[5], quiz[8]] = [quiz[8]!, quiz[5]!];
      }),
    ).toEqual([
      `error Q3 ${ru} /0/2: correctIndex is 3, English has 0`,
      `error Q3 ${ru} /5: must be the same kind of item as in English`,
      `error Q3 ${ru} /6/code: code must be byte-identical to English`,
      `error Q3 ${ru} /7/answers: answers must be byte-identical to English`,
      `error Q3 ${ru} /8: must be the same kind of item as in English`,
    ]);
  });

  it("Q3: every accepted answer is compared, not only the first; Uzbek is checked too", () => {
    expect(
      quizErrors((e) => {
        const uz = structuredClone(e.quiz.en!);
        output(uz, 9).answers[1] = "(1 ,2)";
        choice(uz, 1)[2] = 0;
        e.quiz.uz = uz;
      }),
    ).toEqual([
      `error Q3 courses/${id}/quiz.uz.json /1/2: correctIndex is 0, English has 1`,
      `error Q3 courses/${id}/quiz.uz.json /9/answers: answers must be byte-identical to English`,
    ]);
  });

  it("Q2 alone when there is no multiple-choice item at all", () => {
    expect(
      quizErrors((e) => {
        delete e.quiz.ru;
        e.quiz.en = Array.from({ length: 10 }, () => structuredClone(output(e.quiz.en, 6)));
      }),
    ).toEqual([`error Q2 ${en}: needs 6 multiple-choice and 4 output items; has 0 and 10`]);
  });

  it("Q3: translated questions, options and explanations may differ", () => {
    expect(
      quizErrors((e) => {
        choice(e.quiz.ru, 0)[0] = "Что делает return?";
        choice(e.quiz.ru, 0)[1][0] = "Возвращает значение";
        output(e.quiz.ru, 6).expl = "Сложение.";
      }),
    ).toEqual([]);
  });
});

describe("practice rules", () => {
  const file = `courses/${id}/practice.ru.json`;
  const practiceErrors = (change: Parameters<typeof tree>[0]) =>
    run(change).filter((line) => line.includes("/practice."));

  it("P1: same number of tasks as English", () => {
    expect(practiceErrors((e) => void e.practice.ru!.pop())).toEqual([
      `error P1 ${file}: has 2 tasks, English has 3`,
    ]);
  });

  it("P1: starter code must match English; comments may be translated", () => {
    expect(
      practiceErrors((e) => {
        e.practice.ru![0]!.starter = "# сумма\ndef total(xs):  # список\n    ...";
        e.practice.ru![1]!.starter = "def largest(xs):\n    ...";
        e.practice.ru![2]!.task = "Напиши backwards(s).";
      }),
    ).toEqual([
      `error P1 ${file} /1/starter: starter must be the same code as in English (only comments may differ)`,
    ]);
  });

  it("P1 and C3 apply to Uzbek as well", () => {
    expect(
      run((e) => {
        e.practice.uz = structuredClone(e.practice.en!);
        e.practice.uz[0]!.starter = "def jami(xs):\n    ...";
        e.course!.deliverables.uz = structuredClone(e.course!.deliverables.en);
        e.course!.deliverables.uz[0]!.kind = "watch";
        e.course!.project.uz = null;
      }).filter((line) => line.includes("uz")),
    ).toEqual([
      `error C3 ${courseFile} /deliverables/uz/0: kind and resource URLs must be the same as in English`,
      `warning C3 ${courseFile} /project/uz: English has a project checklist; this locale has none`,
      `error P1 courses/${id}/practice.uz.json /0/starter: starter must be the same code as in English (only comments may differ)`,
    ]);
  });

  it("does nothing without an English file", () => {
    expect(practiceErrors((e) => void delete e.practice.en)).toEqual([]);
  });
});

describe("screen rules", () => {
  const en = `courses/${id}/screens.en.json`;
  const ru = `courses/${id}/screens.ru.json`;
  const screens = () => read<ScreensSource>(`courses/${id}/screens.en.json`);
  const withScreens = (change: (ru: ScreensSource, en: ScreensSource, e: CourseEntry) => void) =>
    run((e) => {
      e.screens = { en: screens(), ru: screens() };
      change(e.screens.ru!, e.screens.en!, e);
    }).filter(
      (line) => line.includes("/screens.") && !line.endsWith("/3: has an example but no exercise"),
    );
  const words = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `w${i}`).join(" ")}</p>`;

  it("the fixture screens and an identical translation have one finding: a screen with an example only", () => {
    expect(
      run((e) => void (e.screens = { en: screens(), ru: screens() })).filter((line) =>
        line.includes("/screens."),
      ),
    ).toEqual([`warning S4 ${en} /3: has an example but no exercise`]);
  });

  it("S3: every exercise needs tests and every example must say whether it is runnable", () => {
    expect(
      withScreens((ruScreens, enScreens) => {
        for (const all of [ruScreens, enScreens]) {
          delete all[1]!.exercise!.tests;
          delete all[1]!.example!.runnable;
          all[2]!.example = null;
        }
      }),
    ).toEqual([
      `error S3 ${en} /1/exercise: has no tests; every exercise needs tests that pass against its solution`,
      `error S3 ${en} /1/example: does not say whether it is runnable; add runnable: true with its output, or runnable: false with why_not_runnable`,
      `warning S4 ${en} /2: has an exercise but no example`,
    ]);
  });

  it("S1: 250 words pass, 251 fail, in any language file", () => {
    expect(
      withScreens((ruScreens, enScreens) => {
        enScreens[0]!.concept = words(250);
        enScreens[1]!.concept = words(251);
        ruScreens[2]!.concept = words(300);
      }),
    ).toEqual([
      `error S1 ${en} /1/concept: concept has 251 words; the limit is 250. Split it into two lessons`,
      `error S1 ${ru} /2/concept: concept has 300 words; the limit is 250. Split it into two lessons`,
    ]);
  });

  it("fixture case: words after an unescaped '<' are counted, and the '<' itself is an error", () => {
    expect(countWords(htmlCase("stray-less-than.html"))).toBe(311);
    expect(
      withScreens((ruScreens, enScreens) => {
        enScreens[0]!.concept = htmlCase("stray-less-than.html");
        enScreens[1]!.example!.explain[0] = "if a < b";
        enScreens[1]!.exercise!.instructions[0] = "Use <code>a &lt; b</code>, 3 > 2 is fine.";
        ruScreens[1]!.exercise!.instructions[0] = "x <= y";
      }),
    ).toEqual([
      `error H3 ${en} /0/concept: has a "<" that is not part of a tag; write it as &lt;`,
      `error S1 ${en} /0/concept: concept has 311 words; the limit is 250. Split it into two lessons`,
      `error H3 ${en} /1/example/explain/0: has a "<" that is not part of a tag; write it as &lt;`,
      `error H3 ${ru} /1/exercise/instructions/0: has a "<" that is not part of a tag; write it as &lt;`,
    ]);
  });

  it("S5: test_messages are for translations, keyed by an exact English assertion message", () => {
    const tests =
      "assert triple(2) == 6, 'triple(2) must be 6'\nassert triple(0) == 0, \"it's zero\"";
    expect(
      withScreens((ruScreens, enScreens) => {
        enScreens[1]!.exercise!.tests = tests;
        ruScreens[1]!.exercise!.tests = tests;
        ruScreens[1]!.exercise!.test_messages = {
          "triple(2) must be 6": "triple(2) должно быть 6",
          "it's zero": "это ноль",
          "triple(2) must be six": "опечатка в ключе",
        };
        enScreens[2]!.exercise!.test_messages = { x: "y" };
      }),
    ).toEqual([
      `error S5 ${en} /2/exercise/test_messages: belongs in translated files only; English messages are in tests`,
      `error S5 ${ru} /1/exercise/test_messages: "triple(2) must be six" is not an assertion message in tests; the key must be the exact English text`,
    ]);
  });

  it("S5: keys are checked against the English tests of the same exercise only", () => {
    expect(
      withScreens((ruScreens, enScreens) => {
        enScreens[1]!.exercise!.tests = "assert triple(2) == 6, 'path C:\\\\tmp is wrong'";
        ruScreens[1]!.exercise!.tests = enScreens[1]!.exercise!.tests;
        enScreens[2]!.exercise!.tests = "assert result == 'ok', 'result must be ok'";
        ruScreens[2]!.exercise!.tests = "assert result == 'ok', 'только в переводе'";
        ruScreens[1]!.exercise!.test_messages = {
          "path C:\\tmp is wrong": "путь C:\\tmp неверный",
          "result must be ok": "сообщение другого упражнения",
        };
        ruScreens[2]!.exercise!.test_messages = { "только в переводе": "нет в английском" };
      }).filter((line) => line.includes(" S5 ")),
    ).toEqual([
      `error S5 ${ru} /1/exercise/test_messages: "result must be ok" is not an assertion message in tests; the key must be the exact English text`,
      `error S5 ${ru} /2/exercise/test_messages: "только в переводе" is not an assertion message in tests; the key must be the exact English text`,
    ]);
  });

  it("S6: a space at the end of a line or a carriage return in tests, solution or starter is information, in the English file only", () => {
    // Each of these is part of the lesson's fingerprint (decision 0012), exactly as written.
    const found = withScreens((ruScreens, enScreens) => {
      for (const all of [ruScreens, enScreens]) {
        all[1]!.exercise!.starter = "def triple(n): \n    ...";
        all[1]!.exercise!.solution = "def triple(n):\r\n    return n * 3\r\n";
        all[1]!.exercise!.tests = "assert triple(2) == 6\nassert triple(0) == 0\t\n\n \n";
        all[2]!.exercise!.starter = "result = ... ";
        // Not reported: spaces before text, an empty line, a final newline, other fields.
        all[2]!.exercise!.solution = "  result = 'ok'\n\n";
        all[2]!.exercise!.checks = "result is the string ok. ";
        all[2]!.exercise!.instructions[0] += " \r\n";
        all[2]!.example!.code += " \r\n";
      }
    });
    expect(found.filter((line) => !line.includes(" S2 "))).toEqual([
      `info S6 ${en} /1/exercise/tests: has a space or tab at the end of a line (line 2, 4); every character of tests, solution and starter is part of the lesson's fingerprint, so removing it later asks every learner who completed the lesson to pass it again`,
      `info S6 ${en} /1/exercise/solution: has a carriage return (line 1, 2); every character of tests, solution and starter is part of the lesson's fingerprint, so removing it later asks every learner who completed the lesson to pass it again`,
      `info S6 ${en} /1/exercise/starter: has a space or tab at the end of a line (line 1); every character of tests, solution and starter is part of the lesson's fingerprint, so removing it later asks every learner who completed the lesson to pass it again`,
      `info S6 ${en} /2/exercise/starter: has a space or tab at the end of a line (line 1); every character of tests, solution and starter is part of the lesson's fingerprint, so removing it later asks every learner who completed the lesson to pass it again`,
    ]);
  });

  it("S6: a field with both is reported for both, and the fixture has neither", () => {
    expect(
      withScreens((_ru, enScreens) => {
        enScreens[1]!.exercise!.tests = "assert triple(2) == 6 \r\nassert triple(0) == 0";
      }).filter((line) => line.includes(" S6 ")),
    ).toHaveLength(2);
    expect(withScreens(() => undefined)).toEqual([]);
  });

  it("S2: a translation must have the same number of screens", () => {
    expect(withScreens((ruScreens) => void ruScreens.pop())).toEqual([
      `error S2 ${ru}: has 3 screens, English has 4`,
    ]);
  });

  it("S2: code may differ only in comments; outputs and settings must be identical", () => {
    expect(
      [
        ...withScreens((ruScreens) => {
          const [, second, third, fourth] = ruScreens;
          second!.example!.code = "def double(n):  # удвоить\n    return n * 2\n\nprint(double(4))";
          second!.exercise!.starter = "def triple(n):\n    pass";
          second!.exercise!.solution = "def triple(n):\n    return 3 * n";
          second!.exercise!.tests = "assert triple(2) == 6";
          second!.example!.output = "8 ";
          third!.example!.output_stream = "stdout";
          delete third!.example!.output_match;
          third!.exercise!.runtime = "torch";
          third!.example!.runnable = false;
          fourth!.example = null;
          ruScreens[0]!.exercise = structuredClone(second!.exercise);
        }),
      ].sort(),
    ).toEqual(
      [
        `error S2 ${ru} /0/exercise: English has no exercise on this screen`,
        `error S2 ${ru} /1/example/output: must be identical to English: has "8 ", English has "8"`,
        `error S2 ${ru} /1/exercise/solution: must be the same code as in English (only comments may differ)`,
        `error S2 ${ru} /1/exercise/starter: must be the same code as in English (only comments may differ)`,
        `error S2 ${ru} /1/exercise/tests: must be the same code as in English (only comments may differ)`,
        `error S2 ${ru} /2/example/output_match: must be identical to English: has nothing, English has "endswith"`,
        `error S2 ${ru} /2/example/runnable: must be identical to English: has false, English has true`,
        `error S2 ${ru} /2/example/output_stream: must be identical to English: has "stdout", English has "stderr"`,
        `error S2 ${ru} /2/exercise/runtime: must be identical to English: has "torch", English has nothing`,
        `error S2 ${ru} /3/example: English has example on this screen`,
      ].sort(),
    );
  });

  it("S2: tests present in English and missing in the translation is a difference", () => {
    expect(withScreens((ruScreens) => void delete ruScreens[1]!.exercise!.tests)).toEqual([
      `error S2 ${ru} /1/exercise/tests: is missing in this translation; English has it`,
    ]);
    expect(withScreens((_ru, enScreens) => void delete enScreens[1]!.exercise!.tests)).toEqual([
      `error S3 ${en} /1/exercise: has no tests; every exercise needs tests that pass against its solution`,
      `error S2 ${ru} /1/exercise/tests: is not in the English file, so it must not be here either`,
    ]);
  });

  it("S2: a translation with more screens than English is reported once", () => {
    expect(withScreens((ruScreens) => void ruScreens.push(structuredClone(ruScreens[0]!)))).toEqual(
      [`error S2 ${ru}: has 5 screens, English has 4`],
    );
  });

  it("S2: a different number of explain bullets or instructions is a warning", () => {
    expect(
      withScreens((ruScreens) => {
        ruScreens[1]!.example!.explain.pop();
        ruScreens[1]!.exercise!.instructions.push("Ещё шаг.");
      }),
    ).toEqual([
      `warning S2 ${ru} /1/example/explain: has 1 items, English has 2; a step may have been lost`,
      `warning S2 ${ru} /1/exercise/instructions: has 2 items, English has 1; a step may have been lost`,
    ]);
  });

  it("S2: translated titles, concepts, explanations and instructions may differ; Uzbek is checked", () => {
    expect(
      withScreens((ruScreens, _en, e) => {
        ruScreens[1]!.title = "Удвоение числа";
        ruScreens[1]!.concept = "<p>Функция принимает значение.</p>";
        ruScreens[1]!.example!.explain = ["Имя функции.", "Печатает 8."];
        ruScreens[1]!.exercise!.instructions = ["Напиши <code>triple(n)</code>."];
        ruScreens[1]!.exercise!.checks = "triple(2) равно 6.";
        e.screens.uz = screens();
        e.screens.uz[1]!.example!.code = "print(9)";
      }),
    ).toEqual([
      `error S2 courses/${id}/screens.uz.json /1/example/code: must be the same code as in English (only comments may differ)`,
    ]);
  });
});

describe("link rules", () => {
  const links = (change: Parameters<typeof tree>[0]) =>
    run(change).filter((line) => / U[123] /.test(line));

  it("checks deliverable resources in every locale", () => {
    expect(
      links((e) => {
        e.course!.deliverables.en[0]!.resources.push(["Paid", "https://paid.example.com/course"]);
        e.course!.deliverables.ru![0]!.resources[0]![1] = "http://docs.python.org/3/";
      }),
    ).toEqual([
      `error U3 ${courseFile} /deliverables/en/0/resources/1/1: "https://paid.example.com/course": host "paid.example.com" is not on the host list. Confirm the resource is free, then add the host to validation/hosts.json`,
      `error U2 ${courseFile} /deliverables/ru/0/resources/0/1: "http://docs.python.org/3/" uses http://. Use https://, or if the site has none, add the host to "http_exceptions" in validation/hosts.json with the reason`,
    ]);
  });

  it("checks links in lesson HTML and in screen text, but not text that only looks like a link", () => {
    expect(
      links((e) => {
        e.lessonHtml.en =
          '<a href="#idea">ok</a> <a class="x" href=\'https://docs.python.org/3/?a=1&amp;b=2\'>ok</a> ' +
          '<a href="/relative">bad</a> <pre><code>&lt;a href="{html.escape(u)}"&gt;</code></pre>';
        e.screens.en = read<ScreensSource>(`courses/${id}/screens.en.json`);
        e.screens.en[1]!.concept = '<p><a href="javascript:alert(1)">x</a></p>';
        e.screens.en[1]!.example!.explain[0] = '<a href="https://user:pw@docs.python.org/">x</a>';
        e.screens.en[1]!.exercise!.instructions[0] = '<a href="ftp://docs.python.org/x">x</a>';
      }),
    ).toEqual([
      `error U1 courses/${id}/lesson.en.html: "/relative" is not an absolute web address; it must start with https:// (or http://)`,
      `error U1 courses/${id}/screens.en.json /1/concept: "javascript:alert(1)" is not an absolute web address; it must start with https:// (or http://)`,
      `error U1 courses/${id}/screens.en.json /1/example/explain/0: "https://user:pw@docs.python.org/" must not contain a user name or password`,
      `error U1 courses/${id}/screens.en.json /1/exercise/instructions/0: "ftp://docs.python.org/x" is not an absolute web address; it must start with https:// (or http://)`,
    ]);
  });

  it("checks links in translated lesson and screens files too", () => {
    expect(
      links((e) => {
        e.lessonHtml.ru = '<a href="https://example.net/a">x</a>';
        e.screens.en = read<ScreensSource>(`courses/${id}/screens.en.json`);
        e.screens.ru = read<ScreensSource>(`courses/${id}/screens.en.json`);
        e.screens.ru[0]!.concept = '<p><a href="https://example.net/b">x</a></p>';
      }).map((line) => line.split(":")[0]),
    ).toEqual([
      `error U3 courses/${id}/lesson.ru.html`,
      `error U3 courses/${id}/screens.ru.json /0/concept`,
    ]);
  });

  it("rejects https: without slashes and a user name without a password", () => {
    expect(
      links((e) => {
        e.lessonHtml.en =
          '<a href="https:docs.python.org/x">a</a><a href="https://user@docs.python.org/">b</a>';
      }),
    ).toEqual([
      `error U1 courses/${id}/lesson.en.html: "https:docs.python.org/x" is not an absolute web address; it must start with https:// (or http://)`,
      `error U1 courses/${id}/lesson.en.html: "https://user@docs.python.org/" must not contain a user name or password`,
    ]);
  });

  it("plain http is accepted, as info, only for a listed exception", () => {
    expect(
      links((e) => {
        e.lessonHtml.en =
          '<a href="http://old.example.edu/book.pdf">a</a><a href="http://new.example.edu/x">b</a>';
      }),
    ).toEqual([
      `info U2 courses/${id}/lesson.en.html: "http://old.example.edu/book.pdf" uses http:// (listed exception)`,
      `error U3 courses/${id}/lesson.en.html: "http://new.example.edu/x": host "new.example.edu" is not on the host list. Confirm the resource is free, then add the host to validation/hosts.json`,
      `error U2 courses/${id}/lesson.en.html: "http://new.example.edu/x" uses http://. Use https://, or if the site has none, add the host to "http_exceptions" in validation/hosts.json with the reason`,
    ]);
  });

  it("fixture cases: an unquoted link and a link after an attribute containing '>' are checked", () => {
    expect(extractHrefs(htmlCase("unquoted-href.html"))).toEqual([
      "https://paid.example.com/course",
    ]);
    expect(extractHrefs(htmlCase("attribute-with-gt.html"))).toEqual([
      "https://paid.example.com/real",
    ]);
    expect(
      links((e) => {
        e.lessonHtml.en = htmlCase("unquoted-href.html") + htmlCase("attribute-with-gt.html");
      }).map((line) => line.split('": host')[0]),
    ).toEqual([
      `error U3 courses/${id}/lesson.en.html: "https://paid.example.com/course`,
      `error U3 courses/${id}/lesson.en.html: "https://paid.example.com/real`,
    ]);
  });

  it("hosts are matched exactly: a subdomain or a look-alike is a different host", () => {
    expect(
      links((e) => {
        e.lessonHtml.en =
          '<a href="https://evildocs.python.org/">a</a><a href="https://docs.python.org.evil.example/">b</a>' +
          '<a href="http://www.old.example.edu/">c</a><a href="https://DOCS.python.org/x">ok</a></a href="https://ignored.example/">';
      }).map((line) => (line.split('": host')[0] ?? "").split(" uses http")[0]),
    ).toEqual([
      `error U3 courses/${id}/lesson.en.html: "https://evildocs.python.org/`,
      `error U3 courses/${id}/lesson.en.html: "https://docs.python.org.evil.example/`,
      `error U3 courses/${id}/lesson.en.html: "http://www.old.example.edu/`,
      `error U2 courses/${id}/lesson.en.html: "http://www.old.example.edu/"`,
    ]);
  });

  it("a link to a host listed for example code only is an error", () => {
    const list = parseHostList({
      hosts: {
        "docs.python.org": { kind: "free-resource" },
        "httpbin.org": { kind: "code-example" },
        localhost: { kind: "code-example" },
        "localhost:8000": { kind: "code-example" },
      },
    });
    const check = (href: string) =>
      checkLink(href, list).map((p) => `${p.level} ${p.rule}: ${p.message}`);
    expect(check("https://docs.python.org/3/")).toEqual([]);
    expect(check("https://httpbin.org/get")).toEqual([
      'error U3: "https://httpbin.org/get": host "httpbin.org" is listed as a placeholder for example code only; content must not link to it',
    ]);
    expect(check("https://localhost:8000/x")).toEqual([
      'error U3: "https://localhost:8000/x": host "localhost" is listed as a placeholder for example code only; content must not link to it',
    ]);
  });

  it("a bare # is not a link target", () => {
    expect(links((e) => void (e.lessonHtml.en = '<a href="#">top</a>'))).toEqual([
      `error U1 courses/${id}/lesson.en.html: "#" is not an absolute web address; it must start with https:// (or http://)`,
    ]);
  });
});

describe("extractHrefs", () => {
  it.each([
    ['<a href="https://a.org/x">t</a>', ["https://a.org/x"]],
    [
      "<a href='https://a.org/?a=1&amp;b=2&#38;c=3&#x26;d=4'>t</a>",
      ["https://a.org/?a=1&b=2&c=3&d=4"],
    ],
    ["<a href=https://a.org/unquoted>t</a>", ["https://a.org/unquoted"]],
    ['<A CLASS="x" HREF="https://a.org/upper">t</A>', ["https://a.org/upper"]],
    ['<a\n  title="a > b"\n  href="https://a.org/after-gt">t</a>', ["https://a.org/after-gt"]],
    [
      '<a title=\'say "hi" href="https://a.org/fake"\' href="https://a.org/real">t</a>',
      ["https://a.org/real"],
    ],
    ['<a data-href="https://a.org/data" href="#real">t</a>', ["#real"]],
    ['<a href=" https://a.org/spaces ">t</a>', ["https://a.org/spaces"]],
    ['<a href="https://a.org/first" href="https://a.org/second">t</a>', ["https://a.org/first"]],
    ['<!-- <a href="https://a.org/comment">t</a> -->', []],
    ['<pre><code>&lt;a href="https://a.org/escaped"&gt;</code></pre>', []],
    ['<area href="https://a.org/area"><link href="https://a.org/link">', []],
    ['see https://a.org/plain and <a name="x">anchor</a>', []],
    ['<a href="">empty</a><a href>none</a>', ["", ""]],
    // A stray "=" must not hide the attribute after it (a browser keeps the href).
    ['<a = href="javascript:hit()">x</a>', ["javascript:hit()"]],
    ['<a =href="https://a.org/glued">x</a>', []],
    ['<a:b href="https://a.org/other-element">x</a:b>', []],
    // A no-break space is not a separator in HTML: the browser's href is the space itself
    // (trimmed here to an empty link, which rule U1 rejects), not the address after it.
    ["<a href=\u00a0 https://a.org/after-nbsp>x</a>", [""]],
    ["<a\u00a0href=https://a.org/not-an-a-element>x</a>", []],
    ['a < b <a href="https://a.org/after-stray">t</a>', ["https://a.org/after-stray"]],
    ['<a href="https://a.org/unterminated', ["https://a.org/unterminated"]],
  ])("%s", (html, expected) => {
    expect(extractHrefs(html)).toEqual(expected);
  });
});

describe("test messages", () => {
  const tests = 'assert f(1) == 2, \'f(1) must be 2\'\nassert g(), "say \\"hi\\""';
  it("recognises a message written with either quote style, and nothing else", () => {
    expect(isAssertionMessage(tests, "f(1) must be 2")).toBe(true);
    expect(isAssertionMessage(tests, 'say "hi"')).toBe(true);
    expect(isAssertionMessage(tests, "f(1) must be")).toBe(false);
    expect(isAssertionMessage(tests, "assert f(1) == 2")).toBe(false);
  });
  it("shows the translation when there is one, otherwise the English message", () => {
    const map = { "f(1) must be 2": "f(1) должно быть 2" };
    expect(localizeTestMessage("f(1) must be 2", map)).toBe("f(1) должно быть 2");
    expect(localizeTestMessage("something else", map)).toBe("something else");
    expect(localizeTestMessage("f(1) must be 2", undefined)).toBe("f(1) must be 2");
    expect(localizeTestMessage("constructor", map)).toBe("constructor");
  });
});

describe("parseHostList", () => {
  const good = { hosts: { "a.org": { kind: "free-resource", note: "" } } };
  it("reads hosts with their kind and note, and http exceptions with their reason", () => {
    const list = parseHostList({
      hosts: { "a.org": { kind: "provider", note: "paid" }, "b.org": { kind: "career-resource" } },
      http_exceptions: { "b.org": "no https" },
    });
    expect([...list.hosts]).toEqual([
      ["a.org", { kind: "provider", note: "paid" }],
      ["b.org", { kind: "career-resource", note: "" }],
    ]);
    expect([...list.httpExceptions]).toEqual([["b.org", "no https"]]);
    expect(parseHostList(good).httpExceptions.size).toBe(0);
  });

  it("accepts the reviewed file's fields, and hosts that appear only in example code", () => {
    const list = parseHostList({
      reviewed_by: "content team",
      reviewed_on: "2026-11-19",
      policy: "free material only",
      hosts: {
        "localhost:8000": { kind: "code-example", note: "local server in example code" },
        localhost: { kind: "code-example", note: "" },
        "httpbin.org": { kind: "code-example", note: "" },
      },
    });
    expect([...list.hosts.keys()]).toEqual(["localhost:8000", "localhost", "httpbin.org"]);
  });

  it("a host with a port or without a dot is allowed for example code only, and says so", () => {
    for (const host of ["localhost:8000", "localhost", "intranet", "a.org:1"]) {
      for (const kind of ["free-resource", "career-resource", "provider"]) {
        expect(() => parseHostList({ hosts: { [host]: { kind } } })).toThrow(
          /is allowed only for kind "code-example"/,
        );
      }
    }
  });

  it.each([
    "a.org:0",
    "a.org:65536",
    "a.org:99999",
    "a.org:",
    ":8000",
    "LOCALHOST:8000",
    "a.org:80:80",
    "[::1]:8000",
    "localhost/path",
    "local host",
    "",
  ])("the code-example host %j is rejected", (host) => {
    expect(() => parseHostList({ hosts: { [host]: { kind: "code-example" } } })).toThrow(
      /is not a host name/,
    );
  });

  it("accepts ports 1 and 65535 for example code", () => {
    const list = parseHostList({
      hosts: { "a.org:1": { kind: "code-example" }, "a.org:65535": { kind: "code-example" } },
    });
    expect(list.hosts.size).toBe(2);
  });

  it("a missing or misspelled kind is reported as such, whatever the host looks like", () => {
    expect(() => parseHostList({ hosts: { localhost: { kind: "Code-Example" } } })).toThrow(
      /host "localhost" needs "kind"/,
    );
  });

  it("checks the review fields", () => {
    expect(() => parseHostList({ ...good, policy: 5 })).toThrow(/"policy" must be text/);
    expect(() => parseHostList({ ...good, reviewed_by: ["a"] })).toThrow(
      /"reviewed_by" must be text/,
    );
    expect(() => parseHostList({ ...good, reviewed_on: "19 Nov" })).toThrow(/YYYY-MM-DD/);
  });

  it("an http exception may not name a code-example host", () => {
    expect(() =>
      parseHostList({
        hosts: { "api.example.test": { kind: "code-example" } },
        http_exceptions: { "api.example.test": "x" },
      }),
    ).toThrow(/http exception "api\.example\.test" is a code-example host/);
  });

  it("the real host list parses, and every link host has a kind", () => {
    const real = parseHostList(
      JSON.parse(readFileSync(path.resolve(dir, "../../../content/validation/hosts.json"), "utf8")),
    );
    expect(real.hosts.size).toBeGreaterThan(90);
    expect(real.hosts.get("localhost:8000")).toMatchObject({ kind: "code-example" });
    expect([...real.httpExceptions.keys()].sort()).toEqual([
      "incompleteideas.net",
      "infolab.stanford.edu",
      "joschu.net",
    ]);
  });

  it.each([
    [null, /must contain "hosts"/],
    [{ hosts: ["a.org"] }, /must contain "hosts": an object/],
    [
      { hosts: { "A.org": { kind: "free-resource" } } },
      /"A\.org" is not a host name\. Write it bare/,
    ],
    [{ hosts: { "https://a.org": { kind: "free-resource" } } }, /is not a host name/],
    [
      { hosts: { "a.org": "free-resource" } },
      /host "a\.org" needs "kind": one of free-resource, career/,
    ],
    [{ hosts: { "a.org": { kind: "paid" } } }, /host "a\.org" needs "kind"/],
    [{ hosts: { "a.org": { kind: "provider", note: 5 } } }, /host "a\.org": "note" must be text/],
    [{ ...good, http_exceptions: ["a.org"] }, /"http_exceptions" must be an object/],
    [{ ...good, http_exceptions: { "a.org": " " } }, /http exception "a\.org" needs a reason/],
    [{ ...good, http_exceptions: { "b.org": "x" } }, /http exception "b\.org" is not in "hosts"/],
    [{ ...good, http_exceptions: { "B.org": "x" } }, /"B\.org" is not a host name/],
    [
      { ...good, http_exeptions: {} },
      /unknown key "http_exeptions"; the keys are description, review, reviewed_by, reviewed_on, policy, hosts, http_exceptions/,
    ],
  ])("rejects %j", (data, message) => {
    expect(() => parseHostList(data)).toThrow(message);
  });
});

describe("countWords", () => {
  it.each([
    ["<p>One two  three.</p>", 3],
    ["<p>one</p><p>two</p>", 2],
    ["re<em>use</em> the <code>yield</code>ed value", 4],
    ["<ul><li>a</li><li>b</li></ul>", 2],
    ["x &amp; y &lt; z &#8212; &mdash; ok", 4],
    ["до &mdash; после &hellip; &rarr; &times; конец", 3],
    ["If a < b then stop. one two three. Later b > a again.", 12],
    ["x <!-- hidden > still hidden --> y", 2],
    ["<style>p { color: red }</style>one<script>var two = 2;</script>", 1],
    ["state-of-the-art don't 3.14 read/write https://a.b/c", 5],
    ["a&nbsp;b a&#160;b a&#xA0;b", 6],
    ["Напиши функцию <code>f(x)</code> — быстро!", 4],
    ["... --- ? !", 0],
    ["line one<br>line two", 4],
    ["", 0],
    ["&#0; &#x110000; &bogus;", 3], // not valid entities: left as written
    ['<p class="a b c" data-x="1 2 3">one</p>', 1],
  ])("%j has %i words", (html, expected) => {
    expect(countWords(html)).toBe(expected);
  });
});

describe("stripPythonComments", () => {
  it.each([
    ["x = 1  # one", "x = 1"],
    ["# only a comment\nx = 1\n\n", "x = 1"],
    ["s = '#not a comment'  # real", "s = '#not a comment'"],
    ["s = \"a # b\" + 'c # d'", "s = \"a # b\" + 'c # d'"],
    ["s = 'it\\'s # here'  # gone", "s = 'it\\'s # here'"],
    ['d = """doc # kept\n# also kept\n"""  # gone', 'd = """doc # kept\n# also kept\n"""'],
    ["d = '''a\n# kept'''", "d = '''a\n# kept'''"],
    ["s = 'unterminated\nx = 1 # gone", "s = 'unterminated\nx = 1"],
    ["print('a')\\", "print('a')\\"],
    ["x = 1  # c\ry = 2", "x = 1\ny = 2"],
    ["x = 1  # c\r\ny = 2\r\n", "x = 1\ny = 2"],
    ["s = 'a\\\r\nb # in'  # c", "s = 'a\\\nb # in'"],
    ['s = """a\n\nb  \n"""  # c', 's = """a\n\nb  \n"""'],
    ['s = """a\\"""  # in\n"""  # out', 's = """a\\"""  # in\n"""'],
    ["x = 1 \u00a0", "x = 1 \u00a0"],
    ["#!/usr/bin/env python\n\tx = 1\t# tab", "\tx = 1"],
  ])("%j", (code, expected) => {
    expect(stripPythonComments(code)).toBe(expected);
  });

  it("treats code that differs only in comments and blank lines as the same", () => {
    expect(sameCodeIgnoringComments("a = 1\n\n# note\nb = 2", "a = 1  # один\nb = 2")).toBe(true);
    expect(sameCodeIgnoringComments("a = 1", "a = 2")).toBe(false);
    expect(sameCodeIgnoringComments("s = '#a'", "s = '#b'")).toBe(false);
    expect(sameCodeIgnoringComments('s = """a\n\nb"""', 's = """a\nb"""')).toBe(false);
    expect(sameCodeIgnoringComments('s = """a  \nb"""', 's = """a\nb"""')).toBe(false);
    expect(sameCodeIgnoringComments("x = 1  # c\ry = 2", "x = 1  # c\ry = 3")).toBe(false);
  });
});

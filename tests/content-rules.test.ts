import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Finding } from "@/content/findings";
import { sameCodeIgnoringComments, stripPythonComments } from "@/content/python";
import { structureRules } from "@/content/rules";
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
const freeHosts = new Set(["docs.python.org"]);
const run = (change?: Parameters<typeof tree>[0]) =>
  brief(structureRules(tree(change), { freeHosts }));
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
      `error C1 ${courseFile} /prerequisites/0: prerequisite "w00-elsewhere" is not in tracks/fixture.json, which lists this course`,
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

  it("C3: translated titles, notes and link labels may differ; an untranslated locale is not a finding", () => {
    expect(
      run((e) => {
        e.course!.deliverables.ru![0]!.resources[0]![0] = "Документация Python";
        e.course!.project = { en: null };
        delete e.course!.deliverables.ru;
      }),
    ).toEqual([]);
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
    }).filter((line) => line.includes("/screens."));
  const words = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `w${i}`).join(" ")}</p>`;

  it("the fixture screens and an identical translation have no findings", () => {
    expect(withScreens(() => {})).toEqual([]);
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
          fourth!.example!.runnable = true;
          fourth!.example = null;
          ruScreens[0]!.exercise = structuredClone(second!.exercise);
        }),
      ].sort(),
    ).toEqual(
      [
        `error S2 ${ru} /0/exercise: English has no exercise on this screen`,
        `error S2 ${ru} /1/example/output: must be identical to English`,
        `error S2 ${ru} /1/exercise/solution: must be the same code as in English (only comments may differ)`,
        `error S2 ${ru} /1/exercise/starter: must be the same code as in English (only comments may differ)`,
        `error S2 ${ru} /1/exercise/tests: must be the same code as in English (only comments may differ)`,
        `error S2 ${ru} /2/example/output_match: must be identical to English`,
        `error S2 ${ru} /2/example/output_stream: must be identical to English`,
        `error S2 ${ru} /2/exercise/runtime: must be identical to English`,
        `error S2 ${ru} /3/example: English has example on this screen`,
      ].sort(),
    );
  });

  it("S2: tests present in English and missing in the translation is a difference", () => {
    expect(withScreens((ruScreens) => void delete ruScreens[1]!.exercise!.tests)).toEqual([
      `error S2 ${ru} /1/exercise/tests: must be the same code as in English (only comments may differ)`,
    ]);
  });

  it("S2: translated titles, concepts, explanations and instructions may differ; Uzbek is checked", () => {
    expect(
      withScreens((ruScreens, _en, e) => {
        ruScreens[1]!.title = "Удвоение числа";
        ruScreens[1]!.concept = "<p>Функция принимает значение.</p>";
        ruScreens[1]!.example!.explain = ["Печатает 8."];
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
      `error U3 ${courseFile} /deliverables/en/0/resources/1/1: new host "paid.example.com": confirm the resource is free, then add the host to content/validation/hosts.json`,
      `warning U2 ${courseFile} /deliverables/ru/0/resources/0/1: "http://docs.python.org/3/" uses http://; use https:// if the site supports it`,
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
      `error U1 courses/${id}/lesson.en.html: "/relative" is not an absolute web address`,
      `error U1 courses/${id}/screens.en.json /1/concept: "javascript:alert(1)" must start with https:// (or http://)`,
      `error U1 courses/${id}/screens.en.json /1/example/explain/0: "https://user:pw@docs.python.org/" must not contain a user name or password`,
      `error U1 courses/${id}/screens.en.json /1/exercise/instructions/0: "ftp://docs.python.org/x" must start with https:// (or http://)`,
    ]);
  });

  it("a bare # is not a link target", () => {
    expect(links((e) => void (e.lessonHtml.en = '<a href="#">top</a>'))).toEqual([
      `error U1 courses/${id}/lesson.en.html: "#" is not an absolute web address`,
    ]);
  });
});

describe("countWords", () => {
  it.each([
    ["<p>One two  three.</p>", 3],
    ["<p>one</p><p>two</p>", 2],
    ["re<em>use</em> the <code>yield</code>ed value", 4],
    ["<ul><li>a</li><li>b</li></ul>", 2],
    ["x &amp; y &lt; z &#8212; &mdash; ok", 5],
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

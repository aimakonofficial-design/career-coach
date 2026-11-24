import path from "node:path";
import { describe, expect, it } from "vitest";
import { discover, loadSchemas } from "../scripts/content/discover";
import { compileCourse } from "@/content/compile";
import type { CompiledQuizItem } from "@/content/compiled";
import {
  gradeQuiz,
  normalizeOutput,
  PASS_MARK,
  quizQuestion,
  quizReport,
  type GradedQuiz,
} from "@/server/quiz";

// Plan item QZ1: grading on the server (plan for Phase 2, sections 7.3 and 11.1).

const choice = (correctIndex: number, n = 0): CompiledQuizItem => ({
  kind: "choice",
  question: `Question ${n}?`,
  options: ["zero", "one", "two", "three"],
  correctIndex,
  explanation: `Because ${n}.`,
});
const output = (answers: string[], n = 0): CompiledQuizItem => ({
  kind: "output",
  code: `print(${n})`,
  answers,
  explanation: `It prints ${n}.`,
});
/** Six choice items (answers 0, 1, 2, 3, 0, 1) and four output items, as the content has. */
const quiz: CompiledQuizItem[] = [
  ...[0, 1, 2, 3, 0, 1].map((correct, n) => choice(correct, n)),
  output(["a\nb"], 6),
  output(["[1, 2]", "[1,2]"], 7),
  output(["'quoted'"], 8),
  output(["привет мир"], 9),
];
const right = [0, 1, 2, 3, 0, 1, "a\nb", "[1, 2]", "'quoted'", "привет мир"];
const wrongAt = (positions: number[]) =>
  right.map((answer, i) =>
    positions.includes(i) ? (typeof answer === "number" ? (answer + 1) % 4 : "nope") : answer,
  );

describe("normalizeOutput", () => {
  it("unifies line endings, trims each line, and reduces runs of spaces and tabs inside a line to one", () => {
    expect(normalizeOutput("a\r\nb\rc\n", "learner")).toBe("a\nb\nc");
    expect(normalizeOutput("  x =\t\t 1   \n\t[1,    2]\t", "learner")).toBe("x = 1\n[1, 2]");
    expect(normalizeOutput("trailing   \nspaces \t ", "content")).toBe("trailing\nspaces");
  });

  it("drops empty lines at the start and the end, and keeps those in between and every line break", () => {
    expect(normalizeOutput("\n \n\t\na\n\n \nb\n \n\n", "learner")).toBe("a\n\n\nb");
    expect(normalizeOutput("a b", "learner")).not.toBe(normalizeOutput("a\nb", "learner"));
    expect(normalizeOutput("", "learner")).toBe("");
    expect(normalizeOutput(" \r\n\t", "learner")).toBe("");
  });

  it("in the learner's text only, no-break spaces become spaces and curly quotes straight ones", () => {
    expect(normalizeOutput("a  b c", "learner")).toBe("a b c");
    expect(normalizeOutput("‘x’ “y”", "learner")).toBe("'x' \"y\"");
    // The content is taken as written.
    expect(normalizeOutput("‘x’ “y”", "content")).toBe("‘x’ “y”");
    expect(normalizeOutput("a b", "content")).toBe("a b");
  });

  it("keeps letters as they are: Cyrillic, and upper and lower case", () => {
    expect(normalizeOutput("  Привет,   МИР \r\n", "learner")).toBe("Привет, МИР");
    expect(normalizeOutput("True", "learner")).not.toBe(normalizeOutput("true", "content"));
  });

  it("takes time linear in the input: 2,000 characters of the worst shapes are instant", () => {
    const shapes = [
      " ".repeat(1999) + "x",
      "\t \t".repeat(666) + "x",
      "\n".repeat(2000),
      "a ".repeat(1000),
    ];
    const started = performance.now();
    for (let i = 0; i < 200; i += 1) for (const shape of shapes) normalizeOutput(shape, "learner");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("gradeQuiz", () => {
  it("ten of ten: the score, a pass, and every item right; the answers are stored as given", () => {
    const answers = ["a\r\nb  ", "[1,2]", "‘quoted’", " привет   мир "];
    const graded = gradeQuiz(quiz, [...right.slice(0, 6), ...answers])!;
    expect(graded.attempt).toEqual({
      answers: [...right.slice(0, 6), ...answers],
      score: 10,
      passed: true,
    });
    expect(graded.items.map((item) => item.right)).toEqual(Array(10).fill(true));
  });

  it("the pass mark is 7: six right fail, seven pass", () => {
    expect(PASS_MARK).toBe(7);
    expect(gradeQuiz(quiz, wrongAt([0, 6, 9, 3]))!.attempt).toMatchObject({
      score: 6,
      passed: false,
    });
    expect(gradeQuiz(quiz, wrongAt([0, 6, 9]))!.attempt).toMatchObject({ score: 7, passed: true });
    expect(gradeQuiz(quiz, wrongAt([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]))!.attempt).toMatchObject({
      score: 0,
      passed: false,
    });
  });

  it("a missing answer is wrong, for either kind", () => {
    const answers: (string | number | null)[] = [...right];
    answers[2] = null;
    answers[7] = null;
    const graded = gradeQuiz(quiz, answers)!;
    expect(graded.attempt.score).toBe(8);
    expect(graded.items[2]!.right).toBe(false);
    expect(graded.items[7]!.right).toBe(false);
    expect(graded.attempt.answers[2]).toBeNull();
  });

  it("an output answer is right when it equals any accepted answer after normalising both, and only then", () => {
    const at = (text: string) => gradeQuiz(quiz, [...right.slice(0, 7), text, ...right.slice(8)])!;
    expect(at("[1, 2]").items[7]!.right).toBe(true);
    expect(at("[1,2]").items[7]!.right).toBe(true);
    expect(at("  [1,\t 2]\n\n").items[7]!.right).toBe(true);
    expect(at("[1,  2] ").items[7]!.right).toBe(true);
    expect(at("[2, 1]").items[7]!.right).toBe(false);
    expect(at("[1, 2]\n[1, 2]").items[7]!.right).toBe(false);
    expect(at("").items[7]!.right).toBe(false);
  });

  it("a choice answer is right only when it is the correct index", () => {
    for (const index of [0, 1, 2, 3]) {
      const answers = [index, ...right.slice(1)];
      expect(gradeQuiz(quiz, answers)!.items[0]!.right).toBe(index === 0);
    }
  });

  it("answers that do not fit the quiz are not graded at all: a type that does not match the kind, an index past the options, the wrong count", () => {
    const at = (i: number, value: unknown) => right.map((answer, j) => (j === i ? value : answer));
    const misfits: unknown[][] = [
      at(0, "0"), // text at a choice item
      at(0, "zero"),
      at(6, 0), // an index at an output item
      at(6, 1),
      right.slice(0, 9),
      [...right, null],
      [],
    ];
    for (const answers of misfits) {
      expect(gradeQuiz(quiz, answers as never), JSON.stringify(answers)).toBeNull();
    }
    // A choice item with three options takes no index 3.
    const three: CompiledQuizItem = { ...choice(0), options: ["a", "b", "c"] } as CompiledQuizItem;
    expect(gradeQuiz([three, ...quiz.slice(1)], at(0, 3) as never)).toBeNull();
    expect(gradeQuiz([three, ...quiz.slice(1)], at(0, 2) as never)).not.toBeNull();
    // Not integers, not in range: refused, never rounded.
    for (const value of [-1, 4, 1.5, Number.NaN, true, {}, []]) {
      expect(gradeQuiz(quiz, at(0, value) as never), String(value)).toBeNull();
    }
  });

  it("a quiz with no items grades nothing", () => {
    expect(gradeQuiz([], [])).toBeNull();
  });
});

describe("what the learner is told (quizReport)", () => {
  /** Every value a report holds, as text: what a leak search looks through. */
  const text = (value: unknown) => JSON.stringify(value);

  it("after a fail: the score, the pass mark, which items were wrong, and explanations only for items answered correctly", () => {
    const graded = gradeQuiz(quiz, wrongAt([1, 6, 7, 8]))!;
    const report = quizReport(graded);
    expect(report).toEqual({
      passed: false,
      score: 6,
      passMark: 7,
      items: [
        { right: true, explanation: "Because 0." },
        { right: false },
        { right: true, explanation: "Because 2." },
        { right: true, explanation: "Because 3." },
        { right: true, explanation: "Because 4." },
        { right: true, explanation: "Because 5." },
        { right: false },
        { right: false },
        { right: false },
        { right: true, explanation: "It prints 9." },
      ],
    });
    // No correct index and no accepted answer of a wrong item, under any key.
    for (const item of report.items) {
      expect(Object.keys(item).sort()).toEqual(item.right ? ["explanation", "right"] : ["right"]);
    }
    expect(text(report)).not.toMatch(/a\\nb|\[1, ?2\]|'quoted'|accepted|correct/);
  });

  it("after a pass: the score, and for every item whether it was right, the accepted answer and the explanation", () => {
    const report = quizReport(gradeQuiz(quiz, wrongAt([1, 7]))!);
    expect(report.passed).toBe(true);
    expect(report.score).toBe(8);
    expect(report.passMark).toBe(7);
    expect(report.items[0]).toEqual({ right: true, accepted: 0, explanation: "Because 0." });
    expect(report.items[1]).toEqual({ right: false, accepted: 1, explanation: "Because 1." });
    expect(report.items[6]).toEqual({ right: true, accepted: "a\nb", explanation: "It prints 6." });
    expect(report.items[7]).toEqual({
      right: false,
      accepted: "[1, 2]",
      explanation: "It prints 7.",
    });
    for (const item of report.items) {
      expect(Object.keys(item).sort()).toEqual(["accepted", "explanation", "right"]);
    }
  });

  it("is built from a list of fields, so nothing else a graded quiz holds reaches the learner", () => {
    const graded = gradeQuiz(quiz, right)!;
    const extra = {
      ...graded,
      itemHashes: ["fingerprint-zero"],
      items: graded.items.map((item) => ({ ...item, itemHash: "fingerprint-one" })),
    } as GradedQuiz;
    expect(text(quizReport(extra))).not.toMatch(/fingerprint|itemHash/);
    expect(Object.keys(quizReport(extra)).sort()).toEqual(["items", "passMark", "passed", "score"]);
  });
});

describe("the question mapper", () => {
  it("gives a choice item its question and options, an output item its code, and nothing else", () => {
    expect(quizQuestion(choice(2, 4))).toEqual({
      kind: "choice",
      question: "Question 4?",
      options: ["zero", "one", "two", "three"],
    });
    expect(quizQuestion(output(["x"], 3))).toEqual({ kind: "output", code: "print(3)" });
    expect(Object.keys(quizQuestion(choice(1))).sort()).toEqual(["kind", "options", "question"]);
    expect(Object.keys(quizQuestion(output(["x"]))).sort()).toEqual(["code", "kind"]);
  });

  it("gives a copy: changing it does not change the content", () => {
    const item = choice(1);
    const question = quizQuestion(item);
    if (question.kind === "choice") question.options.push("changed");
    expect(item.kind === "choice" && item.options).toEqual(["zero", "one", "two", "three"]);
  });
});

describe("every English and Russian quiz in content/ (plan section 11.1)", () => {
  const root = path.resolve(import.meta.dirname, "..", "content");
  const { tree } = discover(root, loadSchemas(root));
  const quizzes = tree.courses.flatMap((entry) =>
    (["en", "ru"] as const).flatMap((locale) => {
      const compiled = compileCourse(entry, locale)?.quiz;
      return compiled && compiled.locale === locale && compiled.sourceLocale === locale
        ? [{ name: `${entry.id} ${locale}`, items: compiled.items }]
        : [];
    }),
  );
  const own = (item: CompiledQuizItem) =>
    item.kind === "choice" ? item.correctIndex : item.answers[0]!;
  const wrong = (item: CompiledQuizItem) =>
    item.kind === "choice" ? (item.correctIndex + 1) % item.options.length : "not this";

  it("there are 62 of each", () => {
    expect(quizzes.filter(({ name }) => name.endsWith(" en"))).toHaveLength(62);
    expect(quizzes.filter(({ name }) => name.endsWith(" ru"))).toHaveLength(62);
  });

  it("each scores 10 of 10 with its own answers, also as a learner might paste them (CRLF, trailing spaces, no-break spaces)", () => {
    for (const { name, items } of quizzes) {
      expect(items, name).toHaveLength(10);
      expect(gradeQuiz(items, items.map(own))!.attempt, name).toMatchObject({
        score: 10,
        passed: true,
      });
      const pasted = items.map((item) =>
        item.kind === "choice"
          ? item.correctIndex
          : `\r\n${item.answers[0]!.replace(/\n/g, "  \r\n").replace(/ /g, " ")}\t\r\n`,
      );
      expect(gradeQuiz(items, pasted)!.attempt.score, name).toBe(10);
    }
  });

  it("every accepted alternative of every output item is right", () => {
    let alternatives = 0;
    for (const { name, items } of quizzes) {
      items.forEach((item, i) => {
        if (item.kind !== "output") return;
        for (const accepted of item.answers) {
          const answers = items.map((other, j) => (j === i ? accepted : own(other)));
          expect(gradeQuiz(items, answers)!.items[i]!.right, `${name} #${i}`).toBe(true);
          alternatives += 1;
        }
      });
    }
    expect(alternatives).toBeGreaterThan(62 * 2 * 4);
  });

  it("each fails with six right and passes with seven", () => {
    for (const { name, items } of quizzes) {
      const answers = (rightCount: number) =>
        items.map((item, i) => (i < rightCount ? own(item) : wrong(item)));
      expect(gradeQuiz(items, answers(6))!.attempt, name).toMatchObject({
        score: 6,
        passed: false,
      });
      expect(gradeQuiz(items, answers(7))!.attempt, name).toMatchObject({ score: 7, passed: true });
    }
  });
});

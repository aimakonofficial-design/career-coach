import type { Finding } from "../findings";
import type { CourseEntry } from "../tree";
import type { ContentLocale, QuizItemSource, QuizMultipleChoiceSource, QuizSource } from "../types";

const isChoice = (item: QuizItemSource): item is QuizMultipleChoiceSource => Array.isArray(item);
const withoutWhitespace = (text: string) => text.replace(/\s+/g, "");

type Add = (level: Finding["level"], rule: string, message: string, at?: string) => void;

/** Lines of code as Python sees them: any line-ending style, final line breaks not counted. */
const codeLines = (code: string) =>
  code.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").length;

export const QUIZ_CHOICE_ITEMS = 6;
export const QUIZ_OUTPUT_ITEMS = 4;
export const QUIZ_MIN_CORRECT_POSITIONS = 3;
export const QUIZ_MAX_CODE_LINES = 12;

/**
 * SPEC section 6. (Q1, exactly 10 items, is in the schema.)
 * Q2 exactly 6 multiple-choice and 4 output-prediction items
 * Q3 a translation has the same kind of item in each position, the same
 *    correctIndex, and byte-identical code and answers
 * Q4 every accepted answer equals answers[0] once whitespace is removed (warning)
 * Q5 at least three different correct positions across the multiple-choice items
 * Q6 output-prediction code has at most 12 lines
 */
export function quizRules(entry: CourseEntry): Finding[] {
  const findings: Finding[] = [];
  const english = entry.quiz.en;

  for (const locale of Object.keys(entry.quiz) as ContentLocale[]) {
    const quiz = entry.quiz[locale]!;
    // `at` is a JSON pointer into the file, the same convention as schema findings.
    const add: Add = (level, rule, message, at) =>
      findings.push({
        level,
        rule,
        course: entry.id,
        file: `courses/${entry.id}/quiz.${locale}.json`,
        at,
        message,
      });

    const choices = quiz.filter(isChoice);
    const outputs = quiz.length - choices.length;
    if (choices.length !== QUIZ_CHOICE_ITEMS || outputs !== QUIZ_OUTPUT_ITEMS) {
      add(
        "error",
        "Q2",
        `needs ${QUIZ_CHOICE_ITEMS} multiple-choice and ${QUIZ_OUTPUT_ITEMS} output items; ` +
          `has ${choices.length} and ${outputs}`,
      );
    }

    const positions = new Set(choices.map((choice) => choice[2]));
    if (choices.length > 0 && positions.size < QUIZ_MIN_CORRECT_POSITIONS) {
      const used = choices.map((choice) => choice[2]).join(", ");
      add(
        "error",
        "Q5",
        `the correct option must be in at least ${QUIZ_MIN_CORRECT_POSITIONS} different positions ` +
          `across the multiple-choice items; correctIndex values are ${used}`,
      );
    }

    quiz.forEach((item, index) => {
      if (isChoice(item)) return;
      const lines = codeLines(item.code);
      if (lines > QUIZ_MAX_CODE_LINES) {
        const message = `code has ${lines} lines; the limit is ${QUIZ_MAX_CODE_LINES}`;
        add("error", "Q6", message, `/${index}/code`);
      }
      const [first, ...variants] = item.answers;
      if (variants.some((v) => withoutWhitespace(v) !== withoutWhitespace(first))) {
        add(
          "warning",
          "Q4",
          "an accepted answer differs from answers[0] by more than spacing",
          `/${index}/answers`,
        );
      }
    });

    if (locale !== "en" && english) parity(english, quiz, add);
  }
  return findings;
}

function parity(english: QuizSource, quiz: QuizSource, add: Add): void {
  quiz.forEach((item, index) => {
    const source = english[index];
    if (source === undefined) return; // length is fixed by the schema
    if (isChoice(item) !== isChoice(source)) {
      add("error", "Q3", "must be the same kind of item as in English", `/${index}`);
    } else if (isChoice(item) && isChoice(source)) {
      if (item[2] !== source[2]) {
        add("error", "Q3", `correctIndex is ${item[2]}, English has ${source[2]}`, `/${index}/2`);
      }
    } else if (!isChoice(item) && !isChoice(source)) {
      if (item.code !== source.code) {
        add("error", "Q3", "code must be byte-identical to English", `/${index}/code`);
      }
      if (JSON.stringify(item.answers) !== JSON.stringify(source.answers)) {
        add("error", "Q3", "answers must be byte-identical to English", `/${index}/answers`);
      }
    }
  });
}

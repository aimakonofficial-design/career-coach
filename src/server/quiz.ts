import type { CompiledQuizItem } from "@/content/compiled";
import type { GradedAttempt, QuizAnswer } from "./repositories/quiz-attempts";

// Grading a quiz, on the server only, against the compiled content the browser never had
// (plan for Phase 2, sections 4.5 and 7.3). Pure functions: no content, no database.

/** The score that passes (plan section 7.3; decision 0011). */
export const PASS_MARK = 7;

/** A question as a page may have it: no correct index, accepted answer or explanation. */
export type QuizQuestion =
  { kind: "choice"; question: string; options: string[] } | { kind: "output"; code: string };

/** Built field by field, as a copy, so nothing else an item holds reaches a page. */
export const quizQuestion = (item: CompiledQuizItem): QuizQuestion =>
  item.kind === "choice"
    ? { kind: "choice", question: item.question, options: [...item.options] }
    : { kind: "output", code: item.code };

const CURLY: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"' };

/**
 * Text as an output answer is compared: line endings unified, each line trimmed, runs of
 * spaces and tabs inside a line made one space, empty lines at the start and the end
 * dropped; line breaks are kept. In the learner's text only, no-break spaces become spaces
 * and curly quotes straight ones. Every pattern is a single character class, so the time
 * is linear in the input, which the schema caps at 2,000 characters.
 */
export function normalizeOutput(text: string, from: "learner" | "content"): string {
  let value = text.replace(/\r\n?/g, "\n");
  if (from === "learner") {
    value = value.replace(/[  ]/g, " ").replace(/[‘’“”]/g, (q) => CURLY[q]!);
  }
  const lines = value.split("\n").map((line) => line.trim().replace(/[ \t]+/g, " "));
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === "") start += 1;
  while (end > start && lines[end - 1] === "") end -= 1;
  return lines.slice(start, end).join("\n");
}

export type GradedItem = { right: boolean; accepted: number | string; explanation: string };
/** `attempt` is what is stored; `items` what the learner may be told once it is stored. */
export type GradedQuiz = { attempt: GradedAttempt; items: GradedItem[] };

/** Whether an answer has the form its item takes: an option's position, or text; or none. */
function fits(item: CompiledQuizItem, answer: unknown): answer is QuizAnswer {
  if (answer === null) return true;
  if (item.kind === "output") return typeof answer === "string";
  return (
    Number.isInteger(answer) && (answer as number) >= 0 && (answer as number) < item.options.length
  );
}

/**
 * Grades one answer per item, in order. A missing answer (null) is wrong. Null when the
 * answers do not fit the quiz (another count, or an answer of the wrong kind): such a
 * submission did not come from the quiz page and is not graded or stored. The score and
 * the pass are computed here, never taken from a request.
 */
export function gradeQuiz(
  items: readonly CompiledQuizItem[],
  answers: readonly unknown[],
): GradedQuiz | null {
  if (items.length === 0 || answers.length !== items.length) return null;
  if (!items.every((item, i) => fits(item, answers[i]))) return null;
  const given = answers as QuizAnswer[];
  const graded = items.map((item, i): GradedItem => {
    const answer = given[i];
    if (item.kind === "choice") {
      return {
        right: answer === item.correctIndex,
        accepted: item.correctIndex,
        explanation: item.explanation,
      };
    }
    const typed = typeof answer === "string" ? normalizeOutput(answer, "learner") : null;
    return {
      right:
        typed !== null &&
        item.answers.some((accepted) => normalizeOutput(accepted, "content") === typed),
      accepted: item.answers[0] ?? "",
      explanation: item.explanation,
    };
  });
  const score = graded.filter((item) => item.right).length;
  return { attempt: { answers: [...given], score, passed: score >= PASS_MARK }, items: graded };
}

export type QuizReport =
  | { passed: true; score: number; passMark: number; items: GradedItem[] }
  | {
      passed: false;
      score: number;
      passMark: number;
      items: ({ right: true; explanation: string } | { right: false })[];
    };

/**
 * What `submitQuiz` answers once the attempt is stored, built field by field. After a
 * pass: every item's verdict, accepted answer and explanation. After a fail (assumption
 * N3): which items were wrong, and the explanation only of those answered correctly; never
 * a correct index or an accepted answer.
 */
export function quizReport(graded: GradedQuiz): QuizReport {
  const { score, passed } = graded.attempt;
  if (passed) {
    const items = graded.items.map(({ right, accepted, explanation }) => ({
      right,
      accepted,
      explanation,
    }));
    return { passed: true, score, passMark: PASS_MARK, items };
  }
  const items = graded.items.map((item) =>
    item.right
      ? { right: true as const, explanation: item.explanation }
      : { right: false as const },
  );
  return { passed: false, score, passMark: PASS_MARK, items };
}

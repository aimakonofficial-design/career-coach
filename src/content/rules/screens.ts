import type { Finding } from "../findings";
import { sameCodeIgnoringComments } from "../python";
import type { CourseEntry } from "../tree";
import type { ContentLocale, ScreenSource } from "../types";
import { CONCEPT_WORD_LIMIT, countWords } from "../words";

/**
 * S1 a screen's `concept` has at most 250 visible words
 * S2 a translation has the same screens: the same parts on each screen, the
 *    same code (comments may differ) and byte-identical outputs and settings
 */
export function screenRules(entry: CourseEntry): Finding[] {
  const findings: Finding[] = [];
  const english = entry.screens.en;

  for (const locale of Object.keys(entry.screens) as ContentLocale[]) {
    const screens = entry.screens[locale]!;
    const add = (rule: string, message: string, at?: string) =>
      findings.push({
        level: "error",
        rule,
        course: entry.id,
        file: `courses/${entry.id}/screens.${locale}.json`,
        at,
        message,
      });

    screens.forEach((screen, index) => {
      const words = countWords(screen.concept);
      if (words > CONCEPT_WORD_LIMIT) {
        const message = `concept has ${words} words; the limit is ${CONCEPT_WORD_LIMIT}. Split it into two lessons`;
        add("S1", message, `/${index}/concept`);
      }
    });

    if (locale === "en" || !english) continue;
    if (screens.length !== english.length) {
      add("S2", `has ${screens.length} screens, English has ${english.length}`);
      continue;
    }
    screens.forEach((screen, index) => {
      for (const problem of parity(english[index]!, screen)) {
        add("S2", problem.message, `/${index}/${problem.at}`);
      }
    });
  }
  return findings;
}

type Problem = { at: string; message: string };

function parity(english: ScreenSource, screen: ScreenSource): Problem[] {
  const problems: Problem[] = [];
  const code = (at: string, a: string | undefined, b: string | undefined) => {
    const same = a === undefined || b === undefined ? a === b : sameCodeIgnoringComments(a, b);
    if (!same) {
      problems.push({
        at,
        message: "must be the same code as in English (only comments may differ)",
      });
    }
  };
  const exact = (at: string, a: unknown, b: unknown) => {
    if (a !== b) problems.push({ at, message: "must be identical to English" });
  };

  for (const part of ["example", "exercise"] as const) {
    if ((english[part] === null) !== (screen[part] === null)) {
      problems.push({
        at: part,
        message: `English ${english[part] ? "has" : "has no"} ${part} on this screen`,
      });
    }
  }
  if (english.example && screen.example) {
    code("example/code", english.example.code, screen.example.code);
    exact("example/output", english.example.output, screen.example.output);
    exact("example/runnable", english.example.runnable, screen.example.runnable);
    exact("example/output_stream", english.example.output_stream, screen.example.output_stream);
    exact("example/output_match", english.example.output_match, screen.example.output_match);
  }
  if (english.exercise && screen.exercise) {
    code("exercise/starter", english.exercise.starter, screen.exercise.starter);
    code("exercise/solution", english.exercise.solution, screen.exercise.solution);
    code("exercise/tests", english.exercise.tests, screen.exercise.tests);
    exact("exercise/runtime", english.exercise.runtime, screen.exercise.runtime);
  }
  return problems;
}

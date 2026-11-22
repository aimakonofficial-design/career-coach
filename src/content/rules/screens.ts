import type { Finding } from "../findings";
import { sameCodeIgnoringComments } from "../python";
import { isAssertionMessage } from "../test-messages";
import type { CourseEntry } from "../tree";
import type { ContentLocale, ScreenSource } from "../types";
import { CONCEPT_WORD_LIMIT, countStrayLessThan, countWords } from "../words";

/**
 * S1 a screen's `concept` has at most 250 visible words
 * S3 every exercise has tests, and every example says whether it is runnable
 *    (checked in the English file; a translation must match it, rule S2)
 * S4 a screen has an example and an exercise, or neither (warning)
 * S5 `test_messages` appears only in translations, and each key is an
 *    assertion message of that exercise's tests
 * S6 a space or tab at the end of a line, or a carriage return, in an exercise's
 *    `tests`, `solution` or `starter` (information; English file only): each is part of
 *    the lesson's fingerprint, so tidying it later puts "needs re-check" on completions
 * H3 a "<" in a screen's HTML text that starts no tag must be written &lt;
 * S2 a translation has the same screens: the same parts on each screen, the
 *    same code (comments may differ) and byte-identical outputs and settings;
 *    a different number of explain bullets or instructions is a warning
 */
export function screenRules(entry: CourseEntry): Finding[] {
  const findings: Finding[] = [];
  const english = entry.screens.en;

  for (const locale of Object.keys(entry.screens) as ContentLocale[]) {
    const screens = entry.screens[locale]!;
    const add = (rule: string, message: string, at?: string, level: Finding["level"] = "error") =>
      findings.push({
        level,
        rule,
        course: entry.id,
        file: `courses/${entry.id}/screens.${locale}.json`,
        at,
        message,
      });

    screens.forEach((screen, index) => {
      const htmlFields: [string, string][] = [
        ["concept", screen.concept],
        ...(screen.example?.explain ?? []).map((html, i): [string, string] => [
          `example/explain/${i}`,
          html,
        ]),
        ...(screen.exercise?.instructions ?? []).map((html, i): [string, string] => [
          `exercise/instructions/${i}`,
          html,
        ]),
      ];
      for (const [at, html] of htmlFields) {
        if (countStrayLessThan(html) > 0) {
          add("H3", 'has a "<" that is not part of a tag; write it as &lt;', `/${index}/${at}`);
        }
      }
      if (locale === "en") {
        if (screen.exercise && screen.exercise.tests === undefined) {
          const message = "has no tests; every exercise needs tests that pass against its solution";
          add("S3", message, `/${index}/exercise`);
        }
        for (const name of ["tests", "solution", "starter"] as const) {
          const lines = (screen.exercise?.[name] ?? "").split("\n");
          const kinds: [string, RegExp][] = [
            ["a space or tab at the end of a line", /[ \t]\r?$/],
            ["a carriage return", /\r/],
          ];
          for (const [what, pattern] of kinds) {
            const where = lines.flatMap((line, i) => (pattern.test(line) ? [i + 1] : []));
            if (where.length === 0) continue;
            const message =
              `has ${what} (line ${where.join(", ")}); every character of tests, solution and ` +
              "starter is part of the lesson's fingerprint, so removing it later asks every " +
              "learner who completed the lesson to pass it again";
            add("S6", message, `/${index}/exercise/${name}`, "info");
          }
        }
        if (screen.example && screen.example.runnable === undefined) {
          const message =
            "does not say whether it is runnable; add runnable: true with its output, " +
            "or runnable: false with why_not_runnable";
          add("S3", message, `/${index}/example`);
        }
        if ((screen.example === null) !== (screen.exercise === null)) {
          const what = screen.example ? "an example but no exercise" : "an exercise but no example";
          add("S4", `has ${what}`, `/${index}`, "warning");
        }
      }
      const messages = screen.exercise?.test_messages;
      if (messages) {
        const at = `/${index}/exercise/test_messages`;
        const tests = english?.[index]?.exercise?.tests ?? screen.exercise?.tests ?? "";
        if (locale === "en") {
          add("S5", "belongs in translated files only; English messages are in tests", at);
        } else {
          for (const key of Object.keys(messages)) {
            if (!isAssertionMessage(tests, key)) {
              const message = `${JSON.stringify(key)} is not an assertion message in tests; the key must be the exact English text`;
              add("S5", message, at);
            }
          }
        }
      }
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
        add("S2", problem.message, `/${index}/${problem.at}`, problem.level);
      }
    });
  }
  return findings;
}

type Problem = { at: string; message: string; level?: "warning" };

const show = (value: unknown) => (value === undefined ? "nothing" : JSON.stringify(value));

function parity(english: ScreenSource, screen: ScreenSource): Problem[] {
  const problems: Problem[] = [];
  const code = (at: string, a: string | undefined, b: string | undefined) => {
    if (a !== undefined && b === undefined) {
      problems.push({ at, message: "is missing in this translation; English has it" });
    } else if (a === undefined && b !== undefined) {
      problems.push({ at, message: "is not in the English file, so it must not be here either" });
    } else if (a !== undefined && b !== undefined && !sameCodeIgnoringComments(a, b)) {
      const message = "must be the same code as in English (only comments may differ)";
      problems.push({ at, message });
    }
  };
  const exact = (at: string, a: unknown, b: unknown) => {
    if (a !== b) {
      problems.push({
        at,
        message: `must be identical to English: has ${show(b)}, English has ${show(a)}`,
      });
    }
  };
  const count = (at: string, a: unknown[], b: unknown[]) => {
    if (a.length !== b.length) {
      const message = `has ${b.length} items, English has ${a.length}; a step may have been lost`;
      problems.push({ at, message, level: "warning" });
    }
  };

  for (const part of ["example", "exercise"] as const) {
    if ((english[part] === null) !== (screen[part] === null)) {
      const message = `English ${english[part] ? "has" : "has no"} ${part} on this screen`;
      problems.push({ at: part, message });
    }
  }
  if (english.example && screen.example) {
    code("example/code", english.example.code, screen.example.code);
    count("example/explain", english.example.explain, screen.example.explain);
    exact("example/output", english.example.output, screen.example.output);
    exact("example/runnable", english.example.runnable, screen.example.runnable);
    exact("example/output_stream", english.example.output_stream, screen.example.output_stream);
    exact("example/output_match", english.example.output_match, screen.example.output_match);
  }
  if (english.exercise && screen.exercise) {
    count("exercise/instructions", english.exercise.instructions, screen.exercise.instructions);
    code("exercise/starter", english.exercise.starter, screen.exercise.starter);
    code("exercise/solution", english.exercise.solution, screen.exercise.solution);
    code("exercise/tests", english.exercise.tests, screen.exercise.tests);
    exact("exercise/runtime", english.exercise.runtime, screen.exercise.runtime);
  }
  return problems;
}

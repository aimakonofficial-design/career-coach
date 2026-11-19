import type { Finding } from "../findings";
import {
  bannedCharacters,
  checkHtml,
  lessonProfile,
  preBlocks,
  screenProfile,
  tagCounts,
} from "../html-rules";
import { sameCodeIgnoringComments } from "../python";
import type { CourseEntry } from "../tree";
import type { ContentLocale } from "../types";
import { countStrayLessThan } from "../words";

/**
 * H1 HTML uses only allowlisted tags, attributes and values, properly nested
 * H2 a translated lesson has the same tags as English and the same code in
 *    each <pre> block (comments may differ); no lesson contains a backtick,
 *    "${" or U+FFFD
 * H3 in a lesson, a "<" that starts no tag should be written &lt; (warning;
 *    in screens it is an error, see the screen rules)
 */
export function htmlRules(entry: CourseEntry): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding["level"], rule: string, file: string, message: string, at?: string) =>
    findings.push({
      level,
      rule,
      course: entry.id,
      file: `courses/${entry.id}/${file}`,
      at,
      message,
    });

  for (const locale of Object.keys(entry.screens) as ContentLocale[]) {
    const file = `screens.${locale}.json`;
    entry.screens[locale]!.forEach((screen, index) => {
      const fields: [string, string][] = [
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
      for (const [at, html] of fields) {
        for (const problem of checkHtml(html, screenProfile)) {
          add("error", "H1", file, problem, `/${index}/${at}`);
        }
      }
    });
  }

  const english = entry.lessonHtml.en;
  for (const locale of Object.keys(entry.lessonHtml) as ContentLocale[]) {
    const file = `lesson.${locale}.html`;
    const html = entry.lessonHtml[locale]!;
    for (const problem of checkHtml(html, lessonProfile)) add("error", "H1", file, problem);
    for (const banned of bannedCharacters(html)) add("error", "H2", file, `contains ${banned}`);
    const strays = countStrayLessThan(html);
    if (strays > 0) {
      const message = `has ${strays} "<" that start no tag; write them as &lt;`;
      add("warning", "H3", file, message);
    }

    if (locale === "en" || english === undefined) continue;
    const [source, translated] = [tagCounts(english), tagCounts(html)];
    for (const tag of new Set([...source.keys(), ...translated.keys()])) {
      const [a, b] = [source.get(tag) ?? 0, translated.get(tag) ?? 0];
      if (a !== b) add("error", "H2", file, `has ${b} <${tag}> tags, English has ${a}`);
    }
    const [sourceCode, translatedCode] = [preBlocks(english), preBlocks(html)];
    if (sourceCode.length === translatedCode.length) {
      translatedCode.forEach((code, index) => {
        if (!sameCodeIgnoringComments(sourceCode[index]!, code)) {
          const message = "must be the same code as in English (only comments may differ)";
          add("error", "H2", file, message, `code block ${index + 1}`);
        }
      });
    }
  }
  return findings;
}

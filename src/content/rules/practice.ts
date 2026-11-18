import type { Finding } from "../findings";
import { sameCodeIgnoringComments } from "../python";
import type { CourseEntry } from "../tree";
import type { ContentLocale } from "../types";

/** P1 a translation has the same number of tasks, and each starter equals English except comments. */
export function practiceRules(entry: CourseEntry): Finding[] {
  const findings: Finding[] = [];
  const english = entry.practice.en;
  if (!english) return findings;

  for (const locale of Object.keys(entry.practice) as ContentLocale[]) {
    if (locale === "en") continue;
    const tasks = entry.practice[locale]!;
    const add = (message: string, at?: string) =>
      findings.push({
        level: "error",
        rule: "P1",
        course: entry.id,
        file: `courses/${entry.id}/practice.${locale}.json`,
        at,
        message,
      });

    if (tasks.length !== english.length) {
      add(`has ${tasks.length} tasks, English has ${english.length}`);
      continue;
    }
    tasks.forEach((task, index) => {
      if (!sameCodeIgnoringComments(task.starter, english[index]!.starter)) {
        add(
          "starter must be the same code as in English (only comments may differ)",
          `task ${index + 1}`,
        );
      }
    });
  }
  return findings;
}

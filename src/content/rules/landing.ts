import type { Finding } from "../findings";
import type { HostList } from "../host-list";
import { checkHtml, screenProfile } from "../html-rules";
import { checkLink, extractHrefs } from "../links";
import { sameCodeIgnoringComments } from "../python";
import { isAssertionMessage } from "../test-messages";
import type { ContentTree } from "../tree";
import type { ContentLocale } from "../types";
import { countStrayLessThan } from "../words";

/**
 * The landing exercise (content/landing/exercise.<locale>.json, plan section 7.8) is
 * held to the rules of a screen's exercise, under the same ids:
 * H1 and H3 for its instructions; U1-U3 for their links; S5 for `test_messages`;
 * S2 for a translation: the same starter, solution and tests as English (comments may
 * differ), and the same number of instructions (a warning).
 * L2 its English tests or solution are a course exercise's (comments aside): the landing
 *    exercise is public, and a lesson's tests are not (plan section 4.1).
 */
export function landingRules(tree: ContentTree, hostList: HostList): Finding[] {
  const findings: Finding[] = [];
  const landing = tree.landing;
  const english = landing?.en;
  for (const entry of english ? tree.courses : []) {
    (entry.screens.en ?? []).forEach((screen, index) => {
      for (const name of ["tests", "solution"] as const) {
        const code = screen.exercise?.[name];
        if (code === undefined || !sameCodeIgnoringComments(code, english![name])) continue;
        findings.push({
          level: "error",
          rule: "L2",
          course: null,
          file: "landing/exercise.en.json",
          at: `/${name}`,
          message: `is the ${name} of courses/${entry.id}/screens.en.json lesson ${index + 1}; write the landing exercise for the landing page, since its tests are public and a lesson's are not`,
        });
      }
    });
  }
  for (const locale of Object.keys(landing ?? {}) as ContentLocale[]) {
    const exercise = landing![locale]!;
    const add = (rule: string, message: string, at?: string, level: Finding["level"] = "error") =>
      findings.push({
        level,
        rule,
        course: null,
        file: `landing/exercise.${locale}.json`,
        at,
        message,
      });

    exercise.instructions.forEach((html, i) => {
      const at = `/instructions/${i}`;
      for (const problem of checkHtml(html, screenProfile)) add("H1", problem, at);
      if (countStrayLessThan(html) > 0) {
        add("H3", 'has a "<" that is not part of a tag; write it as &lt;', at);
      }
      for (const href of extractHrefs(html)) {
        for (const problem of checkLink(href, hostList)) {
          add(problem.rule, problem.message, at, problem.level);
        }
      }
    });

    const messages = exercise.test_messages;
    if (messages && locale === "en") {
      add(
        "S5",
        "belongs in translated files only; English messages are in tests",
        "/test_messages",
      );
    } else if (messages) {
      for (const key of Object.keys(messages)) {
        if (isAssertionMessage(english!.tests, key)) continue;
        const message = `${JSON.stringify(key)} is not an assertion message in tests; the key must be the exact English text`;
        add("S5", message, "/test_messages");
      }
    }

    if (locale === "en" || !english) continue;
    for (const name of ["starter", "solution", "tests"] as const) {
      if (!sameCodeIgnoringComments(english[name], exercise[name])) {
        add("S2", "must be the same code as in English (only comments may differ)", `/${name}`);
      }
    }
    if (exercise.instructions.length !== english.instructions.length) {
      const message = `has ${exercise.instructions.length} items, English has ${english.instructions.length}; a step may have been lost`;
      add("S2", message, "/instructions", "warning");
    }
  }
  return findings;
}

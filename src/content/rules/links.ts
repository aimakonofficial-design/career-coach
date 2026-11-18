import type { Finding } from "../findings";
import type { HostList } from "../host-list";
import { checkLink, extractHrefs } from "../links";
import type { CourseEntry } from "../tree";
import type { ContentLocale } from "../types";

/** U1-U3 for every link a course contains: deliverable resources and links in HTML. */
export function linkRules(entry: CourseEntry, hostList: HostList): Finding[] {
  const findings: Finding[] = [];
  const check = (file: string, at: string | undefined, href: string) => {
    for (const problem of checkLink(href, hostList)) {
      findings.push({ ...problem, course: entry.id, file: `courses/${entry.id}/${file}`, at });
    }
  };

  if (entry.course) {
    for (const [locale, deliverables] of Object.entries(entry.course.deliverables)) {
      deliverables.forEach((deliverable, d) => {
        deliverable.resources.forEach(([, url], r) => {
          check("course.json", `/deliverables/${locale}/${d}/resources/${r}/1`, url);
        });
      });
    }
  }

  for (const locale of Object.keys(entry.lessonHtml) as ContentLocale[]) {
    for (const href of extractHrefs(entry.lessonHtml[locale]!)) {
      check(`lesson.${locale}.html`, undefined, href);
    }
  }

  for (const locale of Object.keys(entry.screens) as ContentLocale[]) {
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
        for (const href of extractHrefs(html))
          check(`screens.${locale}.json`, `/${index}/${at}`, href);
      }
    });
  }
  return findings;
}

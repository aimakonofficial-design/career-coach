import { countFindings, sortFindings, type Finding } from "../../src/content/findings";

export type Report = {
  courses: number;
  findings: Finding[];
  /** Courses with no screens yet (rule F4), listed so they are never mistaken for passing. */
  lessonsPending: string[];
};

export function buildReport(courses: number, findings: readonly Finding[]): Report {
  const sorted = sortFindings(findings);
  return {
    courses,
    findings: sorted,
    lessonsPending: sorted.filter((f) => f.rule === "F4").map((f) => f.course ?? ""),
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * One line per finding: `level · rule · file · location · message`, grouped by
 * course. Info findings (for example "no Uzbek file yet") are counted, not listed.
 */
export function formatReport(report: Report): string {
  const counts = countFindings(report.findings);
  const lines: string[] = [];
  let group: string | null | undefined;

  for (const finding of report.findings) {
    if (finding.level === "info" || finding.rule === "F4") continue;
    if (finding.course !== group) {
      group = finding.course;
      lines.push("", group ?? "(tracks and tree)");
    }
    const parts = [finding.level.toUpperCase().padEnd(7), finding.rule, finding.file ?? "-"];
    if (finding.at) parts.push(finding.at);
    lines.push(`  ${parts.join(" · ")} · ${finding.message}`);
  }

  if (report.lessonsPending.length > 0) {
    lines.push(
      "",
      `Lessons pending (no screens yet): ${plural(report.lessonsPending.length, "course")}`,
    );
    lines.push(`  ${report.lessonsPending.join(", ")}`);
  }

  lines.push(
    "",
    `${plural(report.courses, "course")} checked · ${plural(counts.error, "error")} · ` +
      `${plural(counts.warning, "warning")} · ${counts.info} info`,
    counts.error > 0 ? "FAILED: fix the errors above." : "OK: no errors.",
  );
  return lines.join("\n").trimStart();
}

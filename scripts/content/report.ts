import {
  countFindings,
  sortFindings,
  type Finding,
  type FindingCounts,
} from "../../src/content/findings";

export type Report = {
  ok: boolean;
  courses: number;
  counts: FindingCounts;
  findings: Finding[];
  /** Courses with no screens yet (rule F4), listed so they are never mistaken for passing. */
  lessonsPending: string[];
  /** Whether snippets were executed. A run that executed nothing must say so. */
  execution: "not implemented" | "skipped";
};

const isPending = (f: Finding) => f.rule === "F4" && f.level === "warning";

export function buildReport(
  courses: number,
  findings: readonly Finding[],
  execution: Report["execution"],
): Report {
  const sorted = sortFindings(findings);
  const counts = countFindings(sorted);
  return {
    ok: counts.error === 0,
    courses,
    counts,
    findings: sorted,
    lessonsPending: sorted.filter(isPending).map((f) => f.course ?? ""),
    execution,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * One line per finding: `LEVEL · rule · file · location · message`, grouped by
 * course. Every error and warning is listed, except "lessons pending" warnings,
 * which are listed together at the end. Info findings (for example "no Uzbek
 * file yet") are counted, not listed.
 */
export function formatReport(report: Report): string {
  const lines: string[] = [];
  let group: string | null | undefined;

  for (const finding of report.findings) {
    if (finding.level === "info" || isPending(finding)) continue;
    if (finding.course !== group) {
      group = finding.course;
      lines.push("", group ?? "(tracks and tree)");
    }
    const parts = [finding.level.toUpperCase().padEnd(7), finding.rule, finding.file ?? "-"];
    if (finding.at) parts.push(finding.at);
    lines.push(`  ${parts.join(" · ")} · ${finding.message}`);
  }

  const pending = report.lessonsPending;
  if (pending.length > 0) {
    lines.push("", `Lessons pending (no screens yet): ${plural(pending.length, "course")}`);
    lines.push(`  ${pending.join(", ")}`);
  }

  const { counts } = report;
  lines.push(
    "",
    report.execution === "skipped"
      ? "Code execution: skipped (--no-exec)."
      : "Code execution: NOT RUN. Execution rules are not implemented yet; no snippet was verified.",
    `${plural(report.courses, "course")} checked · ${plural(counts.error, "error")} · ` +
      `${plural(counts.warning, "warning")} · ${counts.info} info`,
    report.ok ? "OK: no errors." : "FAILED: fix the errors above.",
  );
  return lines.join("\n").trimStart();
}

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
  /** What happened to code. A run that executed nothing must say so. */
  execution: Execution;
  /** Exercise tests (one per locale) checked by rule X10; null when Python could not start. */
  testsChecked: number | null;
  /** Rule U4: the day of the link check read, null for none recent; absent when not read. */
  linkStatus?: string | null;
};

export type Execution =
  { status: "skipped" } | { status: "ran"; executed: number; notExecuted: number; failed: number };

const isPending = (f: Finding) => f.rule === "F4" && f.level === "warning";

export function buildReport(
  courses: number,
  findings: readonly Finding[],
  execution: Execution,
  testsChecked: number | null,
  linkStatus?: string | null,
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
    testsChecked,
    ...(linkStatus === undefined ? {} : { linkStatus }),
  };
}

/** Keeps a finding on one line: control characters (newlines, escapes) are shown, not sent. */
const oneLine = (text: string) =>
  text.replace(/[\u0000-\u001f\u007f]/g, (c) => JSON.stringify(c).slice(1, -1));
/** File names are quoted when they have edge spaces or control characters, so those are visible. */
const showFile = (file: string) =>
  oneLine(file) !== file || file !== file.trim() ? JSON.stringify(file) : file;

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
    const file = finding.file === null ? "-" : showFile(finding.file);
    const parts = [finding.level.toUpperCase().padEnd(7), finding.rule, file];
    if (finding.at) parts.push(oneLine(finding.at));
    lines.push(`  ${parts.join(" · ")} · ${oneLine(finding.message)}`);
  }

  const pending = report.lessonsPending;
  if (pending.length > 0) {
    lines.push("", `Lessons pending (no screens yet): ${plural(pending.length, "course")}`);
    lines.push(`  ${pending.map(oneLine).join(", ")}`);
  }

  const { counts } = report;
  lines.push(
    "",
    report.testsChecked === null
      ? "Top-level asserts (X10): not checked; Python could not start (see the X10 error)."
      : `Top-level asserts (X10): ${plural(report.testsChecked, "exercise test")} checked.`,
    report.execution.status === "skipped"
      ? "Code execution: skipped (--no-exec). No code was verified."
      : `Code execution: ${report.execution.executed} executed · ` +
          `${report.execution.notExecuted} not executed (needs runner, or marked not runnable) · ` +
          `${report.execution.failed} failed`,
  );
  if (report.linkStatus !== undefined) {
    lines.push(
      report.linkStatus === null
        ? "Link status (U4): no recent link status; dead links are not shown."
        : `Link status (U4): from the link check of ${report.linkStatus}.`,
    );
  }
  lines.push(
    `${plural(report.courses, "course")} checked · ${plural(counts.error, "error")} · ` +
      `${plural(counts.warning, "warning")} · ${counts.info} info`,
    report.ok ? "OK: no errors." : "FAILED: fix the errors above.",
  );
  return lines.join("\n").trimStart();
}

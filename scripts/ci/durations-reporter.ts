/**
 * Plan item CI5: a Playwright reporter, beside the CI ones, that prints each test's duration as
 * it ends and, at the end, the time before the first test, each project's total and the
 * fifteen slowest tests. Nothing reads these lines; it writes no file, so the JSON report the
 * gates read is unchanged. Every hook catches its own errors: Playwright fails a run whose
 * reporter throws, and this one must never turn a run red, nor green (onEnd returns nothing).
 */
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

type Row = { project: string; title: string; ms: number; status: string };
type Times = {
  rows: Row[];
  setupMs: number | null;
  testsMs: number | null;
  afterMs: number | null;
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`.padStart(7);

export function durationSummary({ rows, setupMs, testsMs, afterMs }: Times, count = 15): string[] {
  const lines = ["Durations (plan item CI5)"];
  const time = (label: string, ms: number | null) => {
    if (ms !== null) lines.push(`  ${label}: ${seconds(ms).trim()}`);
  };
  time("before the first test (build, both servers, global setup)", setupMs);
  time("from the first test's start to the last one's end", testsMs);
  time("after the last test (teardown, servers stopped)", afterMs);
  const total = (label: string, of: Row[]) => {
    const ms = of.reduce((sum, { ms }) => sum + ms, 0);
    lines.push(`  ${label}: ${of.length} test${of.length === 1 ? "" : "s"}, ${seconds(ms).trim()}`);
  };
  for (const project of new Set(rows.map((r) => r.project)))
    total(
      project,
      rows.filter((r) => r.project === project),
    );
  total("all projects", rows);
  const slowest = [...rows].sort((a, b) => b.ms - a.ms).slice(0, count);
  lines.push(`The ${slowest.length} slowest tests:`);
  slowest.forEach(({ project, title, ms, status }, i) =>
    lines.push(`${String(i + 1).padStart(4)}. ${seconds(ms)}  ${status}  ${project} › ${title}`),
  );
  return lines;
}

type Options = { now?: () => number; write?: (line: string) => void };

export default class DurationsReporter implements Reporter {
  private readonly now: () => number;
  private readonly write: (line: string) => void;
  private readonly start: number;
  private first: number | null = null;
  private last: number | null = null;
  private readonly rows: Row[] = [];

  // Playwright passes its own options (configDir and others); only these two are read.
  constructor(options: Options = {}) {
    this.now = typeof options.now === "function" ? options.now : Date.now;
    this.write =
      typeof options.write === "function"
        ? options.write
        : (line) => process.stdout.write(`${line}\n`);
    this.start = this.now();
  }

  private safe(work: () => void): void {
    try {
      work();
    } catch (error) {
      try {
        process.stderr.write(`durations reporter (plan item CI5) failed, ignored: ${error}\n`);
      } catch {
        // Nothing left to tell; the run's result is not this reporter's to change.
      }
    }
  }

  // It adds lines but is not the run's output: Playwright still picks its terminal reporter
  // exactly as it would without this one.
  printsToStdio(): boolean {
    return false;
  }

  onTestBegin(): void {
    this.safe(() => {
      this.first ??= this.now();
    });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.safe(() => {
      this.last = this.now();
      const project = test.parent.project()?.name ?? "";
      const row = {
        project,
        title: test.titlePath().slice(2).join(" › "),
        ms: result.duration,
        status: result.status,
      };
      this.rows.push(row);
      const retry = result.retry > 0 ? ` (retry ${result.retry})` : "";
      this.write(`[duration] ${seconds(row.ms)}  ${row.status}${retry}  ${project} › ${row.title}`);
    });
  }

  onEnd(): void {
    this.safe(() => {
      const end = this.now();
      const { first, last, start } = this;
      const lines = durationSummary({
        rows: this.rows,
        setupMs: first === null ? null : first - start,
        testsMs: first === null || last === null ? null : last - first,
        afterMs: last === null ? null : end - last,
      });
      for (const line of lines) this.write(line);
    });
  }
}

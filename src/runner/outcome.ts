/**
 * What a page may show of a run (plan phase 2, sections 4.2 and 4.5). Everything that came
 * from the worker is the learner's own program talking: it is cut to what a console shows,
 * and characters that could reorder or hide text are replaced. Every string here is still
 * to be rendered as a text node, never as HTML.
 */
import type { ChecksReport, SnippetResult } from "@/content/py-harness";

/** How a run ended, as the client reports it. */
export type RunEnd =
  | { kind: "result"; result: SnippetResult }
  /** Ran longer than the limit and was stopped. */
  | { kind: "timeout" }
  /** Sent more messages or more text than a run may. */
  | { kind: "flood" }
  /** The worker broke, or could not load what the code imports. */
  | { kind: "failed" }
  /** There is no runner: unsupported, unsafe, or not loaded. Nothing ran. */
  | { kind: "unavailable" };

export const CONSOLE_LINES = 500;
export const CONSOLE_CHARS = 64_000;
const MESSAGE_CHARS = 2_000;

export type ShownText = { text: string; cut: boolean };
export type Outcome =
  | { kind: Exclude<RunEnd["kind"], "result"> }
  | {
      kind: "result";
      stdout: ShownText;
      stderr: ShownText;
      error: { type: string; message: string; line: number | null; module: string | null } | null;
      checks: ChecksReport | null;
    };

// C0 controls except tab and line feed, DEL and the C1 controls, and the characters that
// change the direction of text or hide it: a program's output must not be able to make a
// line read as something else (a "passed" that was never printed in that order).
const UNSAFE =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** The text with those characters replaced by U+FFFD, and no longer than `most`. */
export function shown(text: string, most = MESSAGE_CHARS): string {
  const cut = text.length > most ? `${text.slice(0, most)}\u2026` : text;
  return cut.replace(/\r\n?/g, "\n").replace(UNSAFE, "\ufffd");
}

/** At most 500 lines and 64,000 characters of a stream, and whether anything was left out. */
export function consoleText(text: string): ShownText {
  let kept = text.slice(0, CONSOLE_CHARS);
  let end = -1;
  for (let line = 0; line < CONSOLE_LINES && end < kept.length; line++) {
    const next = kept.indexOf("\n", end + 1);
    end = next === -1 ? kept.length : next;
  }
  kept = kept.slice(0, end);
  const cut = kept.length < text.length && text.slice(kept.length) !== "\n";
  return { text: kept.replace(/\r\n?/g, "\n").replace(UNSAFE, "\ufffd"), cut };
}

function shownChecks(checks: ChecksReport): ChecksReport {
  const { total, passed, failed } = checks;
  if (!failed) return { total, passed, failed };
  const { check, line, learnerLine, operator, left, right, rightIsLiteral } = failed;
  const base = {
    check,
    line,
    learnerLine,
    source: shown(failed.source),
    type: shown(failed.type, 200),
    message: shown(failed.message),
  };
  if (operator === undefined || left === undefined || right === undefined) {
    return { total, passed, failed: base };
  }
  const sides = { operator, left: shown(left), right: shown(right), rightIsLiteral };
  return { total, passed, failed: { ...base, ...sides } };
}

/** What to show for a run. A result is shown as the worker gave it: it is not proof (4.5). */
export function outcomeOf(end: RunEnd): Outcome {
  if (end.kind !== "result") return { kind: end.kind };
  const { stdout, stderr, error, checks } = end.result;
  return {
    kind: "result",
    stdout: consoleText(stdout),
    stderr: consoleText(stderr),
    error: error && {
      type: shown(error.type, 200),
      message: shown(error.message),
      line: error.line,
      module: error.module === null ? null : shown(error.module, 200),
    },
    checks: checks ? shownChecks(checks) : null,
  };
}

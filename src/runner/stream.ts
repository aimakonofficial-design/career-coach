/**
 * The page's hold on what a run prints while it runs (plan phase 2, 4.2 "Output"; R3). The
 * worker has its own cap, but the page does not rely on it: whatever arrives, at most what
 * a console shows of each stream is held (and one character more, so that a cut can be
 * seen), the rest is refused, and the page is told at most once every OUTPUT_EVERY_MS, so a
 * print loop cannot keep it busy. The run's result, when there is one, replaces all of this.
 */
import { CONSOLE_CHARS, CONSOLE_LINES, consoleText, type ShownText } from "./outcome";
import type { OutputStream } from "./protocol";

export const OUTPUT_EVERY_MS = 100;

/** What to show of each stream so far: cleaned, cut text, as the console shows a result's. */
export type LiveOutput = Record<OutputStream, ShownText>;

type Held = { text: string; lines: number; cut: boolean };

export function createOutput(onUpdate: (output: LiveOutput) => void) {
  const held: Record<OutputStream, Held> = {
    stdout: { text: "", lines: 0, cut: false },
    stderr: { text: "", lines: 0, cut: false },
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const show = ({ text, cut }: Held): ShownText => {
    const shown = consoleText(text);
    return { text: shown.text, cut: shown.cut || cut };
  };
  const tell = () => {
    clearTimeout(timer);
    timer = undefined;
    onUpdate({ stdout: show(held.stdout), stderr: show(held.stderr) });
  };

  return {
    /** A piece of a stream, already checked for shape (parseWorkerMessage). */
    add(stream: OutputStream, text: string, cut: boolean) {
      if (closed) return;
      const into = held[stream];
      const before = { length: into.text.length, cut: into.cut };
      const full = into.text.length > CONSOLE_CHARS || into.lines > CONSOLE_LINES;
      const taken = full ? "" : text.slice(0, CONSOLE_CHARS + 1 - into.text.length);
      into.text += taken;
      for (let at = taken.indexOf("\n"); at !== -1; at = taken.indexOf("\n", at + 1))
        into.lines += 1;
      into.cut ||= cut || taken.length < text.length;
      const changed = into.text.length !== before.length || into.cut !== before.cut;
      if (changed && timer === undefined) timer = setTimeout(tell, OUTPUT_EVERY_MS);
    },
    /** The run ended: what is pending is told at once, and nothing is taken after. */
    close() {
      if (closed) return;
      closed = true;
      if (timer !== undefined) tell();
    },
    /** Characters held of a stream (for tests: the hold is bounded). */
    held: (stream: OutputStream) => held[stream].text.length,
  };
}

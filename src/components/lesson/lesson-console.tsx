import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { consoleView, type ConsoleLine } from "@/runner/console-lines";
import type { LiveOutput } from "@/runner/stream";

const TONE = { ok: "text-console-ok", bad: "text-console-bad", dim: "text-console-dim", plain: "" };

type Props = {
  /** The number of the last Run that ended, for `data-runs`. */
  runs: number;
  /** What the program printed: streamed while it runs, then the result's (section 4.2). */
  shown: LiveOutput | undefined;
  lines: ConsoleLine[];
  /** A Run is going, and, for the first one, Python is still loading. */
  waiting: boolean;
  loading: boolean;
  seconds: number;
};

/**
 * The lesson's console (plan phase 2, section 7.2): what the program printed, as a log that
 * is not read out, and the verdict in a status region announced once, then the lines under
 * it. Everything from a run is rendered as text.
 */
export function LessonConsole({ runs, shown, lines, waiting, loading, seconds }: Props) {
  const t = useTranslations("lesson");
  const { status, rest } = consoleView(lines, { waiting, loading });
  const line = (item: ConsoleLine, index: number) =>
    "key" in item ? (
      <p key={index} className={TONE[item.tone]}>
        {item.key === "noInput"
          ? t.rich("console.noInput", { code: (chunks) => <code lang="en">{chunks}</code> })
          : t(`console.${item.key}`, item.values)}
      </p>
    ) : "label" in item ? (
      <p key={index} className="flex gap-2 pl-4">
        <span className="text-console-dim w-20 flex-none">{t(`console.${item.label}`)}</span>
        <span lang="en" className="min-w-0 wrap-anywhere">
          {item.text}
        </span>
      </p>
    ) : (
      <p
        key={index}
        lang={item.code ? "en" : undefined}
        className={cn(
          item.code && "pl-4",
          item.bad && TONE.bad,
          "wrap-anywhere whitespace-pre-wrap",
        )}
      >
        {item.text}
      </p>
    );

  return (
    <section
      aria-labelledby="console-title"
      className="bg-console text-console-foreground min-h-24 rounded-lg p-3 font-mono text-sm"
      data-testid="console"
      data-runs={runs}
    >
      {/* What the program printed: a log that is not read out line by line. */}
      <div role="log" aria-live="off" className="wrap-anywhere whitespace-pre-wrap">
        {shown?.stdout.text}
        {/* Error output is labelled, not told apart by colour alone. */}
        {shown?.stderr.text && (
          <span className="text-console-dim">
            <span className="block">{t("console.stderr")}</span>
            {shown.stderr.text}
          </span>
        )}
      </div>
      {(shown?.stdout.cut || shown?.stderr.cut) && (
        <p className="text-console-dim">{t("console.cut")}</p>
      )}
      {/* The verdict, announced once. */}
      <div role="status" data-verdict>
        {status.kind === "loading" ? (
          <p>
            {t.rich("console.loading", {
              seconds,
              count: (chunks) => <span aria-hidden="true">{chunks}</span>,
            })}
          </p>
        ) : status.kind === "running" ? (
          <p className="text-console-dim">{t("console.running")}</p>
        ) : status.kind === "line" ? (
          line(status.line, 0)
        ) : (
          <p className="text-console-dim">{t("console.nothingRun")}</p>
        )}
      </div>
      {rest.map((item, index) => line(item, index + 1))}
    </section>
  );
}

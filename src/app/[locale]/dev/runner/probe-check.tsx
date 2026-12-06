"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { browserWorker } from "@/runner/client";
import { countVerdicts, runProbe, type ProbeEnd } from "@/runner/probe";
import { PROBE_ATTEMPTS } from "@/runner/protocol";

/**
 * The probe of the worker's policy (plan phase 2, section 4.6): a worker of its own, started
 * when the button is pressed, never one that runs code from the box above.
 */
export function ProbeCheck() {
  const t = useTranslations("devRunner.probe");
  const [end, setEnd] = useState<ProbeEnd | "running" | null>(null);
  const busy = useRef(false);
  // Disabled until hydrated: a press before React attaches the handler would do nothing.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  // A press while the probe runs does nothing; the button keeps the focus throughout.
  async function start() {
    if (busy.current) return;
    busy.current = true;
    setEnd("running");
    setEnd(await runProbe(browserWorker));
    busy.current = false;
  }

  const state = end === null ? "idle" : end === "running" ? "running" : end.kind;
  return (
    <section aria-labelledby="probe-title" className="flex flex-col gap-2">
      <h2 id="probe-title" className="font-medium">
        {t("title")}
      </h2>
      <p className="text-muted-foreground text-sm">{t("intro")}</p>
      <Button
        className="h-11 self-start px-4 aria-disabled:opacity-50"
        onClick={start}
        disabled={state === "running" || !hydrated}
        focusableWhenDisabled
      >
        {t("start")}
      </Button>
      <p aria-live="polite" data-probe-state={state}>
        {typeof end === "object" && end?.kind === "done"
          ? t("state.done", countVerdicts(end.verdicts))
          : state === "idle"
            ? ""
            : t(`state.${state}`)}
      </p>
      {typeof end === "object" && end?.kind === "done" && (
        <ol aria-label={t("results")} className="list-decimal pl-6 text-sm">
          {PROBE_ATTEMPTS.map((attempt, i) => (
            <li key={attempt} data-attempt={attempt} data-verdict={end.verdicts[i]}>
              {t(`attempts.${attempt}`)}: {t(`verdicts.${end.verdicts[i] ?? "failed"}`)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

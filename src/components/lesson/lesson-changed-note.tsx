"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** After "Use the starting code": the learner's text it replaced, or null when it was the same. */
export type Used = { undo: string | null };

type Props = {
  note: "recheck" | "changed";
  /** The lesson's starting code, and the language its comments are written in when not the page's. */
  starter: { code: string; lang?: string };
  used: Used | null;
  onUse: () => void;
  onUndo: (text: string) => void;
};

/**
 * The note on a lesson whose exercise changed since it was completed or started (plan 4.4,
 * "Needs re-check"; the architect's ruling D2 and the designer's L3b-2b-3). The learner's code
 * stays in the editor; the lesson's starting code is offered, with an undo. Not live, except
 * the line that says the starting code was put in the editor.
 */
export function LessonChangedNote({ note, starter, used, onUse, onUndo }: Props) {
  const t = useTranslations("lesson");
  const [open, setOpen] = useState(false);
  const block = useId();
  const button = "h-11 px-4";
  const undo = used?.undo ?? null;

  return (
    <div
      className="border-border-strong bg-background text-foreground rounded-lg border p-3 text-sm"
      data-testid="changed-note"
    >
      <p>{t(`${note}.note`)}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button
          variant="outline"
          className={button}
          aria-expanded={open}
          aria-controls={block}
          onClick={() => setOpen(!open)}
        >
          {t(open ? "starter.hide" : "starter.show")}
        </Button>
      </div>
      <div id={block} hidden={!open} className="mt-3">
        <pre
          tabIndex={0}
          role="region"
          aria-label={t("starter.title")}
          lang={starter.lang}
          className="bg-muted text-foreground focus-visible:outline-foreground max-h-[24rem] overflow-auto rounded-lg p-3 font-mono outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid"
        >
          {starter.code}
        </pre>
        {!used && (
          <Button
            variant="outline"
            className={`${button} mt-3`}
            onClick={() => {
              setOpen(false);
              onUse();
            }}
          >
            {t("starter.use")}
          </Button>
        )}
      </div>
      {/* The one announced line, there from the start so that it is read when it appears. */}
      <div aria-live="polite">
        {used && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p>{t("starter.used")}</p>
            {undo !== null && (
              <Button variant="outline" className={button} onClick={() => onUndo(undo)}>
                {t("starter.undo")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

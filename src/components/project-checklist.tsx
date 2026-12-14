"use client";

import { useTranslations } from "next-intl";
import { createContext, use, useRef, useState, type ReactNode } from "react";
import { markStored } from "@/components/fresh-on-return";
import { sendTick, settle, start, tick, type Checklist } from "@/lib/project-checklist";
import { cn } from "@/lib/utils";

// The parts of the project page that change with a tick (plan item J1b-1b). The page renders
// everything else and hands these plain data only: the items' saved state and its user's tag.
const Ticks = createContext<{ list: Checklist; press: (key: string) => void }>({
  list: start([]),
  press: () => {},
});

/**
 * Holds the checklist, and is the page's outer box. A tick is saved at once; a refused or
 * failed one puts its box back with its line, read once from a polite live region, and the
 * focus stays on the box. On `other_user` the page stops and sends nothing more (#166).
 */
export function ProjectChecklist(props: {
  courseId: string;
  user: string;
  items: { key: string; done: boolean }[];
  children: ReactNode;
}) {
  const [list, setList] = useState(() => start(props.items));
  const latest = useRef(list);
  const apply = (change: (c: Checklist) => Checklist) => {
    latest.current = change(latest.current);
    setList(latest.current);
  };
  async function press(key: string) {
    const changed = tick(latest.current, key);
    if (!changed) return;
    apply(() => changed);
    const done = changed.shown[key] === true;
    const outcome = await sendTick(props.courseId, { key, done, user: props.user });
    if (typeof outcome === "object") markStored();
    apply((c) => settle(c, key, outcome));
  }
  return (
    <Ticks value={{ list, press: (key) => void press(key) }}>
      <div className="flex min-h-dvh flex-col">{props.children}</div>
    </Ticks>
  );
}

/** The stop line, above the checklist; its live region is there from the first render. */
export function StopLine() {
  const t = useTranslations("project");
  return (
    <div aria-live="polite">
      {use(Ticks).list.stopped ? (
        <p className="border-danger bg-danger-soft text-danger rounded-lg border p-3">
          {t("otherUser")}
        </p>
      ) : null}
    </div>
  );
}

const doneOf = (list: Checklist) => Object.values(list.shown).filter(Boolean).length;

export function ProjectCount({ total }: { total: number }) {
  const t = useTranslations("course");
  return (
    <p className="text-sm font-semibold">
      {t("projectCount", { done: doneOf(use(Ticks).list), total })}
    </p>
  );
}

/** The line above the way on while the course is not done. */
export function QuizLine({ total }: { total: number }) {
  const t = useTranslations("project");
  return t(doneOf(use(Ticks).list) === total ? "allDoneQuizNotOpen" : "quizNotOpen");
}

/** An item's checkbox, labelled by its kind and title (the children), and its status. */
export function ItemTick({ id, children }: { id: string; children: ReactNode }) {
  const t = useTranslations("project");
  const { list, press } = use(Ticks);
  const done = list.shown[id] === true;
  return (
    <>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 pt-2.5 font-semibold">
        <input
          type="checkbox"
          checked={done}
          onChange={() => press(id)}
          aria-describedby={`line-${id}`}
          aria-disabled={list.stopped || undefined}
          className="accent-foreground mt-0.5 size-5 shrink-0"
        />
        <span className="min-w-0 break-words">{children}</span>
      </label>
      <p
        className={cn(
          "pl-8 text-sm whitespace-nowrap sm:pt-2.5 sm:pl-0",
          done ? "text-success font-semibold" : "text-muted-foreground",
        )}
      >
        {t(done ? "done" : "notDone")}
      </p>
    </>
  );
}

/** An item's line, in a polite live region there from the first render; ✗ is in each key. */
export function ItemLine({ id }: { id: string }) {
  const t = useTranslations("project");
  const line = use(Ticks).list.lines[id];
  return (
    <div id={`line-${id}`} aria-live="polite" className="sm:col-span-2 sm:pl-8">
      {line ? <p className="text-danger max-w-[66ch] text-sm font-medium">{t(line)}</p> : null}
    </div>
  );
}

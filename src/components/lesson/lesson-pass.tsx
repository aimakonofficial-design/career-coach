"use client";

import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { stopOffline } from "./stop-offline";
import { cn } from "@/lib/utils";

/**
 * One filled button at a time (decision 0011 Q2): Run until the lesson's tests pass, Next
 * from then on, and Next from the start on a lesson without an exercise or one completed
 * before. Outside a lesson's provider Next is the filled one.
 */
/**
 * Also what the bar's offline line may say (L3b-2b-2): whether this lesson's code is kept on
 * the device ("kept"), cannot be ("none"), or was removed ("gone"); null without an exercise.
 * And whether a way off the page was pressed while offline (`navOffline`).
 */
export type Copy = "kept" | "none" | "gone" | null;
const Passed = createContext<{
  passed: boolean;
  pass: () => void;
  copy: Copy;
  setCopy: (copy: Copy) => void;
  navOffline: boolean;
  setNavOffline: (pressed: boolean) => void;
}>({
  passed: true,
  pass: () => {},
  copy: null,
  setCopy: () => {},
  navOffline: false,
  setNavOffline: () => {},
});

export function LessonPass({ initial, children }: { initial: boolean; children: ReactNode }) {
  const [passed, setPassed] = useState(initial);
  const [copy, setCopy] = useState<Copy>(null);
  const [navOffline, setNavOffline] = useState(false);
  const pass = () => setPassed(true);
  return (
    <Passed value={{ passed, pass, copy, setCopy, navOffline, setNavOffline }}>{children}</Passed>
  );
}

export const usePassed = () => useContext(Passed);

/** A link of the lesson page's own chrome: it does not leave the page while offline. */
export function LessonLink(props: ComponentProps<typeof Link>) {
  const { setNavOffline } = usePassed();
  return (
    <Link
      {...props}
      // The pressed link keeps the focus; nothing navigates at `online` by itself.
      onClick={(event) => stopOffline(event, navigator.onLine, () => setNavOffline(true))}
    />
  );
}

export function NextLink({ className, ...props }: ComponentProps<typeof Link>) {
  const variant = usePassed().passed ? "default" : "outline";
  return (
    <LessonLink
      {...props}
      className={cn(buttonVariants({ variant, size: "lg" }), "min-h-11 px-4", className)}
    />
  );
}

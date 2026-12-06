"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * One filled button at a time (decision 0011 Q2): Run until the lesson's tests pass, Next
 * from then on, and Next from the start on a lesson without an exercise or one completed
 * before. Outside a lesson's provider Next is the filled one.
 */
const Passed = createContext({ passed: true, pass: () => {} });

export function LessonPass({ initial, children }: { initial: boolean; children: ReactNode }) {
  const [passed, setPassed] = useState(initial);
  return <Passed value={{ passed, pass: () => setPassed(true) }}>{children}</Passed>;
}

export const usePassed = () => useContext(Passed);

export function NextLink({
  href,
  rel,
  children,
}: {
  href: string;
  rel?: string;
  children: ReactNode;
}) {
  const variant = usePassed().passed ? "default" : "outline";
  return (
    <Link
      href={href}
      rel={rel}
      className={cn(
        buttonVariants({ variant, size: "lg" }),
        // An outline button's boundary is --border-strong (tokens.md 2.1).
        variant === "outline" && "border-border-strong",
        "min-h-11 px-4",
      )}
    >
      {children}
    </Link>
  );
}

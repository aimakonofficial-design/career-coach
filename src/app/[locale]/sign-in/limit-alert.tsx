"use client";

import { useLocale, useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

const never = () => () => undefined;

const clock = (until: string, locale: string, timeZone?: string) =>
  new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
    timeZoneName: timeZone ? "short" : undefined,
  }).format(new Date(until));

/**
 * The sign-in limit's sentence (plan for Phase 2, section 6.1), in the sign-in page's
 * existing alert. The time is the device's: the server renders it in UTC, named, and the
 * browser replaces it with its own time zone's as soon as it hydrates.
 */
export function LimitAlert({ scope, until }: { scope: "ip" | "global"; until: string }) {
  const t = useTranslations("signIn");
  const locale = useLocale();
  const time = useSyncExternalStore(
    never,
    () => clock(until, locale),
    () => clock(until, locale, "UTC"),
  );
  return (
    <p role="alert" className="text-destructive text-sm">
      {t(scope === "ip" ? "limitedNetwork" : "limitedAll", { time })}
    </p>
  );
}

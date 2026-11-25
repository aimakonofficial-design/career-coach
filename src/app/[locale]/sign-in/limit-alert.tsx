"use client";

import { useLocale, useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

const never = () => () => undefined;

const clock = (until: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    new Date(until),
  );

/** Built by hand, not by Intl: Node's and the browser's locale data differ (hydration). */
const utc = (until: string) => `${until.slice(11, 16)} UTC`;

/** The sign-in limit's sentence (plan 6.1): UTC from the server, the device's after hydration. */
export function LimitAlert({ scope, until }: { scope: "ip" | "global"; until: string }) {
  const t = useTranslations("signIn");
  const locale = useLocale();
  const time = useSyncExternalStore(
    never,
    () => clock(until, locale),
    () => utc(until),
  );
  return (
    <p role="alert" className="text-destructive text-sm">
      {t(scope === "ip" ? "limitedNetwork" : "limitedAll", { time })}
    </p>
  );
}

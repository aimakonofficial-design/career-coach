"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { usePassed } from "./lesson-pass";

/**
 * The first line of the lesson's bar (the architect's D4; the designer's L3b-2b-2): below lg,
 * on a lesson with an exercise, a reminder while offline, not announced (the line under the
 * editor is); at every width, after a way off the page is pressed offline, a polite line in its
 * place. Both go at `online`, which navigates nowhere by itself.
 */
export function LessonOfflineBar() {
  const t = useTranslations("lesson");
  const { copy, navOffline, setNavOffline } = usePassed();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const connection = () => {
      setOffline(!navigator.onLine);
      if (navigator.onLine) setNavOffline(false);
    };
    connection();
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    return () => {
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
    };
  }, [setNavOffline]);
  const reminder = offline && !navOffline && (copy === "kept" || copy === "none");
  const line = "text-foreground px-4 pt-2 text-center text-sm";

  return (
    <>
      {/* Polite and atomic, there from the start; not a status: the verdict is the page's one. */}
      <p aria-live="polite" aria-atomic="true" className={navOffline ? line : "sr-only"}>
        {offline && navOffline ? t("offlineNav") : ""}
      </p>
      {reminder && (
        <p className={`${line} lg:hidden`}>
          {t(copy === "kept" ? "offlineBar" : "offlineBarNoCopy")}
        </p>
      )}
    </>
  );
}

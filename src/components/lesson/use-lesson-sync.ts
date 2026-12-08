import { useState } from "react";
import { createLessonSync, type LessonSync } from "@/runner/lesson-sync";

/** The page's one `LessonSync`, made with its first render's lesson, version and code. */
export function useLessonSync(base: string, version: number, code: string, user: string) {
  return useState<LessonSync>(() => createLessonSync(base, version, undefined, code, user))[0];
}

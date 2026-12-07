import { useState } from "react";
import { createLessonSync, type LessonSync } from "@/runner/lesson-sync";

/** The page's one `LessonSync`, made with its first render's lesson and version. */
export function useLessonSync(base: string, version: number): LessonSync {
  return useState(() => createLessonSync(base, version))[0];
}

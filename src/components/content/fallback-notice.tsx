import { getTranslations } from "next-intl/server";

/** One line of text, not a banner or a dialog: this content is shown in English for now. */
export async function FallbackNotice({ kind }: { kind: "lesson" | "lessons" | "course" | "part" }) {
  const t = await getTranslations("content");
  const key = {
    lesson: "lessonNotTranslated",
    lessons: "lessonsNotTranslated",
    course: "courseNotTranslated",
    part: "partlyTranslated",
  };
  return (
    <p data-testid="fallback-notice" className="text-muted-foreground border-l-2 pl-3 text-sm">
      {t(key[kind])}
    </p>
  );
}

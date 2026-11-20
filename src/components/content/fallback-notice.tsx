import { getTranslations } from "next-intl/server";

/** One line of text, not a banner or a dialog: this content is shown in English for now. */
export async function FallbackNotice({ kind }: { kind: "lesson" | "course" | "part" }) {
  const t = await getTranslations("content");
  return (
    <p data-testid="fallback-notice" className="text-muted-foreground border-l-2 pl-3 text-sm">
      {t(
        kind === "lesson"
          ? "lessonNotTranslated"
          : kind === "course"
            ? "courseNotTranslated"
            : "partlyTranslated",
      )}
    </p>
  );
}

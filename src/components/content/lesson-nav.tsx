import { getTranslations } from "next-intl/server";
import { LessonOfflineBar } from "@/components/lesson/lesson-offline-bar";
import { NextLink } from "@/components/lesson/lesson-pass";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

type Props = {
  courseId: string;
  current: number;
  lessons: { n: number; title: string }[];
};

/**
 * The bar at the bottom of a lesson: Previous, position, Next. Next is filled, as the one
 * primary button, except while a lesson's Run is (`NextLink`); on the last lesson it leads
 * back to the course.
 */
export async function LessonNav({ courseId, current, lessons }: Props) {
  const t = await getTranslations("lesson");
  const total = lessons.length;
  const href = (n: number) => `/courses/${courseId}/lessons/${n}`;
  const control = "min-h-11 px-4";

  return (
    <nav
      aria-label={t("navigation")}
      className="bg-background/95 sticky bottom-0 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <LessonOfflineBar />
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-2">
        {current > 1 ? (
          <Link
            href={href(current - 1)}
            rel="prev"
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), control)}
          >
            {t("previous")}
          </Link>
        ) : (
          <span className={control} aria-hidden="true" />
        )}

        <p className="text-muted-foreground text-sm lg:hidden" data-testid="lesson-position">
          {t("position", { current, total })}
        </p>
        {/* From lg: eleven or more 44px dots and two buttons do not fit a tablet in portrait. */}
        <ol className="hidden items-center gap-1 lg:flex">
          {lessons.map((lesson) => (
            <li key={lesson.n}>
              <Link
                href={href(lesson.n)}
                aria-label={t("dotLabel", { n: lesson.n, title: lesson.title })}
                title={t("dotLabel", { n: lesson.n, title: lesson.title })}
                aria-current={lesson.n === current ? "page" : undefined}
                className="group flex size-11 items-center justify-center rounded-full"
              >
                <span className="bg-border group-hover:bg-foreground/50 group-aria-[current=page]:bg-foreground size-2.5 rounded-full group-aria-[current=page]:size-3.5" />
              </Link>
            </li>
          ))}
        </ol>

        <NextLink
          href={current < total ? href(current + 1) : `/courses/${courseId}`}
          rel={current < total ? "next" : undefined}
        >
          {current < total ? t("next") : t("backToCourse")}
        </NextLink>
      </div>
    </nav>
  );
}

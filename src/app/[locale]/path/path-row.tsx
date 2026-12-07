import { LockIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import type { PathCourse } from "@/server/course-access";

const chip =
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium";
const quiet = "border-border-strong text-subtle-foreground";

/**
 * One course on the path (plan section 7.7; the designer's answers on #160): the title is the
 * link, stretched over the row, and the chips and one line describe it. Plain data only.
 */
export async function PathRow({
  course,
  locale,
  track,
}: {
  course: PathCourse;
  locale: string;
  track: string;
}) {
  const t = await getTranslations();
  const id = `${track}-${course.id}`;
  const chips = course.lock
    ? [
        <span key="lock" className={cn(chip, "bg-muted text-subtle-foreground border-transparent")}>
          <LockIcon aria-hidden="true" className="size-3.5" />
          {t("course.locked")}
        </span>,
        course.lock.kind === "previous-course" ? (
          <span key="test" className={cn(chip, quiet, "border-dashed")}>
            {t("course.testOut")}
          </span>
        ) : null,
      ]
    : [
        <span
          key="state"
          className={cn(
            chip,
            course.finished
              ? "bg-success-soft border-success text-success"
              : course.current
                ? "border-foreground text-foreground border-2 font-bold"
                : quiet,
          )}
        >
          {course.finished
            ? `✓ ${t(course.finished === "done" ? "course.finished.done" : "course.finished.byQuiz")}`
            : t(
                course.current
                  ? "path.chipActive"
                  : course.started
                    ? "course.mark.started"
                    : "path.chipPlanned",
              )}
        </span>,
      ];
  const line =
    course.total === 0
      ? t("path.lessonsPreparing")
      : course.done
        ? t("course.lessonsDone", { done: course.done, total: course.total })
        : t("path.lessonsTotal", { total: course.total });

  return (
    <li
      className={cn(
        "hover:border-border-strong relative grid min-h-14 grid-cols-1 items-center gap-x-4 gap-y-1 rounded-lg border px-3.5 py-2.5 min-[720px]:grid-cols-[minmax(0,1fr)_auto]",
        "before:border-border-strong before:bg-background before:absolute before:top-1/2 before:-left-[31px] before:-mt-1.5 before:size-3 before:rounded-full before:border-2",
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="font-semibold break-words">
          <Link
            href={`/courses/${course.id}`}
            aria-describedby={`${id}-chips ${id}-line`}
            className="focus-visible:after:outline-foreground outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-offset-2"
          >
            {course.week} ·{" "}
            <span lang={course.titleLocale === locale ? undefined : course.titleLocale}>
              {course.title}
            </span>
          </Link>
        </h3>
        <p id={`${id}-line`} className="text-muted-foreground text-sm">
          {line}
        </p>
      </div>
      <p id={`${id}-chips`} className="flex flex-wrap gap-2">
        {chips}
      </p>
    </li>
  );
}

import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import type { PathCourse, PathState } from "@/server/course-access";

/**
 * "Where you are" (plan section 7.7, item T2c; the designer's states on #160): what the
 * learner is on, from `pathState`'s target and its case only, and the page's one filled
 * control, named by where it leads. None when the target is the path (every course done).
 * A server component: its rich messages are formatted here, never in the browser.
 */
export async function WhereYouAre({
  target,
  because,
  courses,
  locale,
}: Pick<PathState, "target" | "because"> & { courses: PathCourse[]; locale: string }) {
  const t = await getTranslations();
  const name = (of: string) =>
    function Name(chunks: ReactNode) {
      return <span lang={of === locale ? undefined : of}>{chunks}</span>;
    };
  const byId = (id: string) => courses.find((course) => course.id === id);
  const course = target.kind === "path" ? undefined : byId(target.courseId);
  const done = because.kind === "next-course" ? byId(because.doneCourseId) : undefined;
  const lines =
    because.kind === "all-done"
      ? [t("path.allDone")]
      : because.kind === "no-activity" || !course
        ? [t("path.notStarted")]
        : done
          ? [
              t.rich("path.courseDoneNext", {
                week: done.week,
                next: course.week,
                title: course.title,
                name: name(course.titleLocale),
              }),
            ]
          : [
              t.rich("path.now", {
                week: course.week,
                title: course.title,
                name: name(course.titleLocale),
              }),
              because.kind === "lessons-completed"
                ? t("course.allLessonsDone")
                : course.done
                  ? t("course.lessonsDone", { done: course.done, total: course.total })
                  : t("path.lessonsTotal", { total: course.total }),
            ];
  const fresh =
    because.kind === "no-activity" || (because.kind === "next-course" && !because.started);
  const action =
    target.kind === "lesson"
      ? {
          href: `/courses/${target.courseId}/lessons/${target.n}`,
          label: t.rich(fresh ? "path.start" : "course.continue", {
            n: target.n,
            title: target.title,
            name: name(target.titleLocale),
          }),
        }
      : course
        ? { href: `/courses/${course.id}`, label: t("path.goToCourse", { week: course.week }) }
        : null;

  return (
    <section
      aria-labelledby="now-heading"
      className="border-border-strong flex flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="now-heading" className="text-lg font-bold">
        {t("path.whereYouAre")}
      </h2>
      {lines.map((line, i) => (
        <p key={i} className="max-w-[66ch]">
          {line}
        </p>
      ))}
      {action ? (
        <Link
          href={action.href}
          className={cn(
            buttonVariants({ size: "lg" }),
            "h-auto min-h-11 w-full px-4 py-2.5 font-semibold whitespace-normal min-[720px]:w-auto min-[720px]:self-start",
          )}
        >
          {/* One element, so the label wraps as one line of text (as on the course page). */}
          <span className="text-center">{action.label}</span>
        </Link>
      ) : null}
    </section>
  );
}

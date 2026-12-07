import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LockIcon } from "lucide-react";
import { FallbackNotice } from "@/components/content/fallback-notice";
import { fallbackKind, fieldLang } from "@/content/fallback";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { buttonVariants } from "@/components/ui/button";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { auth } from "@/server/auth";
import { courseAccess } from "@/server/course-access";
import { courseStatus } from "@/server/progress";

type Props = { params: Promise<{ locale: string; courseId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, courseId } = await params;
  // The response that sends a signed-out visitor to sign-in carries this metadata too,
  // so nothing about a course is read before the session is known.
  const session = await auth();
  if (!session?.user || !isLocale(locale)) return {};
  const course = (await courseAccess(session.user.id)).getCourse(locale, courseId);
  return course ? { title: course.title } : {};
}

export default async function CoursePage({ params }: Props) {
  const { locale, courseId } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);

  // The only track so far is internal, and the free-tier gate arrives in Phase 3:
  // until then course pages are for signed-in users.
  const session = await auth();
  if (!session?.user) return redirect({ href: "/sign-in", locale });

  // What this user may open: a course they are not enrolled for looks like one that
  // does not exist.
  const access = await courseAccess(session.user.id);
  const course = access.getCourse(locale, courseId);
  if (!course) notFound();
  // A locked course (plan section 7.5) shows its outline, the lock and "Test out available",
  // and no progress of its own: its rows are not read.
  const lock = await access.lockOf(courseId);
  const state = lock ? null : await access.courseState(courseId);
  const status = courseStatus(lock, state);
  // The outline needs only the titles and their language, never a lesson's body.
  const lessonsFrom = access.lessonsLocale(locale, courseId);
  const t = await getTranslations("course");
  // Each field says which language it is really in; the notice goes next to what is in English.
  const langOf = (field: keyof typeof course.fieldLocales) => fieldLang(course, field, locale);
  const fallback = fallbackKind(course, locale);
  const lessonLang = lessonsFrom && lessonsFrom !== locale ? lessonsFrom : undefined;
  const counts = { done: state?.done ?? 0, total: state?.total ?? 0 };
  const marks = new Map(state?.marks.map(({ n, mark }) => [n, mark]));
  const next = course.lessons.find((lesson) => lesson.n === state?.next);
  const previous =
    lock?.kind === "previous-course" ? access.getCourse(locale, lock.courseId) : null;
  const step = "flex min-h-11 items-center gap-3 rounded-lg px-2 py-1";
  const circle = "border-muted-foreground/40 size-5 shrink-0 rounded-full border-2";
  const card = "border-border-strong flex flex-col gap-3 rounded-lg border p-4";
  const chip = "bg-muted inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm";
  const row =
    "grid min-h-14 grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-lg border px-3.5 py-2 sm:grid-cols-[2rem_minmax(0,1fr)_auto]";
  const markClass =
    "border-border-strong text-subtle-foreground grid size-7 place-items-center rounded-full border text-sm";
  const statusClass = "col-start-2 text-sm sm:col-start-auto";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-8 px-4 py-6">
      <header className="flex items-center justify-between gap-4">
        <Link href="/" className="inline-flex min-h-11 items-center font-semibold">
          {t("home")}
        </Link>
        <LocaleSwitcher href={`/courses/${courseId}`} />
      </header>

      <main className="flex flex-col gap-8">
        <section className="flex flex-col gap-3">
          <p className="text-muted-foreground text-sm">
            {t("courseNumber", { week: course.week })} · {t("hours", { hours: course.hours })}
          </p>
          <h1
            className="text-2xl font-bold tracking-tight sm:text-[1.75rem]"
            lang={langOf("title")}
          >
            {course.title}
          </h1>
          <p className="text-subtle-foreground" lang={langOf("goal")}>
            {course.goal}
          </p>
        </section>
        {fallback === "none" ? null : <FallbackNotice kind={fallback} />}

        {lock ? (
          <section aria-label={t("status")} className={card} data-testid="course-locked">
            <p className="flex flex-wrap gap-2">
              <span className={chip}>
                <LockIcon aria-hidden="true" className="size-4" />
                {t("locked")}
              </span>
              {status.testOut ? <span className={chip}>{t("testOut")}</span> : null}
            </p>
            {previous ? (
              <p>
                {t.rich(lessonsFrom ? "lockedBecause" : "lockedNoLessons", {
                  title: previous.title,
                  // The way on before the quiz page exists (architect's ruling on #154, 2.3).
                  course: (chunks) => (
                    <Link
                      href={`/courses/${previous.id}`}
                      lang={fieldLang(previous, "title", locale)}
                      className="py-3 font-medium underline underline-offset-4"
                    >
                      {chunks}
                    </Link>
                  ),
                })}
              </p>
            ) : null}
            {status.testOut && lessonsFrom ? (
              <p className="text-subtle-foreground text-sm">{t("testOutNote")}</p>
            ) : null}
          </section>
        ) : state && (state.total > 0 || state.finished) ? (
          <section aria-label={t("yourProgress")} className={card} data-testid="course-progress">
            <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 font-semibold">
              {state.total > 0 ? <span>{t("lessonsDone", counts)}</span> : null}
              {state.finished ? (
                <span className="text-success" data-testid="course-finished">
                  {t(state.finished === "done" ? "finished.done" : "finished.byQuiz")}
                </span>
              ) : null}
            </p>
            {state.total > 0 ? (
              <div
                role="progressbar"
                aria-label={t("progress")}
                aria-valuemin={0}
                aria-valuemax={state.total}
                aria-valuenow={state.done}
                aria-valuetext={t("lessonsDone", counts)}
                className="bg-border h-2 w-full overflow-hidden rounded-full"
              >
                <div
                  className="bg-success h-full"
                  style={{ width: `${(state.done / state.total) * 100}%` }}
                />
              </div>
            ) : null}
            {next ? (
              <Link
                href={`/courses/${courseId}/lessons/${next.n}`}
                className={cn(
                  buttonVariants({ size: "lg" }),
                  "min-h-11 px-4 font-semibold whitespace-normal sm:self-start",
                )}
              >
                {/* One element, so the label wraps as one line of text at 360px (designer M1). */}
                <span>
                  {t.rich("continue", {
                    n: next.n,
                    title: next.title,
                    name: (chunks) => <span lang={lessonLang}>{chunks}</span>,
                  })}
                </span>
              </Link>
            ) : state.finished || state.total === 0 ? null : (
              <p className="text-subtle-foreground text-sm">{t("allLessonsDone")}</p>
            )}
          </section>
        ) : null}

        <section aria-labelledby="lessons-heading" className="flex flex-col gap-2">
          <h2 id="lessons-heading" className="text-lg font-semibold">
            {t("lessons")}
          </h2>
          {lessonsFrom ? (
            <>
              {/* One notice is enough when the whole course is already marked as English. */}
              {lessonsFrom === locale || fallback === "course" ? null : (
                <FallbackNotice kind="lessons" />
              )}
              <ol className="flex flex-col gap-1.5">
                {course.lessons.map((lesson) => {
                  const mark = marks.get(lesson.n);
                  const current = lesson.n === next?.n;
                  const done = mark === "done" || mark === "recheck";
                  const label = lock ? "locked" : current ? "current" : (mark ?? "new");
                  const inside = (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          markClass,
                          done && "bg-success border-success text-background font-bold",
                          current && "border-foreground text-foreground border-2 font-bold",
                        )}
                      >
                        {done ? "✓" : lesson.n}
                      </span>
                      <span className="min-w-0 font-medium break-words" lang={lessonLang}>
                        <span className="sr-only">{lesson.n}. </span>
                        {lesson.title}
                      </span>
                      <span
                        className={cn(
                          statusClass,
                          done
                            ? "text-success"
                            : current
                              ? "text-foreground font-semibold"
                              : "text-muted-foreground",
                        )}
                      >
                        {t.rich(`mark.${label}`, {
                          note: (chunks) => (
                            <span className="text-subtle-foreground">{chunks}</span>
                          ),
                        })}
                      </span>
                    </>
                  );
                  return (
                    <li key={lesson.n}>
                      {lock ? (
                        <div className={row}>{inside}</div>
                      ) : (
                        <Link
                          href={`/courses/${courseId}/lessons/${lesson.n}`}
                          aria-current={current ? "step" : undefined}
                          className={cn(
                            row,
                            "hover:border-border-strong",
                            current && "border-foreground border-2",
                          )}
                        >
                          {inside}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <p className="text-muted-foreground" data-testid="lessons-pending">
              {t("lessonsPending")}
            </p>
          )}
        </section>

        <section aria-labelledby="project-heading" className="flex flex-col gap-2">
          <h2 id="project-heading" className="text-lg font-semibold">
            {t("project")}
          </h2>
          <ul className="flex flex-col gap-3">
            {course.deliverables.map((deliverable, index) => (
              <li key={index} className="flex gap-3 px-2" lang={langOf("deliverables")}>
                <span className={`${circle} mt-0.5`} aria-hidden="true" />
                <div className="flex min-w-0 flex-col gap-1 break-words">
                  <p className="font-medium">
                    <span className="text-muted-foreground mr-2 text-sm font-normal" lang={locale}>
                      {t(`kind.${deliverable.kind}`)}
                    </span>
                    {deliverable.title}
                  </p>
                  {deliverable.note ? (
                    <p className="text-muted-foreground text-sm">{deliverable.note}</p>
                  ) : null}
                  {deliverable.resources.length > 0 ? (
                    <ul className="flex flex-col">
                      {deliverable.resources.map(([label, url], position) => (
                        <li key={`${position}-${url}`}>
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
                          >
                            {label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            ))}
            {course.project?.deliverables.map((item, position) => (
              <li key={`${position}-${item}`} className={step} lang={langOf("project")}>
                <span className={circle} aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="quiz-heading" className="flex flex-col gap-2">
          <h2 id="quiz-heading" className="text-lg font-semibold">
            {t("quiz")}
          </h2>
          <p className={row} data-testid="quiz-step">
            <span
              aria-hidden="true"
              className={cn(
                markClass,
                status.quiz === "passed" && "bg-success border-success text-background font-bold",
              )}
            >
              {status.quiz === "passed" ? "✓" : "Q"}
            </span>
            <span className="font-medium">{t("quizStep")}</span>
            {status.quiz ? (
              <span
                className={cn(
                  statusClass,
                  status.quiz === "passed" ? "text-success" : "text-muted-foreground",
                )}
              >
                {t(status.quiz === "passed" ? "quizPassed" : "quizNotPassed")}
              </span>
            ) : null}
          </p>
        </section>
      </main>
    </div>
  );
}

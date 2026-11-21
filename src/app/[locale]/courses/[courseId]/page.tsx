import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FallbackNotice } from "@/components/content/fallback-notice";
import { fallbackKind, fieldLang } from "@/content/fallback";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { auth } from "@/server/auth";
import { courseAccess } from "@/server/course-access";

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
  const screens = access.getScreens(locale, courseId);
  const t = await getTranslations("course");
  // Each field says which language it is really in; the notice goes next to what is in English.
  const langOf = (field: keyof typeof course.fieldLocales) => fieldLang(course, field, locale);
  const fallback = fallbackKind(course, locale);
  const step = "flex min-h-11 items-center gap-3 rounded-lg px-2 py-1";
  const circle = "border-muted-foreground/40 size-5 shrink-0 rounded-full border-2";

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
          <h1 className="text-2xl font-semibold tracking-tight" lang={langOf("title")}>
            {course.title}
          </h1>
          <p className="text-muted-foreground" lang={langOf("goal")}>
            {course.goal}
          </p>
        </section>
        {fallback === "none" ? null : <FallbackNotice kind={fallback} />}

        <div
          role="progressbar"
          aria-label={t("progress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          className="bg-muted h-2 w-full rounded-full"
        />

        <section aria-labelledby="lessons-heading" className="flex flex-col gap-2">
          <h2 id="lessons-heading" className="text-lg font-semibold">
            {t("lessons")}
          </h2>
          {screens ? (
            <>
              {/* One notice is enough when the whole course is already marked as English. */}
              {screens.sourceLocale === locale || fallback === "course" ? null : (
                <FallbackNotice kind="lessons" />
              )}
              <ol
                className="flex flex-col"
                lang={screens.sourceLocale === locale ? undefined : screens.sourceLocale}
              >
                {course.lessons.map((lesson) => (
                  <li key={lesson.n}>
                    <Link
                      href={`/courses/${courseId}/lessons/${lesson.n}`}
                      className={`${step} hover:bg-muted`}
                    >
                      <span className={circle} aria-hidden="true" />
                      <span className="min-w-0 break-words">
                        <span className="text-muted-foreground tabular-nums">{lesson.n}.</span>{" "}
                        {lesson.title}
                      </span>
                    </Link>
                  </li>
                ))}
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
          <p className={step}>
            <span className={circle} aria-hidden="true" />
            <span>{t("quizStep")}</span>
          </p>
        </section>
      </main>
    </div>
  );
}

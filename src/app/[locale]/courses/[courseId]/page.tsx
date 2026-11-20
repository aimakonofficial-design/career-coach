import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FallbackNotice } from "@/components/content/fallback-notice";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { auth } from "@/server/auth";
import { content } from "@/server/content";

type Props = { params: Promise<{ locale: string; courseId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, courseId } = await params;
  const course = isLocale(locale) ? content().getCourse(locale, courseId) : null;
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

  const course = content().getCourse(locale, courseId);
  if (!course) notFound();
  const screens = content().getScreens(locale, courseId);
  const t = await getTranslations("course");
  // Each field says which language it is really in; the notice goes next to what is in English.
  const langOf = (field: keyof typeof course.fieldLocales) =>
    course.fieldLocales[field] === locale ? undefined : course.fieldLocales[field];
  // A course without a project has nothing to translate there, so that field does not count.
  const shown = (["title", "goal", "deliverables", "project"] as const).filter(
    (field) => field !== "project" || course.project !== null,
  );
  const fallbacks = shown.filter((field) => course.fieldLocales[field] !== locale).length;
  const total = shown.length;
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
        {fallbacks === 0 ? null : <FallbackNotice kind={fallbacks === total ? "course" : "part"} />}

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
              {screens.sourceLocale === locale ? null : <FallbackNotice kind="lesson" />}
              <ol
                className="flex flex-col"
                lang={screens.sourceLocale === locale ? undefined : screens.sourceLocale}
              >
                {course.lessons.map((lesson) => (
                  <li key={lesson.n} className={step}>
                    <span className={circle} aria-hidden="true" />
                    <span>
                      <span className="text-muted-foreground mr-2 tabular-nums">{lesson.n}.</span>
                      {lesson.title}
                    </span>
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
          <ul className="flex flex-col gap-3" lang={langOf("deliverables")}>
            {course.deliverables.map((deliverable, index) => (
              <li key={index} className="flex gap-3 px-2">
                <span className={`${circle} mt-0.5`} aria-hidden="true" />
                <div className="flex min-w-0 flex-col gap-1">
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
                      {deliverable.resources.map(([label, url]) => (
                        <li key={url}>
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
            {course.project?.deliverables.map((item) => (
              <li key={item} className={step} lang={langOf("project")}>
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

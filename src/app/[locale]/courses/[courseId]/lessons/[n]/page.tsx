import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CodeBlock } from "@/components/content/code-block";
import { ContentHtml, ContentList } from "@/components/content/content-html";
import { FallbackNotice } from "@/components/content/fallback-notice";
import { LessonNav } from "@/components/content/lesson-nav";
import { LessonLink, LessonPass } from "@/components/lesson/lesson-pass";
import { LessonWorkspace } from "@/components/lesson/lesson-workspace";
import { fieldLang } from "@/content/fallback";
import { isLocale } from "@/i18n/locales";
import { redirect } from "@/i18n/navigation";
import { auth } from "@/server/auth";
import { courseAccess } from "@/server/course-access";
import { userTag } from "@/server/user-tag";

type Props = { params: Promise<{ locale: string; courseId: string; n: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, courseId, n } = await params;
  // The response that sends a signed-out visitor to sign-in carries this metadata too,
  // so nothing about a lesson is read before the session is known.
  const session = await auth();
  if (!session?.user || !isLocale(locale)) return {};
  const access = await courseAccess(session.user.id);
  const course = access.getCourse(locale, courseId);
  // A locked course's lesson redirects, and its title is not in that response either: the
  // lock is asked before the lesson is read (issue #103).
  if (!course || (await access.lockOf(courseId))) return {};
  const found = access.getScreen(locale, courseId, n);
  return found ? { title: `${found.screen.title} · ${course.title}` } : {};
}

export default async function LessonPage({ params }: Props) {
  const { locale, courseId, n } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);

  const session = await auth();
  if (!session?.user) return redirect({ href: "/sign-in", locale });

  // What this user may open: a lesson of a course they are not enrolled for looks like
  // one that does not exist.
  const access = await courseAccess(session.user.id);
  const course = access.getCourse(locale, courseId);
  if (!course) notFound();
  // A locked course (plan item T1, section 7.5): any lesson address, real or not, leads to
  // the course page, which says what opens it. The quiz is never locked.
  if (await access.lockOf(courseId)) return redirect({ href: `/courses/${courseId}`, locale });
  const found = access.getScreen(locale, courseId, n);
  if (!found) notFound();
  // The compiled screen also holds the exercise's hidden tests. Only single fields are
  // handed to components below, never `screen` or `screen.exercise` as a whole, so that
  // nothing else can end up in what the server sends.
  const { screen, sourceLocale } = found;
  // The learner's own row: whether the lesson is done, and the code they saved last.
  const state = screen.exercise ? await access.lessonState(courseId, screen.n) : null;
  const t = await getTranslations("lesson");
  const lang = sourceLocale === locale ? undefined : sourceLocale;
  // Section titles of the lesson panes (tokens.md 2.2): 16px, bold, in --foreground.
  const heading = "text-foreground text-base font-bold";

  const explanation = (
    <div className="flex min-w-0 flex-col gap-5" lang={lang}>
      <ContentHtml html={screen.conceptHtml} />
      {screen.example ? (
        <section className="flex flex-col gap-3" aria-labelledby="example-heading">
          <h2 id="example-heading" className={heading} lang={locale}>
            {t("example")}
          </h2>
          <CodeBlock code={screen.example.code} label={t("exampleCode")} />
          <ContentList items={screen.example.explainHtml} />
          {screen.example.output !== null ? (
            <div className="flex flex-col gap-1">
              <p className="text-muted-foreground text-sm" lang={locale}>
                {t("expectedOutput")}
              </p>
              <CodeBlock code={screen.example.output} label={t("expectedOutput")} />
            </div>
          ) : null}
        </section>
      ) : null}
      {screen.exercise ? (
        <section className="flex flex-col gap-3" aria-labelledby="task-heading">
          <h2 id="task-heading" className={heading} lang={locale}>
            {t("yourTask")}
          </h2>
          <ContentList items={screen.exercise.instructionsHtml} numbered testId="instructions" />
        </section>
      ) : null}
    </div>
  );

  const page = (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 pt-4">
        <LessonLink
          href={`/courses/${courseId}`}
          className="text-muted-foreground inline-flex min-h-11 items-center self-start text-sm underline-offset-4 hover:underline"
        >
          <span lang={fieldLang(course, "title", locale)}>{course.title}</span>
        </LessonLink>
        <h1 className="text-2xl font-semibold tracking-tight" lang={lang}>
          {screen.title}
        </h1>
        {lang ? <FallbackNotice kind="lesson" /> : null}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {screen.exercise ? (
          <div className="grid gap-8 lg:grid-cols-[46fr_54fr]" data-testid="lesson-panes">
            {explanation}
            <LessonWorkspace
              courseId={courseId}
              n={screen.n}
              locale={locale}
              code={state?.code ?? screen.exercise.starter}
              version={state?.version ?? 0}
              completed={Boolean(state?.completed)}
              done={state?.done ?? 0}
              total={found.total}
              lang={state?.code ? undefined : lang}
              // The device's keys are named by this, not by the account's id (plan 4.4).
              user={userTag(session.user.id)}
              // The starter only with a note: otherwise it is in `code` already, or not needed.
              changed={
                state?.note
                  ? { note: state.note, starter: { code: screen.exercise.starter, lang } }
                  : undefined
              }
            />
          </div>
        ) : (
          <div className="mx-auto max-w-2xl" data-testid="lesson-single">
            {explanation}
          </div>
        )}
      </main>

      <LessonNav courseId={courseId} current={screen.n} lessons={course.lessons} />
    </div>
  );
  // Run is the one filled button until a pass, then Next (decision 0011 Q2).
  return <LessonPass initial={!screen.exercise || Boolean(state?.completed)}>{page}</LessonPass>;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CodeBlock } from "@/components/content/code-block";
import { ContentHtml } from "@/components/content/content-html";
import { FallbackNotice } from "@/components/content/fallback-notice";
import { LessonNav } from "@/components/content/lesson-nav";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { auth } from "@/server/auth";
import { content } from "@/server/content";

type Props = { params: Promise<{ locale: string; courseId: string; n: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, courseId, n } = await params;
  if (!isLocale(locale)) return {};
  const found = content().getScreen(locale, courseId, n);
  const course = content().getCourse(locale, courseId);
  return found && course ? { title: `${found.screen.title} · ${course.title}` } : {};
}

export default async function LessonPage({ params }: Props) {
  const { locale, courseId, n } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);

  const session = await auth();
  if (!session?.user) return redirect({ href: "/sign-in", locale });

  const course = content().getCourse(locale, courseId);
  const found = content().getScreen(locale, courseId, n);
  if (!course || !found) notFound();
  const { screen, sourceLocale } = found;
  const t = await getTranslations("lesson");
  const lang = sourceLocale === locale ? undefined : sourceLocale;
  const heading = "text-muted-foreground text-sm font-semibold tracking-wide uppercase";

  const explanation = (
    <div className="flex min-w-0 flex-col gap-5" lang={lang}>
      <ContentHtml html={screen.conceptHtml} />
      {screen.example ? (
        <section className="flex flex-col gap-3" aria-labelledby="example-heading">
          <h2 id="example-heading" className={heading} lang={locale}>
            {t("example")}
          </h2>
          <CodeBlock code={screen.example.code} />
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {screen.example.explainHtml.map((html, index) => (
              <ContentHtml key={index} as="li" html={html} />
            ))}
          </ul>
          {screen.example.output !== null ? (
            <div className="flex flex-col gap-1">
              <p className="text-muted-foreground text-sm" lang={locale}>
                {t("expectedOutput")}
              </p>
              <CodeBlock code={screen.example.output} />
            </div>
          ) : null}
        </section>
      ) : null}
      {screen.exercise ? (
        <section className="flex flex-col gap-3" aria-labelledby="task-heading">
          <h2 id="task-heading" className={heading} lang={locale}>
            {t("yourTask")}
          </h2>
          <ol className="flex list-decimal flex-col gap-1 pl-5" data-testid="instructions">
            {screen.exercise.instructionsHtml.map((html, index) => (
              <ContentHtml key={index} as="li" html={html} />
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 pt-4">
        <Link
          href={`/courses/${courseId}`}
          className="text-muted-foreground inline-flex min-h-11 items-center self-start text-sm underline-offset-4 hover:underline"
        >
          {course.title}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight" lang={lang}>
          {screen.title}
        </h1>
        {lang ? <FallbackNotice kind="lesson" /> : null}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {screen.exercise ? (
          <div className="grid gap-8 lg:grid-cols-[46fr_54fr]" data-testid="lesson-panes">
            {explanation}
            <section className="flex min-w-0 flex-col gap-3" aria-labelledby="starter-heading">
              <h2 id="starter-heading" className={heading}>
                {t("starterCode")}
              </h2>
              <CodeBlock code={screen.exercise.starter} />
            </section>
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
}

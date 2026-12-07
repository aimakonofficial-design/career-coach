import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { TopBar } from "@/components/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { accountPlan } from "@/server/account";
import { auth, signOut } from "@/server/auth";
import { courseAccess } from "@/server/course-access";
import { PathRow } from "./path-row";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: (await getTranslations({ locale, namespace: "path" }))("heading") };
}

/**
 * The path page (plan section 7.7, item T2b). Everything it shows of the learner comes from
 * one `pathState` read and the plan from `accountPlan`; tests/path-page-reads.test.ts pins
 * that it reads nothing else.
 */
export default async function PathPage({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const user = (await auth())?.user;
  if (!user?.id || !user.email) return redirect({ href: "/sign-in", locale });
  const [state, plan] = await Promise.all([
    (await courseAccess(user.id)).pathState(locale),
    accountPlan(user.id),
  ]);
  const t = await getTranslations();
  const rows = state.tracks.flatMap((track) => track.parts.flatMap((part) => part.courses));
  const current = rows.find((row) => row.current);
  const { target, because } = state;
  const lang = (of: string) => (of === locale ? undefined : of);
  const name = (of: string) =>
    function Name(chunks: React.ReactNode) {
      return <span lang={lang(of)}>{chunks}</span>;
    };

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: `/${locale}/sign-in` });
  }

  // "Where you are": what the learner is on, and the one filled control, named by its target.
  const named = (c: { week: number; title: string; titleLocale: string }) => ({
    week: c.week,
    title: c.title,
    name: name(c.titleLocale),
  });
  const done = rows.find((row) => "doneCourseId" in because && row.id === because.doneCourseId);
  const lines = !current
    ? [t(because.kind === "all-done" ? "path.allDone" : "path.notStarted")]
    : because.kind === "no-activity"
      ? [t("path.notStarted")]
      : done
        ? [
            t.rich("path.courseDoneNext", {
              ...named(current),
              next: current.week,
              week: done.week,
            }),
          ]
        : [
            t.rich("path.now", named(current)),
            because.kind === "lessons-completed"
              ? t("course.allLessonsDone")
              : current.total > 0 &&
                t("course.lessonsDone", { done: current.done ?? 0, total: current.total }),
          ];
  const fresh = because.kind === "no-activity" || ("started" in because && !because.started);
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
      : current && {
          href: `/courses/${current.id}`,
          label: t("path.goToCourse", { week: current.week }),
        };
  const box = "flex flex-col gap-3 rounded-lg border p-4";
  const summary =
    "border-border-strong inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border px-4 text-[0.9375rem] font-medium outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden";

  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar on="path" course={current?.id ?? null} />
      <main className="mx-auto flex w-full max-w-[1000px] flex-col gap-8 px-4 pt-6 pb-16">
        <section className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">
            {state.tracks.length > 0
              ? t("path.title", { track: state.tracks.map((track) => track.title).join(", ") })
              : t("path.heading")}
          </h1>
          <p className="text-subtle-foreground">
            {state.tracks.length > 0
              ? t("path.lead", {
                  courses: rows.length,
                  phases: state.tracks.reduce((sum, track) => sum + track.parts.length, 0),
                })
              : t("path.noEnrolment")}
          </p>
        </section>

        {state.tracks.length > 0 ? (
          <section aria-labelledby="now-heading" className={cn(box, "border-border-strong")}>
            <h2 id="now-heading" className="text-lg font-bold">
              {t("path.whereYouAre")}
            </h2>
            {lines.filter(Boolean).map((line, i) => (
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
                <span>{action.label}</span>
              </Link>
            ) : null}
          </section>
        ) : null}

        {state.tracks.flatMap((track) =>
          track.parts.map((part) => (
            <section
              key={`${track.id}-${part.id}`}
              aria-labelledby={`part-${track.id}-${part.id}`}
              className="flex flex-col gap-3"
            >
              <div className="border-border flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-2">
                <h2 id={`part-${track.id}-${part.id}`} className="text-lg font-bold">
                  {part.title}
                </h2>
                <p className="text-muted-foreground text-sm">
                  {t("path.phaseCourses", { count: part.courseCount })}
                </p>
              </div>
              {part.courses.length > 0 ? (
                <details open={part.open} className="group">
                  <summary className={summary}>
                    <span className="group-open:hidden">
                      {t("path.show", { count: part.courseCount })}
                    </span>
                    <span className="hidden group-open:inline">{t("path.hide")}</span>
                    <span
                      aria-hidden="true"
                      className="group-open:rotate-180 motion-safe:transition-transform"
                    >
                      ▾
                    </span>
                  </summary>
                  <ol className="border-border mt-3 ml-[7px] flex flex-col gap-2 border-l-2 pl-[22px]">
                    {part.courses.map((course) => (
                      <PathRow key={course.id} course={course} locale={locale} track={track.id} />
                    ))}
                  </ol>
                </details>
              ) : null}
            </section>
          )),
        )}

        <section aria-labelledby="account-heading" className={cn(box, "border-border")}>
          <h2 id="account-heading" className="text-lg font-bold">
            {t("path.account")}
          </h2>
          <p className="text-subtle-foreground [overflow-wrap:anywhere]" data-testid="signed-in-as">
            {t("home.signedInAs", { email: user.email })}
          </p>
          <p className="text-subtle-foreground" data-testid="plan">
            {t("home.plan", { plan: t(`plans.${plan}`) })}
          </p>
          <LocaleSwitcher href="/path" />
          <form action={signOutAction}>
            <button
              type="submit"
              className={cn(
                buttonVariants({ variant: "outline" }),
                "h-auto min-h-11 px-4 text-[0.9375rem]",
              )}
            >
              {t("home.signOut")}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}

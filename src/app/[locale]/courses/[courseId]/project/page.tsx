import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FallbackNotice } from "@/components/content/fallback-notice";
import { FreshOnReturn } from "@/components/fresh-on-return";
import * as Ticks from "@/components/project-checklist";
import { TopBar } from "@/components/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { fallbackKind, fieldLang } from "@/content/fallback";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { accountPlan } from "@/server/account";
import { auth } from "@/server/auth";
import { courseAccess } from "@/server/course-access";
import { userTag } from "@/server/user-tag";

type Props = { params: Promise<{ locale: string; courseId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, courseId } = await params;
  // Nothing about a course is read before the session is known (as on the course page).
  const session = await auth();
  if (!session?.user || !isLocale(locale)) return {};
  const access = await courseAccess(session.user.id);
  const course = access.getCourse(locale, courseId);
  // A locked course's project page redirects, and its title is not in that answer either.
  if (!course || (await access.lockOf(courseId))) return {};
  const t = await getTranslations({ locale, namespace: "course" });
  return { title: `${t("project")} · ${course.title}` };
}

/**
 * The project page as it shows (plan section 7.4, item J1b-1a): the course's checklist with
 * the learner's own state, a stored link as text, and the way on. Ticks and review: J1b-1b.
 * Reachable by address only until J1c. No "Next: Quiz" until the quiz page is linked
 * (QZ2b-3); "Back to course" is on the page in every state, and one control at most is filled
 * (decision 0030).
 */
export default async function ProjectPage({ params }: Props) {
  const { locale, courseId } = await params;
  if (!isLocale(locale)) notFound();
  setRequestLocale(locale);
  const session = await auth();
  if (!session?.user) return redirect({ href: "/sign-in", locale });

  // A course the user may not open looks like one that does not exist (P6's sentence); a
  // locked one leads to its course page, asked before anything of the learner is read.
  const access = await courseAccess(session.user.id);
  const course = access.getCourse(locale, courseId);
  if (!course) notFound();
  if (await access.lockOf(courseId)) return redirect({ href: `/courses/${courseId}`, locale });
  const state = await access.projectState(courseId);
  if (!state) notFound();
  const next = state.next ? access.getCourse(locale, state.next) : null;
  const plan = await accountPlan(session.user.id);
  const t = await getTranslations();
  const saved = new Map(state.items.map((item) => [item.key, item]));
  const total = course.deliverables.length;
  // Plain data for the ticks: each item's saved state, and the tag of the page's user (#166).
  const ticks = course.deliverables.map(({ id }) => ({ key: id, done: !!saved.get(id)?.done }));
  const review = plan === "learner" ? "reviewLearner" : plan === "coached" ? "reviewCoached" : null;
  const lang = fieldLang(course, "deliverables", locale);
  const fallback = fallbackKind(course, locale);
  const filled = cn(
    buttonVariants({ size: "lg" }),
    "h-auto min-h-11 w-full px-4 py-2.5 font-semibold whitespace-normal sm:w-auto",
  );
  const plain = "inline-flex min-h-11 items-center font-medium underline underline-offset-4";
  // Once the course is done (P5): the next course not done, or the path when there is none.
  const onward = !state.courseDone
    ? null
    : next
      ? { href: `/courses/${next.id}`, label: t("path.goToCourse", { week: next.week }) }
      : { href: "/path", label: t("path.goToPath") };

  return (
    <Ticks.ProjectChecklist courseId={courseId} user={userTag(session.user.id)} items={ticks}>
      <TopBar on="project" course={courseId} />
      <FreshOnReturn render={crypto.randomUUID()} />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-6">
        <section className="flex flex-col gap-3">
          <p className="text-muted-foreground text-sm">
            {t("course.courseNumber", { week: course.week })} ·{" "}
            <span lang={fieldLang(course, "title", locale)}>{course.title}</span>
          </p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-[1.75rem]">
            {t("course.project")}
          </h1>
          <p className="max-w-[66ch]">{t("project.lead")}</p>
        </section>
        {fallback === "none" ? null : <FallbackNotice kind={fallback} />}
        {course.project ? (
          <section aria-labelledby="outcomes-heading" className="flex flex-col gap-2">
            <h2 id="outcomes-heading" className="text-lg font-semibold">
              {t("project.outcomes")}
            </h2>
            <ul
              className="border-border-strong flex list-disc flex-col gap-1 rounded-lg border py-3.5 pr-4 pl-9"
              lang={fieldLang(course, "project", locale)}
            >
              {course.project.deliverables.map((item, position) => (
                <li key={`${position}-${item}`}>{item}</li>
              ))}
            </ul>
          </section>
        ) : null}
        <section aria-labelledby="checklist-heading" className="flex flex-col gap-3">
          <Ticks.StopLine />
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <h2 id="checklist-heading" className="text-lg font-semibold">
              {t("project.checklist")}
            </h2>
            <Ticks.ProjectCount total={total} />
          </div>
          <ol className="flex flex-col gap-2.5">
            {course.deliverables.map(({ id, kind, title, note, resources }) => {
              // The stored address exactly as projectState answers it (security on #210).
              const href = saved.get(id)?.href ?? null;
              return (
                <li
                  key={id}
                  data-testid={`item-${id}`}
                  className="grid grid-cols-1 gap-x-3 gap-y-1 rounded-lg border px-3 pt-1.5 pb-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-3.5"
                >
                  <Ticks.ItemTick id={id}>
                    <span className="text-subtle-foreground mr-1.5 text-sm font-normal">
                      {t(`course.kind.${kind}`)}
                    </span>
                    <span lang={lang}>{title}</span>
                  </Ticks.ItemTick>
                  <div className="flex min-w-0 flex-col gap-1 sm:col-span-2 sm:pl-8">
                    {note ? (
                      <p className="max-w-[66ch]" lang={lang}>
                        {note}
                      </p>
                    ) : null}
                    {resources.length > 0 ? (
                      <ul className="flex flex-wrap gap-x-5" lang={lang}>
                        {resources.map(([label, url], position) => (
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
                    {href ? (
                      // A plain anchor, not the prefetching Link; the address as stored, which
                      // React escapes and nothing decodes; the server never fetches it.
                      <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
                        <span>{t("project.yourLink")}</span>
                        <a
                          href={href}
                          rel="noopener noreferrer"
                          className="flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] underline underline-offset-4"
                        >
                          {href}
                        </a>
                      </p>
                    ) : null}
                  </div>
                  <Ticks.ItemLine id={id} />
                </li>
              );
            })}
          </ol>
        </section>
        <section aria-labelledby="review-heading" className="flex flex-col gap-1">
          <h2 id="review-heading" className="text-lg font-semibold">
            {t("project.review")}
          </h2>
          {/* The Free plan's one sentence has no second line (decision 0031, 4 B). */}
          <p className="max-w-[66ch]">{t(`project.${review ?? "reviewFree"}`)}</p>
          {review ? (
            <p className="text-subtle-foreground text-sm">{t("project.notAvailableYet")}</p>
          ) : null}
        </section>
        <div className="border-border flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t pt-4">
          <p className="text-subtle-foreground min-w-0 flex-[1_1_260px] text-sm">
            {state.courseDone ? (
              t("project.courseDone", { week: course.week })
            ) : (
              <Ticks.QuizLine total={total} />
            )}
          </p>
          {onward ? (
            <Link href={onward.href} className={filled}>
              {onward.label}
            </Link>
          ) : null}
          <Link href={`/courses/${courseId}`} className={onward ? plain : filled}>
            {t("lesson.backToCourse")}
          </Link>
        </div>
      </main>
    </Ticks.ProjectChecklist>
  );
}

import { getTranslations, setRequestLocale } from "next-intl/server";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Button } from "@/components/ui/button";
import { isLocale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { auth, signOut } from "@/server/auth";
import { content } from "@/server/content";
import { db } from "@/server/db";
import { subscriptionsRepo } from "@/server/repositories/subscriptions";

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.email) return redirect({ href: "/sign-in", locale });

  const t = await getTranslations();
  const subscription = await subscriptionsRepo(db, user.id).ensureFree();

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: `/${locale}/sign-in` });
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-8 px-4 py-6">
      <header className="flex items-center justify-between gap-4">
        <span className="font-semibold">{t("app.name")}</span>
        <LocaleSwitcher href="/" />
      </header>
      <main className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("home.welcome", { name: user.name ?? user.email })}
        </h1>
        <p className="text-muted-foreground" data-testid="signed-in-as">
          {t("home.signedInAs", { email: user.email })}
        </p>
        <p className="text-muted-foreground" data-testid="plan">
          {t("home.plan", { plan: t(`plans.${subscription.plan}`) })}
        </p>
        <p>{t("home.placeholder")}</p>
        <ul className="flex flex-col">
          {content()
            .listCourses(isLocale(locale) ? locale : "en")
            .filter((course) => course.has.screens)
            .map((course) => (
              <li key={course.id}>
                <Link
                  href={`/courses/${course.id}`}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {course.title}
                </Link>
              </li>
            ))}
        </ul>
        <form action={signOutAction}>
          <Button type="submit" variant="outline" size="lg" className="min-h-11">
            {t("home.signOut")}
          </Button>
        </form>
      </main>
    </div>
  );
}

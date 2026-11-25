import { getTranslations, setRequestLocale } from "next-intl/server";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { redirect } from "@/i18n/navigation";
import { auth, isGoogleEnabled, signIn } from "@/server/auth";
import { isSignInLimited } from "@/server/sign-in-limit";
import { LimitAlert } from "./limit-alert";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** The sign-in limit's refusal, from the address the action redirected to, if valid. */
function limitOf(query: Record<string, string | string[] | undefined>) {
  const { scope, until } = query;
  if (query.error !== "limited" || (scope !== "ip" && scope !== "global")) return null;
  if (typeof until !== "string" || Number.isNaN(Date.parse(until))) return null;
  return { scope, until } as const;
}

export default async function SignInPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const query = await searchParams;
  const error = query.error;
  const limit = limitOf(query);
  setRequestLocale(locale);

  const session = await auth();
  if (session?.user) return redirect({ href: "/", locale });

  const t = await getTranslations("signIn");
  const tApp = await getTranslations("app");

  async function emailAction(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "")
      .trim()
      .toLowerCase();
    // Redirect ourselves: Auth.js would send the browser through an /api URL,
    // which the client router cannot follow from a server action.
    let to: unknown;
    try {
      to = await signIn("resend", { email, redirectTo: `/${locale}`, redirect: false });
    } catch (thrown) {
      if (!isSignInLimited(thrown)) throw thrown;
      const query = { error: "limited", scope: thrown.scope, until: thrown.retryAt.toISOString() };
      return redirect({ href: { pathname: "/sign-in", query }, locale });
    }
    // A failure Auth.js does not throw (the email or the sign-in limit could not be
    // handled) comes back as its error page's address: no email was sent, so say so.
    if (new URL(String(to), "http://site.invalid").searchParams.has("error")) {
      return redirect({ href: { pathname: "/sign-in", query: { error: "send" } }, locale });
    }
    redirect({ href: "/check-email", locale });
  }

  async function googleAction() {
    "use server";
    await signIn("google", { redirectTo: `/${locale}` });
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-sm flex-col gap-6 px-4 py-6">
      <header className="flex items-center justify-between gap-4">
        <span className="font-semibold">{tApp("name")}</span>
        <LocaleSwitcher href="/sign-in" />
      </header>
      <main>
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="text-xl font-semibold">{t("title")}</h1>
            </CardTitle>
            <CardDescription>{t("subtitle")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {limit ? (
              <LimitAlert scope={limit.scope} until={limit.until} />
            ) : error ? (
              <p role="alert" className="text-destructive text-sm">
                {t("error")}
              </p>
            ) : null}
            <form action={emailAction} className="flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">{t("emailLabel")}</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder={t("emailPlaceholder")}
                  className="h-11 text-base"
                />
              </div>
              <Button type="submit" size="lg" className="min-h-11">
                {t("submit")}
              </Button>
            </form>
            {isGoogleEnabled() ? (
              <>
                <p className="text-muted-foreground text-center text-sm">{t("or")}</p>
                <form action={googleAction}>
                  <Button type="submit" variant="outline" size="lg" className="min-h-11 w-full">
                    {t("google")}
                  </Button>
                </form>
              </>
            ) : null}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

/** Plain links, so switching language works without JavaScript. */
export async function LocaleSwitcher({ href }: { href: string }) {
  const t = await getTranslations("locale");
  const current = await getLocale();
  return (
    <nav aria-label={t("label")} className="flex gap-1 text-sm">
      {routing.locales.map((locale) => (
        <Link
          key={locale}
          href={href}
          locale={locale}
          lang={locale}
          aria-current={locale === current ? "true" : undefined}
          className="text-muted-foreground hover:text-foreground aria-[current=true]:text-foreground inline-flex min-h-11 items-center rounded-md px-2 underline-offset-4 hover:underline aria-[current=true]:font-medium"
        >
          {t(locale)}
        </Link>
      ))}
    </nav>
  );
}

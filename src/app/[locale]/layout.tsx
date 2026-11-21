import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import "../globals.css";

// The variables are set on <html>, where the theme in globals.css reads them.
//
// `display: "optional"`: a font that has not arrived by the time the text is first drawn
// is not swapped in later on that page; the text stays in the stand-in below and nothing
// moves. The file is still downloaded and cached, so the next page uses it. (With "swap"
// the text jumped when the fonts arrived, by an amount that depended on which fonts the
// learner's device has: issue #35.)
//
// The stand-ins end in a generic family. next/font's own stand-in for Geist is "Arial,
// resized", which does not exist on Linux or Android: without the list, text there was
// drawn in the browser's serif. For code it would be a proportional font, so it is off.
const sans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext", "cyrillic"],
  display: "optional",
  fallback: ["system-ui", "Arial", "Helvetica", "sans-serif"],
});
const mono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "latin-ext", "cyrillic"],
  display: "optional",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "Liberation Mono", "monospace"],
});

type Props = { children: React.ReactNode; params: Promise<{ locale: string }> };

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "app" });
  return { title: t("name"), description: t("description") };
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  return (
    <html lang={locale} className={`${sans.variable} ${mono.variable}`}>
      <body className="antialiased">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}

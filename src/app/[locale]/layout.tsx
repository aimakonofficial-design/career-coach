import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import "../globals.css";

// The variables are set on <html>, where the theme in globals.css reads them.
//
// `display: "optional"`: a font that has not arrived shortly after the text is first drawn
// is not used for as long as that document lives, which includes every page reached
// through in-app links such as Next and Previous. Nothing is swapped in, so nothing moves.
// The file is still downloaded and cached, and the next full page load (a reload, a typed
// address, the sign-in link, a new tab) is drawn in it. On a slow first visit a learner
// therefore reads in the stand-ins below; measured at 400 kbit/s and 1.6 Mbit/s, every
// first load with an empty cache did. (With "swap" the text jumped when the fonts
// arrived, by an amount that depended on which fonts the device has: issue #35.)
//
// The stand-ins end in a generic family. next/font's own stand-in for Geist is "Arial,
// resized", which helps only where Arial is installed; on a device without it, text
// would be drawn in the browser's default font. (Which devices those are was not checked.)
// For code that stand-in would be a proportional font, so it is turned off.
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

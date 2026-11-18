import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import en from "../../messages/en.json";
import ru from "../../messages/ru.json";
import uz from "../../messages/uz.json";
import { defaultLocale, isLocale, type AppLocale } from "@/i18n/locales";

const emailCopy: Record<AppLocale, typeof en.email.magicLink> = {
  en: en.email.magicLink,
  ru: ru.email.magicLink,
  uz: uz.email.magicLink,
};

export type MagicLinkDeps = {
  /** Allow console/file delivery instead of real email (local stages only). */
  allowLocalDelivery: boolean;
  apiKey?: string;
  from?: string;
  magicLinkDir?: string;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
};

/** The locale is the first path segment of the callbackUrl the link returns to. */
export function localeFromMagicLink(url: string): AppLocale {
  try {
    const callback = new URL(url).searchParams.get("callbackUrl");
    if (!callback) return defaultLocale;
    const segment = new URL(callback, url).pathname.split("/")[1] ?? "";
    return isLocale(segment) ? segment : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

export function renderMagicLinkEmail(url: string, locale: AppLocale) {
  const copy = emailCopy[locale];
  const href = escapeHtml(url);
  return {
    subject: copy.subject,
    text: `${copy.intro}\n\n${url}\n\n${copy.ignore}`,
    html: `<p>${copy.intro}</p><p><a href="${href}">${copy.button}</a></p><p>${copy.ignore}</p>`,
  };
}

/**
 * Delivers a sign-in link. On a local stage (APP_ENV development or test)
 * with no Resend key the link is printed to the server console; anywhere else
 * a missing key is an error. MAGIC_LINK_DIR (local stages only) also writes the link to a file
 * so end-to-end tests can follow it.
 */
export async function sendMagicLink(
  { identifier, url }: { identifier: string; url: string },
  deps: MagicLinkDeps,
): Promise<void> {
  const isProduction = !deps.allowLocalDelivery;
  const log = deps.log ?? console.log;

  if (deps.magicLinkDir && !isProduction) {
    await mkdir(deps.magicLinkDir, { recursive: true });
    const file = path.join(deps.magicLinkDir, `${encodeURIComponent(identifier)}.txt`);
    await writeFile(file, url, "utf8");
  }

  if (!deps.apiKey) {
    if (isProduction) throw new Error("AUTH_RESEND_KEY is not set; cannot send sign-in email");
    log(`\n[auth] Sign-in link for ${identifier}:\n${url}\n`);
    return;
  }

  if (!deps.from) throw new Error("EMAIL_FROM is not set; cannot send sign-in email");

  const message = renderMagicLinkEmail(url, localeFromMagicLink(url));
  const response = await (deps.fetchImpl ?? fetch)("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${deps.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: deps.from, to: identifier, ...message }),
  });
  if (!response.ok) {
    throw new Error(`Resend rejected the sign-in email (HTTP ${response.status})`);
  }
}

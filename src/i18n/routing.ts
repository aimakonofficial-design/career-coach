import { defineRouting } from "next-intl/routing";
import { defaultLocale, locales } from "./locales";

// Locale is always in the URL (SPEC section 7): /en/..., /ru/..., /uz/...
export const routing = defineRouting({ locales, defaultLocale, localePrefix: "always" });

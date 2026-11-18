import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  poweredByHeader: false,
};

export default withSentryConfig(withNextIntl(nextConfig), {
  // Source maps upload only when SENTRY_AUTH_TOKEN is present (CI deploys).
  silent: true,
  telemetry: false,
});

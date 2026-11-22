import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import createNextIntlPlugin from "next-intl/plugin";
import coreFilesList from "./scripts/pyodide/core-files.json";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Exactly the files copy-assets.ts publishes: their bytes never change, so a browser may
// keep them. Not the whole folder: "not found" under it must not be kept for a year.
const coreFiles = Object.keys(coreFilesList.files)
  .map((name) => name.replaceAll(".", "\\."))
  .join("|");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Next's own redirect that drops a final slash is replaced by the same redirect for
  // every address except those under /pyodide/ and /runner/: nothing there may redirect
  // (a content security policy stops checking the path after a redirect).
  skipTrailingSlashRedirect: true,
  async redirects() {
    return [{ source: "/:path((?!pyodide/|runner/).+)/", destination: "/:path", permanent: true }];
  },
  async headers() {
    return [
      {
        // Every response (plan phase 2, section 4.6).
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // Not the worker's script: a header set here replaces the one a route handler
        // sets, and that response must carry the worker's own policy and no other.
        source: "/((?!runner/).*)",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }],
      },
      {
        source: `/pyodide/${coreFilesList.version}/:file(${coreFiles})`,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // Next serves .mjs as application/javascript, which is obsolete (RFC 9239).
        source: `/pyodide/${coreFilesList.version}/:file(.+\\.mjs)`,
        headers: [{ key: "Content-Type", value: "text/javascript; charset=utf-8" }],
      },
    ];
  },
};

export default withSentryConfig(withNextIntl(nextConfig), {
  // Source maps upload only when SENTRY_AUTH_TOKEN is present (CI deploys).
  silent: true,
  telemetry: false,
});

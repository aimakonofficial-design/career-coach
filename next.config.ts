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

const version = coreFilesList.version.replaceAll(".", "\\.");

// The same for the wheels (plan item W1): the listed names, in exactly the listed folder.
const wheels = Object.keys(coreFilesList.packages.files)
  .map((name) => name.replaceAll(".", "\\."))
  .join("|");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The fixture server's content (.content-fixture, plan item FX1) and any other folder
  // CONTENT_DIR may name is never part of what is deployed: not in any route's file trace,
  // nor the server's. e2e/fixture-server.spec.ts reads the traces of the build to prove it.
  outputFileTracingExcludes: { "*": [".content-*/**"] },
  // Next's own redirect that drops a final slash is switched off and replaced by the rule
  // below, which leaves /pyodide/ and /runner/ out: a content security policy stops
  // checking the path after a redirect, so no redirect there may lead out of its folder.
  // Two things this does not do. The rule is ours, so it does not reach Next's own
  // addresses (/_next/.../ is answered, not redirected). And one redirect is left under
  // those folders: Next's server answers 308 to a doubled slash before any rule runs and
  // has no setting for it; it only removes slashes, which e2e/runner.spec.ts pins.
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
          // Also where the frame-ancestors rule below does not reach: Next matches a
          // rule's source without regard to case, so /RUNNER/... is left out of it too.
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      {
        // Not the runner's two scripts, the worker and the probe: a header set here
        // replaces the one a route handler sets, and those responses must carry the
        // worker's own policy and no other. Only their exact addresses are left out (with
        // the final slash Next also answers them on), so a "not found" under /runner/ is a
        // page like any other.
        source: `/((?!runner/${version}/(?:worker|probe)\\.mjs/?$).*)`,
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }],
      },
      {
        source: `/pyodide/${coreFilesList.version}/:file(${coreFiles})`,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: `/pyodide/${coreFilesList.version}/${coreFilesList.packages.dir}/:file(${wheels})`,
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

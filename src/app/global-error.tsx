"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/sentry-client";

// Last-resort boundary: it replaces the root layout, so no i18n provider here.
export default function GlobalError({ error }: { error: Error }) {
  useEffect(() => {
    reportError(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main style={{ padding: 24, fontFamily: "system-ui, sans-serif" }}>
          <h1>Something went wrong</h1>
          <p>The error has been reported. Reload the page to try again.</p>
        </main>
      </body>
    </html>
  );
}

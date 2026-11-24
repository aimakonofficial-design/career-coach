import { localStageNow, notFound } from "@/server/runner-script";

// Read on every request: the same build answers 404 here on staging and production.
export const dynamic = "force-dynamic";

/**
 * A real module on this site, outside /runner/ and /pyodide/ (plan phase 2, section 4.6):
 * the probe's same-origin import, which loads when no policy stops it, so that its refusal
 * does not rest on a test answering for it. Development and test only. A fixed body.
 */
export function GET() {
  if (!localStageNow()) return notFound();
  return new Response('export default "probe";\n', {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/javascript",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

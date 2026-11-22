import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

export default createMiddleware(routing);

export const config = {
  // Everything except API routes, Next internals and files with an extension. Nothing
  // under /runner/ or /pyodide/ either: no redirect may exist there, because a content
  // security policy stops checking the path once a request has been redirected.
  matcher: ["/((?!api|_next|_vercel|monitoring|runner|pyodide|.*\\..*).*)"],
};

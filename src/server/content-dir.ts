import { statSync } from "node:fs";
import path from "node:path";

/**
 * Why the folder CONTENT_DIR names cannot be served, or undefined when it can, or when
 * CONTENT_DIR is unset (the project's `.content` is read then, as always). Checked when the
 * server starts (src/instrumentation.ts), so a server started before its content was
 * compiled stops with one line instead of answering "not found" for every course. Naming
 * the folder is safe: env.ts accepts only `.content-<name>`, and only on development and test.
 */
export function contentDirProblem(
  contentDir: string | undefined,
  root: string,
): string | undefined {
  if (!contentDir) return undefined;
  try {
    if (statSync(path.join(root, contentDir, "manifest.json")).isFile()) return undefined;
  } catch {
    // Missing: reported below.
  }
  return `Invalid environment: CONTENT_DIR: the folder ${contentDir} has no manifest.json; compile it first (pnpm content:build-fixture compiles .content-fixture)`;
}

/**
 * Lighthouse on a signed-in lesson page, in English and Russian (plan for Phase 2, item
 * LH0). Makes a learner and a session in the test database, runs Lighthouse CI with
 * lighthouserc.lesson.json (the browser gets the session from lighthouse-lesson-cookie.cjs),
 * and fails when a score is under 90, when an audited page is not the lesson (its final
 * address or its title), or when the token shows up in the output or the reports. The
 * session and the learner are removed however the run ends. The token is never printed.
 * The judging is in ./lighthouse-session.ts; this file is the command and nothing else.
 *
 *   tsx scripts/ci/lighthouse-lesson.ts   # after a production build; port 3000 free
 */
import "dotenv/config";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { withTestDatabase } from "../../e2e/database";
import {
  auditProblems,
  CONFIG,
  expectedPages,
  filesHolding,
  guardOutput,
  LHCI,
  readReports,
  REPORTS,
  SESSION_DATABASE,
  TOKEN_VARIABLE,
  withSession,
} from "./lighthouse-session";

const expected = expectedPages(process.cwd(), JSON.parse(readFileSync(CONFIG, "utf8")));

async function lighthouse(token: string): Promise<string[]> {
  const chrome = `--collect.chromePath=${chromium.executablePath()}`;
  const child = spawn("pnpm", ["dlx", LHCI, "autorun", `--config=${CONFIG}`, chrome], {
    env: { ...process.env, [TOKEN_VARIABLE]: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = guardOutput(token, (text) => process.stdout.write(text));
  const err = guardOutput(token, (text) => process.stderr.write(text));
  child.stdout.setEncoding("utf8").on("data", out.push);
  child.stderr.setEncoding("utf8").on("data", err.push);
  // A stop by hand or by CI reaches Lighthouse CI; the session is still removed after it.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => child.kill(signal));
  }
  const code = await new Promise<number | null>((done) => child.on("close", done));
  out.end();
  err.end();
  const found: string[] = [];
  if (code !== 0)
    found.push(
      `Lighthouse CI ended with ${code} (why is shown above: a score under 90, or a page it could not load)`,
    );
  if (out.leaked || err.leaked) found.push("the session token was in Lighthouse CI's output");
  for (const file of filesHolding(REPORTS, token)) found.push(`the session token is in ${file}`);
  return [...found, ...auditProblems(readReports(REPORTS), expected)];
}

void withSession((action) => withTestDatabase(action, SESSION_DATABASE), lighthouse)
  .then((problems) => {
    if (problems.length === 0) {
      const urls = expected.map(({ url }) => url).join(" and ");
      console.log(`Lighthouse ran signed in on ${urls}; the session is removed.`);
      return;
    }
    console.error(`Lighthouse on the lesson page failed:\n${problems.join("\n")}`);
    process.exitCode = 1;
  })
  .catch((error: Error) => {
    // Our messages, the database's or the file system's: none of them holds the token.
    console.error(`Lighthouse on the lesson page could not run: ${error.message}`);
    process.exitCode = 1;
  });

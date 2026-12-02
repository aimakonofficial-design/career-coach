/**
 * Lighthouse on a signed-in lesson page, in English and Russian (plan for Phase 2, item LH0).
 * The step and its checks are in ./lighthouse-session.ts (see docs/runbook.md); this gives
 * them the real process, database and network.  tsx scripts/ci/lighthouse-lesson.ts
 */
import "dotenv/config";
import { type ChildProcess, spawn } from "node:child_process";
import { connect } from "node:net";
import { withTestDatabase } from "../../e2e/database";
import { SESSION_DATABASE } from "./lighthouse-session";
import { CONFIG, lessonLighthouse, LHCI } from "./lighthouse-step";

// Anything that answers on the port, or does not say in two seconds, counts as taken.
const portTaken = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ port, host: "localhost" });
    const end = (taken: boolean) => {
      socket.destroy();
      done(taken);
    };
    socket.once("connect", () => end(true)).once("error", () => end(false));
    socket.setTimeout(2_000, () => end(true));
  });

void lessonLighthouse({
  root: process.cwd(),
  open: (action) => withTestDatabase(action, SESSION_DATABASE),
  // Its own process group, so that a stop reaches pnpm, Lighthouse CI, the server and Chrome.
  spawn: (env) =>
    spawn("pnpm", ["dlx", LHCI, "autorun", `--config=${CONFIG}`], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    }),
  stop: ({ pid }: Partial<ChildProcess>, signal) => {
    try {
      if (pid) process.kill(-pid, signal);
    } catch {} // the group has already ended
  },
  portTaken,
  signals: process,
  env: process.env,
  now: Date.now,
  write: { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) },
})
  .then((problems) => {
    if (problems.length === 0) {
      console.log("Lighthouse ran signed in on the lesson pages; the session is removed.");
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

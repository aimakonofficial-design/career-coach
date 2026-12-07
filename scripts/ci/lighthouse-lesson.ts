/**
 * Lighthouse on a signed-in lesson page and the path, in English and Russian (plan for Phase 2,
 * items LH0 and T2c).
 * The step and its checks are in ./lighthouse-step.ts, the session in ./lighthouse-session.ts
 * (see docs/runbook.md); this gives them the real process, database and network, and sets the
 * exit code.  tsx scripts/ci/lighthouse-lesson.ts
 */
import "dotenv/config";
import { type ChildProcess, spawn } from "node:child_process";
import { connect } from "node:net";
import { withTestDatabase } from "../../e2e/database";
import { SESSION_DATABASE } from "./lighthouse-session";
import { CONFIG, finish, lessonLighthouse, LHCI } from "./lighthouse-step";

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

const write = {
  out: (text: string) => void process.stdout.write(text),
  err: (text: string) => void process.stderr.write(text),
};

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
  write,
})
  .then((problems) => {
    process.exitCode = finish(problems, write);
  })
  .catch((error: Error) => {
    // Our messages, the database's or the file system's: none of them holds the token.
    console.error(`Lighthouse on the lesson and path pages could not run: ${error.message}`);
    process.exitCode = 1;
  });

/**
 * pnpm access admin <email>            give a user the admin role
 * pnpm access enroll <email> <track>   enrol a user in a track (e.g. frontier)
 *
 * Run by the owner against the database in DATABASE_URL. The user must have signed in
 * once, so that the account exists. No email address is stored in the repository.
 */
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { adminRepo } from "../../src/server/repositories/admin";

export type Access = ReturnType<typeof adminRepo>;

/** Returns the line to print. Throws with a message for the operator when it cannot be done. */
export async function runAccess(
  args: readonly string[],
  repo: Access,
  trackExists: (id: string) => boolean,
): Promise<string> {
  const [action, email, track, ...rest] = args;
  const usage = "usage: pnpm access admin <email> | pnpm access enroll <email> <track>";
  if (!email || !email.includes("@") || rest.length > 0) throw new Error(usage);
  if (action === "admin" && track === undefined) {
    await repo.makeAdmin(email);
    return "That user is now an admin.";
  }
  if (action === "enroll" && track !== undefined) {
    if (!trackExists(track)) throw new Error(`there is no track "${track}" in content/tracks`);
    await repo.enroll(email, track);
    return `That user is enrolled in "${track}".`;
  }
  throw new Error(usage);
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const trackExists = (id: string) =>
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && existsSync(path.resolve("content/tracks", `${id}.json`));
  // The database client is loaded here, not at the top, so tests can use the function alone.
  void import("../../src/server/db")
    .then(async ({ db }) => {
      try {
        console.log(await runAccess(process.argv.slice(2), adminRepo(db), trackExists));
      } finally {
        await db.$disconnect();
      }
    })
    .catch((error: Error) => {
      console.error(`pnpm access: ${error.message}`);
      process.exitCode = 1;
    });
}

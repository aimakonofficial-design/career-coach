/**
 * pnpm course-access admin <email>            give a user the admin role
 * pnpm course-access enroll <email> <track>   enrol a user in a track (e.g. frontier)
 *
 * Run by the owner. It acts on the database in DATABASE_URL (from the shell, or else from
 * `.env`) and says which one before it changes anything. The user must have signed in
 * once, so that the account exists. No email address is stored in the repository.
 */
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { adminRepo } from "../../src/server/repositories/admin";

export type Access = ReturnType<typeof adminRepo>;

export const usage =
  "usage: pnpm course-access admin <email> | pnpm course-access enroll <email> <track>";

/**
 * Checks the arguments first, and only then opens the database (`open`). Returns the line
 * to print; throws with a message for the operator when it cannot be done.
 */
export async function runAccess(
  args: readonly string[],
  open: () => Promise<Access>,
  trackExists: (id: string) => boolean,
): Promise<string> {
  const [action, given, track, ...rest] = args;
  const email = given?.trim() ?? "";
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || rest.length > 0) throw new Error(usage);
  if (action === "admin" && track === undefined) {
    await (await open()).makeAdmin(email);
    return "That user is now an admin.";
  }
  if (action === "enroll" && track !== undefined) {
    if (!trackExists(track)) throw new Error(`there is no track "${track}" in content/tracks`);
    await (await open()).enroll(email, track);
    return `That user is enrolled in "${track}".`;
  }
  throw new Error(usage);
}

/** "host/database" of a connection string, without the user name or password. */
export function databaseTarget(url: string | undefined): string {
  try {
    const parsed = new URL(url ?? "");
    const name = parsed.pathname.replace(/^\//, "");
    // Only a plain host and name are shown. Anything unusual (a socket path, a `host=`
    // parameter that would send the connection elsewhere, an "@" left over from a
    // password that was not encoded) is refused instead of being printed.
    const plain = /^[A-Za-z0-9._:\[\]-]+$/.test(parsed.host) && /^[A-Za-z0-9._-]+$/.test(name);
    if (!plain || parsed.searchParams.has("host")) throw new Error("unusual");
    return `${parsed.host}/${name}`;
  } catch {
    throw new Error(
      "DATABASE_URL is not set to a plain database address, postgresql://user:password@host/name (in the shell or in .env)",
    );
  }
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const trackExists = (id: string) =>
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && existsSync(path.resolve("content/tracks", `${id}.json`));
  let close = async () => {};
  const open = async (): Promise<Access> => {
    // `.env` is read only now, and never replaces a value the shell already has.
    await import("dotenv/config");
    console.log(`Database: ${databaseTarget(process.env.DATABASE_URL)}`);
    const [{ db }, { adminRepo: repo }] = await Promise.all([
      import("../../src/server/db"),
      import("../../src/server/repositories/admin"),
    ]);
    close = () => db.$disconnect();
    return repo(db);
  };
  void runAccess(process.argv.slice(2), open, trackExists)
    .then((line) => console.log(line))
    .catch((error: Error & { code?: string }) => {
      // Our own messages are one line; anything else is the database refusing or unreachable.
      const ours = !error.code && !error.message.includes("\n");
      const text = ours ? error.message : "the database could not be reached or refused the change";
      console.error(`course-access: ${text}`);
      process.exitCode = 1;
    })
    .finally(() => close());
}

/**
 * pnpm course-access admin <email> --by <name>            give a user the admin role
 * pnpm course-access enroll <email> <track> --by <name>   enrol a user in a track (e.g. frontier)
 *
 * Run by the owner. It acts on the database in DATABASE_URL (from the shell, or else from
 * `.env`) and says which one before it changes anything. The user must have signed in
 * once, so that the account exists. No email address is stored in the repository.
 *
 * Every grant writes a row to `access_grants` in the same transaction: who (`--by`, which
 * is required: owner decision 0013, item 4), what, when and by which command, with the
 * address left out (owner decision 0011, item 2).
 */
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { adminRepo } from "../../src/server/repositories/admin";

export type Access = ReturnType<typeof adminRepo>;

export const usage =
  "usage: pnpm course-access admin <email> --by <name> | pnpm course-access enroll <email> <track> --by <name>";

/**
 * Takes `--by <name>` out of the arguments, wherever it was typed. The name is 1 to 100
 * characters on one line, at least one of them a letter or a digit, none of them invisible
 * (a control or format character: the record must read as it was typed); not an address,
 * not an option. `by` is undefined when the option was not typed at all.
 */
function splitBy(args: readonly string[]): { rest: string[]; by: string | undefined } {
  const at = args.indexOf("--by");
  if (at < 0) return { rest: [...args], by: undefined };
  const by = args[at + 1];
  const rest = [...args.slice(0, at), ...args.slice(at + 2)];
  if (rest.includes("--by")) throw new Error(usage);
  if (by === undefined || by.trim() === "") throw new Error("--by needs a name: --by <name>");
  if (by.includes("@")) throw new Error("--by takes a name, not an email address");
  if (by.length > 100) throw new Error("--by takes a name of at most 100 characters");
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(by)) {
    throw new Error("--by takes a name on one line, without control characters");
  }
  if (/\p{Cf}/u.test(by)) {
    throw new Error("--by takes a name without invisible or text-direction characters");
  }
  if (!/[\p{L}\p{N}]/u.test(by)) {
    throw new Error("--by takes a name with at least one letter or digit");
  }
  if (by !== by.trim() || by.startsWith("-")) throw new Error(usage);
  return { rest, by };
}

/**
 * Checks the arguments first, and only then opens the database (`open`). Returns the
 * lines to print; throws with a message for the operator when it cannot be done.
 */
export async function runAccess(
  args: readonly string[],
  open: () => Promise<Access>,
  trackExists: (id: string) => boolean,
): Promise<string> {
  const { rest, by } = splitBy(args);
  const [action, given, track, ...extra] = rest;
  const email = given?.trim() ?? "";
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || extra.length > 0) throw new Error(usage);
  const admin = action === "admin" && track === undefined;
  if (!admin && !(action === "enroll" && track !== undefined)) throw new Error(usage);
  if (by === undefined) throw new Error("--by <name> is required: say who is making this grant");
  if (track !== undefined && !trackExists(track)) {
    throw new Error(`there is no track "${track}" in content/tracks`);
  }
  // The command as typed, with the address left out: the record holds the user's id.
  const typed = args.map((arg) => (arg === given ? "<email>" : arg)).join(" ");
  const record = { by, command: `pnpm course-access ${typed}` };
  const access = await open();
  const { changed } =
    track === undefined
      ? await access.makeAdmin(email, record)
      : await access.enroll(email, track, record);
  return [
    track === undefined ? "That user is now an admin." : `That user is enrolled in "${track}".`,
    `Recorded in access_grants: granted by "${by}"` +
      (changed ? "." : "; nothing changed, the user already had it."),
  ].join("\n");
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

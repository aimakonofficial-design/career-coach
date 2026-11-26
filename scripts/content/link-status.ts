/**
 * tsx scripts/content/link-status.ts <restored file> <file in the build>
 * The pull-request job's copy of the weekly link status (plan item LK1): the cache entry
 * is restored outside the workspace, and this copies the one file into the built
 * `.content/` after a size cap and a schema check. It always exits 0: the file is a
 * report, never a gate, so nothing here can fail the job.
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import {
  maxLinkStatusBytes,
  parseLinkStatus,
  type LinkStatus,
} from "../../src/content/link-status";

/** The text of a regular file of at most the cap, never through a symlink; else null. */
function readCapped(file: string): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxLinkStatusBytes) return null;
    const buffer = Buffer.alloc(maxLinkStatusBytes + 1);
    const length = readSync(fd, buffer, 0, buffer.length, 0);
    return length > maxLinkStatusBytes ? null : buffer.subarray(0, length).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The validator's reader: null for a missing, oversized, damaged or old file. */
export function readLinkStatus(file: string, now: Date): LinkStatus | null {
  const text = readCapped(file);
  return text === null ? null : parseLinkStatus(text, now);
}

/** Copies the restored file when it passes; says what happened in one line. Never throws. */
export function copyLinkStatus(from: string, to: string, now: Date): string {
  if (!existsSync(from)) return "no restored link status (no cache entry): nothing copied";
  const text = readCapped(from);
  const status = text === null ? null : parseLinkStatus(text, now);
  if (text === null || status === null)
    return "the restored link status is not a recent, well-formed report: not copied";
  try {
    writeFileSync(to, text, { flag: "w" });
  } catch {
    return "the link status could not be written into the build: not copied";
  }
  return `copied the link status of the check of ${status.checkedAt}`;
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const [from = "", to = ""] = process.argv.slice(2);
  console.log(`link status: ${copyLinkStatus(from, to, new Date())}`);
}

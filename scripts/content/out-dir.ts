/**
 * Where a build may write, and how it replaces a previous build.
 *
 * The output directory is replaced as a whole, so pointing it at the wrong
 * place would delete that place. A directory is accepted only when it does not
 * exist, is empty, or carries the marker file a previous build left in it; and
 * never when it is the content root, the current directory, a filesystem root,
 * or a directory that contains or lies inside the content root. Paths are
 * compared after symbolic links are resolved (and letter case, for the part of
 * the path that exists). When the output directory is a symbolic link, the
 * directory it points to is the one replaced.
 *
 * Builds of one output directory run one at a time: `<out>.lock` is a
 * directory holding one empty file named after the build that owns it. Every
 * step that takes or clears the lock is a single operation that succeeds for
 * one process only (mkdir, unlink of that one file, rmdir of an empty
 * directory), and a build checks that its file is the only one before it
 * starts. Should two builds overlap all the same, the one whose work directory
 * was touched stops without replacing anything.
 *
 * The new tree is written to a work directory beside the target and put in
 * place with two renames: the previous build moves aside, the new one moves
 * in. If the second rename fails the previous build is moved back. Between the
 * two renames the target does not exist for an instant, so a reader must
 * tolerate that. A build killed at that instant leaves the target missing; the
 * next build first puts the previous build back, then clears the work
 * directories that killed builds left. A directory is renamed to `*.gone`
 * before it is deleted, so a half-deleted build is never put back.
 *
 * Besides lock directories of the shape above and an empty output directory,
 * this module deletes only directories named `<out>.tmp-*` that carry the
 * marker or are empty.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const MARKER = ".content-build";
const MARKER_TEXT = "written by pnpm content:build; safe to delete\n";

/** Resolves links and letter case in the part of the path that exists. */
function real(target: string): string {
  let existing = path.resolve(target);
  const rest: string[] = [];
  while (!existsSync(existing) && path.dirname(existing) !== existing) {
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  return path.join(realpathSync.native(existing), ...rest).normalize("NFC");
}

const within = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  const outside = relative === ".." || relative.startsWith(`..${path.sep}`);
  return relative === "" || (!outside && !path.isAbsolute(relative));
};

const hasMarker = (dir: string) => {
  const marker = path.join(dir, MARKER);
  return (
    existsSync(marker) && lstatSync(marker).isFile() && readFileSync(marker, "utf8") === MARKER_TEXT
  );
};

/**
 * Removes a directory a build made. It is first renamed to `*.gone`, which is never
 * restored, and its marker goes last: if this is interrupted, what is left still
 * carries the marker and the next build finishes the job. Never throws.
 */
function discard(dir: string): void {
  try {
    const tag = Math.random().toString(36).slice(2, 8);
    const gone = dir.endsWith(".gone") ? dir : `${dir}.${tag}.gone`;
    if (gone !== dir) renameSync(dir, gone);
    for (const name of readdirSync(gone)) {
      if (name !== MARKER) rmSync(path.join(gone, name), { recursive: true, force: true });
    }
    rmSync(gone, { recursive: true, force: true });
  } catch {
    // Left for the next build; the output itself is already in place or untouched.
  }
}

/**
 * Returns why `out` may not be used as the output directory, or null when it may.
 *
 * Another build may be putting its result in place at this very moment: for an instant
 * `out` is renamed away, so a step here can find nothing where the step before found a
 * directory, or files but no marker. Such a moment must not refuse the build. So a
 * refusal counts only when four examinations, 25 ms apart, all refuse; one that finds
 * the folder usable settles it at once.
 */
export function refuseOutDir(
  out: string,
  root: string,
  cwd: string,
  examine: typeof refusal = refusal,
): string | null {
  let answer: string | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) sleep(25);
    try {
      answer = examine(out, root, cwd);
    } catch (error) {
      answer = `it cannot be examined (${code(error) ?? (error as Error).message})`;
    }
    if (answer === null) return null;
  }
  return answer;
}

function refusal(out: string, root: string, cwd: string): string | null {
  if (out === "" || root === "") return "the path is empty";
  const [target, content, current] = [real(out), real(root), real(cwd)];
  if (target === path.parse(target).root) return "it is the root of the filesystem";
  if (within(target, current)) return "it is the current directory or contains it";
  if (within(target, content)) return "it is the content directory or contains it";
  if (within(content, target)) return "it is inside the content directory";
  if (!existsSync(target)) {
    return lstatSync(target, { throwIfNoEntry: false }) ? "it is a link to nothing" : null;
  }
  if (!statSync(target).isDirectory()) return "it is a file";
  if (readdirSync(target).length === 0 || hasMarker(target)) return null;
  return `it holds files that no build wrote (no ${MARKER} file). If it is an old build, delete ${target} and run the build again`;
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;
/** Runs one filesystem step; false when another process got there first. */
const attempt = (step: () => void, ...lost: string[]) => {
  try {
    step();
    return true;
  } catch (error) {
    if (lost.includes(code(error) ?? "")) return false;
    throw error;
  }
};

/** Takes `<out>.lock`, waiting for a running build and clearing the lock of a dead one. */
function lock(out: string, waitMs: number): () => void {
  const dir = `${out}.lock`;
  const mine = path.join(dir, `${process.pid}-${Math.random().toString(36).slice(2)}`);
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (attempt(() => mkdirSync(dir), "EEXIST")) {
      // If the directory was cleared as abandoned before the file landed, start again.
      if (!attempt(() => writeFileSync(mine, ""), "ENOENT", "EINVAL")) continue;
      // The directory may have been cleared and taken by another build in between.
      if (readdirSync(dir).join() !== path.basename(mine)) {
        attempt(() => unlinkSync(mine), "ENOENT");
        continue;
      }
      return () => {
        attempt(() => unlinkSync(mine), "ENOENT");
        attempt(() => rmdirSync(dir), "ENOENT", "ENOTEMPTY");
      };
    }
    // A link or a file with the lock's name is not a lock; never look through it.
    const there = lstatSync(dir, { throwIfNoEntry: false });
    if (there && !there.isDirectory()) {
      throw new Error(`${dir} is not a lock made by a build (it is a link or a file); remove it`);
    }
    let entries: string[] = [];
    let age = 0;
    if (
      !attempt(() => {
        entries = readdirSync(dir);
        age = Date.now() - statSync(dir).mtimeMs;
      }, "ENOENT")
    ) {
      continue;
    }
    const owner = entries.length === 1 ? /^(\d+)-[a-z0-9]+$/.exec(entries[0]!) : null;
    const empty =
      owner && statSync(path.join(dir, entries[0]!), { throwIfNoEntry: false })?.size === 0;
    if (owner && empty && !alive(Number(owner[1]))) {
      // unlink succeeds for one process only, and only that process removes the directory:
      // until it does, the directory exists and is empty, so nobody else can have taken it.
      if (attempt(() => unlinkSync(path.join(dir, entries[0]!)), "ENOENT")) {
        attempt(() => rmdirSync(dir), "ENOENT", "ENOTEMPTY");
      }
    } else if (entries.length === 0 && age > 10_000) {
      // A build killed between mkdir and its file. rmdir fails if a file has landed since.
      attempt(() => rmdirSync(dir), "ENOENT", "ENOTEMPTY");
    } else if (Date.now() > deadline) {
      throw new Error(
        `another build is using ${out}; try again when it has ended. ` +
          `If no build is running, delete ${dir}`,
      );
    } else sleep(50);
  }
}

/**
 * Calls `write` with a new work directory beside `out` (it holds only the
 * marker), then puts that directory in place of `out`. Throws when `out` may
 * not be used. When `write` throws, `out` is left as it was.
 */
export function replaceOutDir(
  out: string,
  where: { root: string; cwd: string; waitMs?: number },
  write: (dir: string) => void,
): void {
  const refused = refuseOutDir(out, where.root, where.cwd);
  if (refused) throw new Error(`will not write to ${out}: ${refused}`);
  const target = real(out);
  const parent = path.dirname(target);
  const prefix = `${path.basename(target)}.tmp-`;
  mkdirSync(parent, { recursive: true });
  const unlock = lock(target, where.waitMs ?? 120_000);
  try {
    // Again, now that no other build can be changing it: this answer is the one that counts.
    const changed = refuseOutDir(out, where.root, where.cwd);
    if (changed) throw new Error(`will not write to ${out}: ${changed}`);
    // Left by builds that were killed: a previous build moved aside goes back when the
    // target is missing; other work directories are removed. Nothing else is touched.
    for (const name of readdirSync(parent).sort()) {
      const stale = path.join(parent, name);
      // Only real directories: a link with such a name is never followed.
      if (!name.startsWith(prefix) || !lstatSync(stale).isDirectory()) continue;
      const marker = path.join(stale, MARKER);
      // Killed before its marker had its text: an empty marker and nothing else. A
      // directory that cannot be read is not ours to clear; it is left alone.
      const half = () =>
        readdirSync(stale).join() === MARKER &&
        lstatSync(marker).isFile() &&
        lstatSync(marker).size === 0;
      let empty = false;
      if (!attempt(() => void (empty = half()), "EACCES", "EPERM", "ENOENT")) continue;
      if (empty) unlinkSync(marker);
      if (!hasMarker(stale)) attempt(() => rmdirSync(stale), "ENOTEMPTY", "ENOTDIR", "ENOENT");
      else if (name.endsWith(".old") && !existsSync(target)) renameSync(stale, target);
      else discard(stale);
    }
    const fresh = mkdtempSync(path.join(parent, prefix));
    const old = `${fresh}.old`;
    try {
      writeFileSync(path.join(fresh, MARKER), MARKER_TEXT);
      write(fresh);
      if (!hasMarker(fresh)) throw new Error(`${fresh} was changed by something else; not used`);
      const had = existsSync(target);
      if (had) renameSync(target, old);
      try {
        renameSync(fresh, target);
      } catch (error) {
        if (had) renameSync(old, target);
        throw error;
      }
      if (had) discard(old);
    } finally {
      if (existsSync(fresh)) discard(fresh);
    }
  } finally {
    unlock();
  }
}

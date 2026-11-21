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
 * Another build may be swapping its result in while this one looks at the
 * directory. The path is resolved once, in a way that tolerates the instant
 * in which the directory is renamed away and never mistakes a link whose
 * destination is at that instant for a plain missing directory. Rules about
 * where the path lies are checked once. Rules about what is in the directory
 * refuse only when several looks agree, and are checked again, exactly, once
 * the lock is held.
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

/**
 * Resolves links and letter case in the part of the path that exists.
 *
 * While another build swaps its result in, a directory seen a moment ago can be gone
 * (ENOENT), and a link to that directory looks, for that instant, like a name that does
 * not exist, which would make the answer the link's own path. Either way the path is
 * walked again. A link that stays without a destination is returned as its own path; the
 * caller refuses it as "a link to nothing".
 */
function real(target: string): string {
  for (let attempt = 0; ; attempt += 1) {
    let existing = path.resolve(target);
    const rest: string[] = [];
    while (!existsSync(existing) && path.dirname(existing) !== existing) {
      rest.unshift(path.basename(existing));
      existing = path.dirname(existing);
    }
    const last = attempt >= 40;
    try {
      const resolved = path.join(realpathSync.native(existing), ...rest).normalize("NFC");
      const missing = rest[0] === undefined ? undefined : path.join(existing, rest[0]);
      const link = missing && lstatSync(missing, { throwIfNoEntry: false })?.isSymbolicLink();
      if (!link || last) return resolved;
    } catch (error) {
      if (code(error) !== "ENOENT" || last) throw error;
    }
    sleep(5);
  }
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

type Examined = { target: string; refused: string | null };
const unreadable = (error: unknown) =>
  `it cannot be examined (${code(error) ?? (error as Error).message})`;

/** Where the path lies. This does not depend on what a build is doing at the moment. */
function placeRules(out: string, root: string, cwd: string): Examined {
  if (out === "" || root === "") return { target: out, refused: "the path is empty" };
  const [target, content, current] = [real(out), real(root), real(cwd)];
  const refused =
    target === path.parse(target).root
      ? "it is the root of the filesystem"
      : within(target, current)
        ? "it is the current directory or contains it"
        : within(target, content)
          ? "it is the content directory or contains it"
          : within(content, target)
            ? "it is inside the content directory"
            : null;
  return { target, refused };
}

/** What is there now. While another build swaps its result in, this can be wrong or throw. */
function stateRules(target: string): string | null {
  if (!existsSync(target)) {
    return lstatSync(target, { throwIfNoEntry: false }) ? "it is a link to nothing" : null;
  }
  if (!statSync(target).isDirectory()) return "it is a file";
  if (readdirSync(target).length === 0 || hasMarker(target)) return null;
  return `it holds files that no build wrote (no ${MARKER} file). If it is an old build, delete ${target} and run the build again`;
}

/**
 * One examination. `looks` is how often the state rules must refuse before the refusal
 * counts: 4 (25 ms apart) while other builds may be mid-swap, 1 under the lock.
 */
function examine(out: string, root: string, cwd: string, looks: number): Examined {
  let placed: Examined;
  try {
    placed = placeRules(out, root, cwd);
  } catch (error) {
    return { target: out, refused: unreadable(error) };
  }
  if (placed.refused) return placed;
  let refused: string | null = null;
  for (let look = 0; look < looks; look += 1) {
    if (look > 0) sleep(25);
    try {
      refused = stateRules(placed.target);
    } catch (error) {
      refused = unreadable(error);
    }
    if (refused === null) break;
  }
  return { target: placed.target, refused };
}

/**
 * Returns why `out` may not be used as the output directory, or null when it may.
 *
 * Another build may be putting its result in place at this very moment: for an instant
 * `out` is renamed away, so a look can find nothing where it had just found a directory,
 * or files but no marker. Such a moment must not refuse the build, so a refusal about the
 * directory's state counts only when four looks, 25 ms apart, all refuse.
 */
export function refuseOutDir(out: string, root: string, cwd: string): string | null {
  return examine(out, root, cwd, 4).refused;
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
  const no = (why: string) => new Error(`will not write to ${out}: ${why}`);
  const before = examine(out, where.root, where.cwd, 4);
  if (before.refused) throw no(before.refused);
  // The one resolution of `out` that everything below uses.
  const target = before.target;
  const parent = path.dirname(target);
  const prefix = `${path.basename(target)}.tmp-`;
  mkdirSync(parent, { recursive: true });
  const unlock = lock(target, where.waitMs ?? 120_000);
  try {
    // Again, exactly: no other build that holds this lock can be changing the directory
    // now. It must still be usable and still be the same place.
    const now = examine(out, where.root, where.cwd, 1);
    if (now.refused) throw no(now.refused);
    if (now.target !== target) throw no("it changed to another place while the build waited");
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

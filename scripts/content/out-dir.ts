/**
 * Where a build may write, and how it replaces a previous build.
 *
 * The output directory is replaced as a whole, so pointing it at the wrong
 * place would delete that place. A directory is accepted only when it does not
 * exist, is empty, or carries the marker file a previous build left in it; and
 * never when it is the content root, the current directory, a filesystem root,
 * or a directory that contains or lies inside the content root. Paths are
 * compared after symbolic links and letter case are resolved.
 *
 * Builds of one output directory run one at a time (a lock directory beside
 * it). The new tree is written to a work directory beside the target and put
 * in place with two renames: the previous build moves aside, the new one moves
 * in. If the second rename fails the previous build is moved back. Between the
 * two renames the target does not exist for an instant, so a reader must
 * tolerate that; a build killed at that instant leaves the target missing
 * until the next build, which clears every work directory a build left behind.
 * This module only ever deletes directories that carry the marker.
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
  rmSync,
  statSync,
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
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

const hasMarker = (dir: string) => {
  const marker = path.join(dir, MARKER);
  return (
    existsSync(marker) && lstatSync(marker).isFile() && readFileSync(marker, "utf8") === MARKER_TEXT
  );
};

/** Returns why `out` may not be used as the output directory, or null when it may. */
export function refuseOutDir(out: string, root: string, cwd: string): string | null {
  if (out === "" || root === "") return "the path is empty";
  const [target, content, current] = [real(out), real(root), real(cwd)];
  if (target === path.parse(target).root) return "it is the root of the filesystem";
  if (within(target, current)) return "it is the current directory or contains it";
  if (within(target, content)) return "it is the content directory or contains it";
  if (within(content, target)) return "it is inside the content directory";
  if (!existsSync(target)) return null;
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

/** Takes `<out>.lock`, waiting for a running build and replacing the lock of a dead one. */
function lock(out: string, waitMs: number): () => void {
  const dir = `${out}.lock`;
  const owner = path.join(dir, "pid");
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(owner, String(process.pid));
      return () => rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    // Only a lock this module made is ever removed: a directory holding one file, `pid`.
    const ours = readdirSync(dir).join() === "pid";
    const pid = ours ? Number(readFileSync(owner, "utf8")) : NaN;
    if (ours && !alive(pid)) rmSync(dir, { recursive: true, force: true });
    else if (Date.now() > deadline) {
      throw new Error(`another build is using ${out} (${dir} exists); try again when it has ended`);
    } else sleep(50);
  }
}

/**
 * Calls `write` with an empty work directory beside `out`, then puts that
 * directory in place of `out`. Throws when `out` may not be used. When `write`
 * throws, `out` is left as it was.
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
    // Work directories of builds that were killed. Nothing else is touched.
    for (const name of readdirSync(parent)) {
      const stale = path.join(parent, name);
      if (name.startsWith(prefix) && hasMarker(stale)) rmSync(stale, { recursive: true });
    }
    const fresh = mkdtempSync(path.join(parent, prefix));
    const old = `${fresh}.old`;
    try {
      writeFileSync(path.join(fresh, MARKER), MARKER_TEXT);
      write(fresh);
      const had = existsSync(target);
      if (had) renameSync(target, old);
      try {
        renameSync(fresh, target);
      } catch (error) {
        if (had) renameSync(old, target);
        throw error;
      }
      if (had) rmSync(old, { recursive: true, force: true });
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  } finally {
    unlock();
  }
}

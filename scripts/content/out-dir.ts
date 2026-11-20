/**
 * Where a build may write, and how it replaces a previous build.
 *
 * The output directory is replaced as a whole, so pointing it at the wrong
 * place would delete that place. A directory is accepted only when it does not
 * exist, is empty, or carries the marker file a previous build left in it; and
 * never when it is the content root, the current directory, a filesystem root,
 * or a directory that contains or lies inside the content root.
 *
 * The new tree is written beside the target and renamed into place, so a
 * reader never sees a half-written tree and a build that is killed leaves the
 * previous output whole.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const MARKER = ".content-build";

const within = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/** Returns why `out` may not be used, or null when it may. Paths must be absolute. */
export function refuseOutDir(out: string, root: string, cwd: string): string | null {
  if (out === path.parse(out).root) return "it is the root of the filesystem";
  if (within(out, cwd)) return "it is the current directory or contains it";
  if (within(out, root)) return "it is the content directory or contains it";
  if (within(root, out)) return "it is inside the content directory";
  if (!existsSync(out)) return null;
  if (!statSync(out).isDirectory()) return "it is a file";
  const entries = readdirSync(out);
  if (entries.length === 0 || entries.includes(MARKER)) return null;
  return `it holds files that no build wrote (no ${MARKER} file); delete it yourself if you mean to`;
}

/**
 * Calls `write` with an empty directory beside `out`, then puts that directory
 * in place of `out`. When `write` throws, `out` is left as it was.
 */
export function replaceOutDir(out: string, write: (dir: string) => void): void {
  const fresh = `${out}.new-${process.pid}`;
  const old = `${out}.old-${process.pid}`;
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { recursive: true });
  try {
    write(fresh);
    writeFileSync(path.join(fresh, MARKER), "written by pnpm content:build; safe to delete\n");
    if (existsSync(out)) renameSync(out, old);
    renameSync(fresh, out);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
    rmSync(old, { recursive: true, force: true });
  }
}

import { spawn } from "node:child_process";
import {
  chmodSync,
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
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARKER, refuseOutDir, replaceOutDir } from "../scripts/content/out-dir";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: vi.fn(actual.renameSync),
    mkdirSync: vi.fn(actual.mkdirSync),
    statSync: vi.fn(actual.statSync),
    existsSync: vi.fn(actual.existsSync),
    realpathSync: Object.assign(vi.fn(actual.realpathSync), {
      native: vi.fn(actual.realpathSync.native),
    }),
  };
});

/**
 * A process id that is never running. (The id of a process that has just ended can be
 * given to a new process at once on a busy machine, and the lock then looks alive.)
 */
const DEAD_PID = 999_999_999;

const temps: string[] = [];
afterEach(() => {
  for (const mock of [renameSync, mkdirSync, statSync, existsSync, realpathSync.native]) {
    vi.mocked(mock).mockReset();
  }
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** base/project/{content, .content?}; the build runs with cwd = project. Every path is under a new temp folder. */
function layout() {
  const base = mkdtempSync(path.join(tmpdir(), "out-dir-"));
  temps.push(base);
  const project = path.join(base, "project");
  const root = path.join(project, "content");
  mkdirSync(path.join(root, "courses"), { recursive: true });
  const out = path.join(project, ".content");
  const where = { root, cwd: project };
  const build = (name: string, text: string) =>
    replaceOutDir(out, where, (dir) => writeFileSync(path.join(dir, name), text));
  return { base, project, root, out, where, build };
}
const beside = (out: string) => readdirSync(path.dirname(out)).sort();

describe("refuseOutDir", () => {
  it("accepts a directory that is absent, empty, or left by a previous build", () => {
    const { project, root, out, build } = layout();
    expect(refuseOutDir(out, root, project)).toBeNull();
    mkdirSync(out);
    expect(refuseOutDir(out, root, project)).toBeNull();
    build("manifest.json", "{}");
    expect(refuseOutDir(out, root, project)).toBeNull();
  });

  it("refuses a directory that holds anything a build did not write, and a file", () => {
    const { base, project, root } = layout();
    const other = path.join(base, "elsewhere");
    mkdirSync(other);
    writeFileSync(path.join(other, "thesis.docx"), "years of work");
    expect(refuseOutDir(other, root, project)).toMatch(/holds files that no build wrote/);
    expect(refuseOutDir(path.join(other, "thesis.docx"), root, project)).toBe("it is a file");
    // A marker that is not the file a build writes proves nothing.
    writeFileSync(path.join(other, MARKER), "planted");
    expect(refuseOutDir(other, root, project)).toMatch(/holds files that no build wrote/);
    rmSync(path.join(other, MARKER));
    mkdirSync(path.join(other, MARKER));
    expect(refuseOutDir(other, root, project)).toMatch(/holds files that no build wrote/);
  });

  it("refuses the content directory, anything around or inside it, the current directory and the filesystem root", () => {
    const { base, project, root } = layout();
    expect(refuseOutDir(root, root, project)).toMatch(/is the content directory or contains it/);
    expect(refuseOutDir(path.join(root, "built"), root, project)).toBe(
      "it is inside the content directory",
    );
    expect(refuseOutDir(project, root, project)).toMatch(/current directory/);
    expect(refuseOutDir(base, root, project)).toMatch(/current directory/);
    expect(refuseOutDir(base, root, path.dirname(base))).toMatch(/content directory/);
    expect(refuseOutDir(path.parse(base).root, root, project)).toBe(
      "it is the root of the filesystem",
    );
    expect(refuseOutDir("", root, project)).toBe("the path is empty");
    // A name that only starts with two dots is an ordinary name inside the content directory.
    expect(refuseOutDir(path.join(root, "..built"), root, project)).toBe(
      "it is inside the content directory",
    );
  });

  it("sees through symbolic links, relative paths and `..`", () => {
    const { base, project, root } = layout();
    const link = path.join(base, "link-to-content");
    symlinkSync(root, link);
    expect(refuseOutDir(link, root, project)).toMatch(/is the content directory/);
    expect(refuseOutDir(path.join(link, "built"), root, project)).toBe(
      "it is inside the content directory",
    );
    const around = path.join(base, "link-to-project");
    symlinkSync(project, around);
    expect(refuseOutDir(path.join(around, "content", "built"), root, project)).toBe(
      "it is inside the content directory",
    );
    expect(refuseOutDir(path.join(root, "..", "content"), root, project)).toMatch(
      /is the content directory/,
    );
    expect(refuseOutDir(`${root}${path.sep}`, root, project)).toMatch(/is the content directory/);
    const dangling = path.join(project, ".content");
    symlinkSync(path.join(base, "nowhere"), dangling);
    expect(refuseOutDir(dangling, root, project)).toBe("it is a link to nothing");
  });
});

describe("replaceOutDir", () => {
  it("replaces a previous build as a whole, leaves the marker and nothing beside it", () => {
    const { out, build } = layout();
    build("a.json", "1");
    build("b.json", "2");
    expect(readdirSync(out).sort()).toEqual([MARKER, "b.json"]);
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("refuses by itself, so a caller cannot forget the check", () => {
    const { base, root, project } = layout();
    const other = path.join(base, "elsewhere");
    mkdirSync(other);
    writeFileSync(path.join(other, "thesis.docx"), "years of work");
    const write = vi.fn();
    expect(() => replaceOutDir(other, { root, cwd: project }, write)).toThrow(
      /will not write to .*elsewhere: it holds files that no build wrote/,
    );
    expect(() => replaceOutDir(root, { root, cwd: project }, write)).toThrow(/content directory/);
    expect(write).not.toHaveBeenCalled();
    expect(readFileSync(path.join(other, "thesis.docx"), "utf8")).toBe("years of work");
  });

  it("keeps the previous build untouched when writing fails, also on a first build", () => {
    const { out, where, build } = layout();
    const failing = () =>
      replaceOutDir(out, where, (dir) => {
        writeFileSync(path.join(dir, "half.json"), "x");
        throw new Error("disk full");
      });
    expect(failing).toThrow("disk full");
    expect(beside(out)).toEqual(["content"]);
    build("a.json", "1");
    expect(failing).toThrow("disk full");
    expect(readdirSync(out).sort()).toEqual([MARKER, "a.json"]);
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("puts the previous build back when the new one cannot be moved into place", async () => {
    const { out, build } = layout();
    build("a.json", "1");
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    let calls = 0;
    // The first rename (previous build aside) works; the second (new build in) fails.
    vi.mocked(renameSync).mockImplementation((from, to) => {
      calls += 1;
      if (calls === 2) throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" });
      actual.renameSync(from, to);
    });
    expect(() => build("b.json", "2")).toThrow("EIO");
    expect(calls).toBe(4); // aside, in (fails), back, and the unused work directory to *.gone
    expect(readdirSync(out).sort()).toEqual([MARKER, "a.json"]);
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("clears what a killed build left behind, and never an unrelated directory with a similar name", () => {
    const { project, out, build } = layout();
    build("a.json", "1");
    // A build killed while writing: its work directory, with the marker, and its lock.
    const killed = path.join(project, ".content.tmp-KILLED");
    mkdirSync(killed);
    writeFileSync(path.join(killed, MARKER), readFileSync(path.join(out, MARKER)));
    writeFileSync(path.join(killed, "half.json"), "x");
    mkdirSync(`${out}.lock`);
    writeFileSync(path.join(`${out}.lock`, `${DEAD_PID}-dead`), "");
    // Somebody's own directories that happen to look like ours.
    for (const name of [".content.tmp-mine", ".content.old-123", ".content.new-123"]) {
      mkdirSync(path.join(project, name));
      writeFileSync(path.join(project, name, "thesis.docx"), "years of work");
    }
    build("b.json", "2");
    expect(readdirSync(out).sort()).toEqual([MARKER, "b.json"]);
    expect(beside(out)).toEqual([
      ".content",
      ".content.new-123",
      ".content.old-123",
      ".content.tmp-mine",
      "content",
    ]);
    expect(readFileSync(path.join(project, ".content.tmp-mine", "thesis.docx"), "utf8")).toBe(
      "years of work",
    );
  });

  it("waits for a running build, and gives up with a clear message", () => {
    const { out, where, build } = layout();
    mkdirSync(`${out}.lock`);
    writeFileSync(path.join(`${out}.lock`, `${process.pid}-live`), ""); // a build that is alive
    expect(() => replaceOutDir(out, { ...where, waitMs: 150 }, () => undefined)).toThrow(
      /another build is using .*\.content; try again when it has ended\. If no build is running, delete .*\.content\.lock/,
    );
    expect(existsSync(out)).toBe(false);
    // A directory called .lock that this module did not make is never removed.
    rmSync(`${out}.lock`, { recursive: true });
    mkdirSync(`${out}.lock`);
    writeFileSync(path.join(`${out}.lock`, "notes.txt"), "mine");
    expect(() => replaceOutDir(out, { ...where, waitMs: 150 }, () => undefined)).toThrow(
      /another build is using/,
    );
    expect(readFileSync(path.join(`${out}.lock`, "notes.txt"), "utf8")).toBe("mine");
    rmSync(`${out}.lock`, { recursive: true });
    build("a.json", "1");
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("puts a build that was moved aside back when the target is missing, even if the new build fails", () => {
    const { project, out, where, build } = layout();
    build("a.json", "1");
    // A build killed between its two renames: the previous build is aside, the target is gone.
    renameSync(out, path.join(project, ".content.tmp-KILLED.old"));
    expect(() =>
      replaceOutDir(out, where, () => {
        throw new Error("disk full");
      }),
    ).toThrow("disk full");
    expect(readdirSync(out).sort()).toEqual([MARKER, "a.json"]);
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("never puts back a build whose deletion was interrupted; clears an empty work directory", () => {
    const { project, out, where, build } = layout();
    build("a.json", "1");
    // A build killed while deleting the previous one: already renamed, half deleted.
    renameSync(out, path.join(project, ".content.tmp-KILLED.old.abc123.gone"));
    // A build killed before it wrote its marker.
    mkdirSync(path.join(project, ".content.tmp-EMPTY"));
    expect(() =>
      replaceOutDir(out, where, () => {
        throw new Error("disk full");
      }),
    ).toThrow("disk full");
    expect(beside(out)).toEqual(["content"]);
  });

  it("never follows a link when clearing leftovers; clears a work directory with an empty marker", () => {
    const { base, project, out, build } = layout();
    build("a.json", "1");
    // Another build's output elsewhere, and a link to it that is named like a work directory.
    const elsewhere = path.join(base, "elsewhere-build");
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, MARKER), readFileSync(path.join(out, MARKER)));
    writeFileSync(path.join(elsewhere, "manifest.json"), "{}");
    symlinkSync(elsewhere, path.join(project, ".content.tmp-link"));
    // A build killed after creating its marker and before writing the marker's text.
    mkdirSync(path.join(project, ".content.tmp-HALF"));
    writeFileSync(path.join(project, ".content.tmp-HALF", MARKER), "");
    build("b.json", "2");
    expect(readdirSync(elsewhere).sort()).toEqual([MARKER, "manifest.json"]);
    expect(beside(out)).toEqual([".content", ".content.tmp-link", "content"]);
  });

  it("a lock that is a link or a file stops the build at once; an unreadable leftover is skipped", () => {
    const { base, project, out, where, build } = layout();
    build("a.json", "1");
    for (const make of [
      () => symlinkSync(path.join(base, "nowhere"), `${out}.lock`),
      () => symlinkSync(base, `${out}.lock`),
      () => writeFileSync(`${out}.lock`, "mine"),
    ]) {
      make();
      expect(() => replaceOutDir(out, { ...where, waitMs: 150 }, () => undefined)).toThrow(
        /\.content\.lock is not a lock made by a build/,
      );
      rmSync(`${out}.lock`);
    }
    const closed = path.join(project, ".content.tmp-closed");
    mkdirSync(closed);
    chmodSync(closed, 0o000);
    try {
      build("b.json", "2");
      expect(readdirSync(out).sort()).toEqual([MARKER, "b.json"]);
      expect(beside(out)).toEqual([".content", ".content.tmp-closed", "content"]);
    } finally {
      chmodSync(closed, 0o755);
    }
  });

  it("a folder that cannot be read is refused with a sentence, not an exception", () => {
    const { base, project, root } = layout();
    const closed = path.join(base, "closed");
    mkdirSync(path.join(closed, "inner"), { recursive: true });
    chmodSync(closed, 0o000);
    try {
      expect(refuseOutDir(path.join(closed, "inner"), root, project)).toMatch(
        /^it cannot be examined \(E[A-Z]+\)$/,
      );
      expect(refuseOutDir(path.join(base, "x".repeat(300)), root, project)).toMatch(
        /^it cannot be examined \(ENAMETOOLONG\)$/,
      );
    } finally {
      chmodSync(closed, 0o755);
    }
  });

  it("does not take a lock folder whose file is not empty for a dead build's lock", () => {
    const { out, where } = layout();
    mkdirSync(`${out}.lock`);
    writeFileSync(path.join(`${out}.lock`, `${DEAD_PID}-budget`), "mine");
    expect(() => replaceOutDir(out, { ...where, waitMs: 150 }, () => undefined)).toThrow(
      /another build is using/,
    );
    expect(readdirSync(`${out}.lock`)).toHaveLength(1);
  });

  it("does not use a work directory whose marker was replaced, and removes the marker last", () => {
    const { out, where, build } = layout();
    build("a.json", "1");
    expect(() =>
      replaceOutDir(out, where, (dir) => {
        rmSync(path.join(dir, MARKER));
        mkdirSync(path.join(dir, MARKER));
      }),
    ).toThrow(/was changed by something else/);
    expect(readdirSync(out).sort()).toEqual([MARKER, "a.json"]);
  });

  // The next four tests each replay one moment of another build's swap (rename the old
  // build away, rename the new one in) at the step of this build that it can hit.
  const gone = () =>
    Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });

  it("a folder that is renamed away just as its real path is read is looked up again", async () => {
    const { out, build } = layout();
    build("a.json", "1");
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    let thrown = 0;
    vi.mocked(realpathSync.native).mockImplementation(((target: string, options?: object) => {
      // Seen by existsSync, gone at realpath: twice, at the first two lookups of `out`.
      if (String(target) === out && thrown < 2) {
        thrown += 1;
        throw gone();
      }
      return actual.realpathSync.native(target, options as never);
    }) as typeof realpathSync.native);
    build("b.json", "2");
    expect(thrown).toBe(2);
    expect(readdirSync(out).sort()).toEqual([MARKER, "b.json"]);
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("a link whose destination is renamed away for an instant is never taken for the output folder itself", async () => {
    const { base, project, where } = layout();
    const destination = path.join(base, "elsewhere", "build");
    mkdirSync(destination, { recursive: true });
    const link = path.join(project, ".content");
    symlinkSync(destination, link);
    replaceOutDir(link, where, (dir) => writeFileSync(path.join(dir, "a.json"), "1"));
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    let hidden = 0;
    vi.mocked(existsSync).mockImplementation((target) => {
      // The destination is between the two renames: the link leads nowhere, three times.
      if (String(target) === link && hidden < 3) {
        hidden += 1;
        return false;
      }
      return actual.existsSync(target);
    });
    replaceOutDir(link, where, (dir) => writeFileSync(path.join(dir, "b.json"), "2"));
    expect(hidden).toBe(3);
    // The link is still a link, the build went to its destination, and the lock and
    // work folders were beside the destination, not beside the link.
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readdirSync(destination).sort()).toEqual([MARKER, "b.json"]);
    expect(readdirSync(path.dirname(destination))).toEqual(["build"]);
    expect(beside(link)).toEqual([".content", "content"]);
  });

  it("a folder caught between the two renames while its state is read is looked at again", async () => {
    const { project, root, out, build } = layout();
    build("a.json", "1");
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    let thrown = 0;
    vi.mocked(statSync).mockImplementation(((target: string, options?: object) => {
      if (String(target).endsWith(`${path.sep}project${path.sep}.content`) && thrown < 3) {
        thrown += 1;
        throw gone();
      }
      return actual.statSync(target, options as never);
    }) as typeof statSync);
    expect(refuseOutDir(out, root, project)).toBeNull();
    expect(thrown).toBe(3);
    // A folder that stays unreadable is refused, after exactly four looks.
    let looks = 0;
    vi.mocked(statSync).mockImplementation(((target: string, options?: object) => {
      if (String(target).endsWith(`${path.sep}project${path.sep}.content`)) {
        looks += 1;
        throw gone();
      }
      return actual.statSync(target, options as never);
    }) as typeof statSync);
    expect(refuseOutDir(out, root, project)).toBe("it cannot be examined (ENOENT)");
    expect(looks).toBe(4);
  });

  it("a refusal about where the path lies needs one look and no wait", () => {
    const { project, root } = layout();
    const started = Date.now();
    for (let i = 0; i < 20; i += 1) {
      expect(refuseOutDir(root, root, project)).toBe("it is the content directory or contains it");
      expect(refuseOutDir("", root, project)).toBe("the path is empty");
    }
    // Forty refusals; with the 75 ms that a refusal about the folder's state takes,
    // this would be three seconds.
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("examines the folder again once it holds the lock, and leaves what appeared meanwhile alone", async () => {
    const { out, where } = layout();
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    let planted = false;
    vi.mocked(mkdirSync).mockImplementation(((target: string, options?: object) => {
      // After the first examination and before the lock is taken, someone puts their
      // own folder where the build is going to write.
      if (String(target).endsWith(`${path.sep}.content.lock`) && !planted) {
        planted = true;
        actual.mkdirSync(out);
        actual.writeFileSync(path.join(out, "thesis.txt"), "mine");
      }
      return actual.mkdirSync(target, options as never);
    }) as typeof mkdirSync);
    let wrote = false;
    expect(() => replaceOutDir(out, where, () => void (wrote = true))).toThrow(
      /it holds files that no build wrote/,
    );
    expect(planted).toBe(true);
    expect(wrote).toBe(false);
    expect(readFileSync(path.join(out, "thesis.txt"), "utf8")).toBe("mine");
    expect(beside(out)).toEqual([".content", "content"]);
  });

  it("builds started together all succeed, one after the other, also after a killed build", async () => {
    const { base, project, root, out, build } = layout();
    build("a.json", "1");
    const child = path.resolve(import.meta.dirname, "helpers/replace-out-dir-child.mts");
    const run = (tag: string, go: string) =>
      new Promise<string>((resolve) => {
        const errors: Buffer[] = [];
        const proc = spawn(process.execPath, [
          "--import",
          "tsx",
          child,
          out,
          tag,
          root,
          project,
          go,
        ]);
        proc.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
        proc.on("close", (status) =>
          resolve(`${status} ${Buffer.concat(errors).toString()}`.trim()),
        );
      });
    for (let round = 0; round < 4; round += 1) {
      if (round % 2 === 1) {
        // The lock of a build that was killed.
        mkdirSync(`${out}.lock`);
        writeFileSync(path.join(`${out}.lock`, `${DEAD_PID}-dead`), "");
      }
      const go = path.join(base, `go-${round}`);
      const all = Promise.all(["A", "B", "C"].map((tag) => run(tag, go)));
      await new Promise((resolve) => setTimeout(resolve, 700)); // let all three start up
      writeFileSync(go, "");
      expect(await all).toEqual(["0", "0", "0"]);
      const files = readdirSync(out).filter((name) => name !== MARKER);
      expect(files).toHaveLength(50);
      expect(new Set(files.map((name) => readFileSync(path.join(out, name), "utf8"))).size).toBe(1);
      expect(beside(out)).toEqual([".content", "content"]);
    }
  }, 60_000);
});

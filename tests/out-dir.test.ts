import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MARKER, refuseOutDir, replaceOutDir } from "../scripts/content/out-dir";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

const temps: string[] = [];
afterEach(() => {
  vi.mocked(renameSync).mockReset();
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
    expect(calls).toBe(3); // aside, in (fails), back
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
    writeFileSync(path.join(`${out}.lock`, "pid"), String(spawnSync("true").pid));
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
    writeFileSync(path.join(`${out}.lock`, "pid"), String(process.pid)); // a build that is alive
    expect(() => replaceOutDir(out, { ...where, waitMs: 150 }, () => undefined)).toThrow(
      /another build is using .*\.content/,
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

  it("two builds at once both succeed, one after the other, and leave one whole tree", async () => {
    const { project, root, out, build } = layout();
    build("a.json", "1");
    const child = path.resolve(import.meta.dirname, "helpers/replace-out-dir-child.mts");
    const run = (tag: string) =>
      new Promise<number | null>((resolve) => {
        spawn(process.execPath, ["--import", "tsx", child, out, tag, root, project], {
          stdio: "ignore",
        }).on("close", resolve);
      });
    for (let round = 0; round < 3; round += 1) {
      expect(await Promise.all([run("A"), run("B")])).toEqual([0, 0]);
      const files = readdirSync(out).filter((name) => name !== MARKER);
      expect(files).toHaveLength(50);
      expect(new Set(files.map((name) => readFileSync(path.join(out, name), "utf8"))).size).toBe(1);
      expect(beside(out)).toEqual([".content", "content"]);
    }
  }, 60_000);
});

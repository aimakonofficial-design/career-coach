import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MARKER, refuseOutDir, replaceOutDir } from "../scripts/content/out-dir";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** base/{project/{content, .content?}, elsewhere}: the build runs with cwd = project. */
function layout() {
  const base = mkdtempSync(path.join(tmpdir(), "out-dir-"));
  temps.push(base);
  const project = path.join(base, "project");
  const root = path.join(project, "content");
  mkdirSync(path.join(root, "courses"), { recursive: true });
  return { base, project, root, out: path.join(project, ".content") };
}

describe("refuseOutDir", () => {
  it("accepts a directory that is absent, empty, or left by a previous build", () => {
    const { project, root, out } = layout();
    expect(refuseOutDir(out, root, project)).toBeNull();
    mkdirSync(out);
    expect(refuseOutDir(out, root, project)).toBeNull();
    writeFileSync(path.join(out, MARKER), "");
    writeFileSync(path.join(out, "manifest.json"), "{}");
    expect(refuseOutDir(out, root, project)).toBeNull();
  });

  it("refuses a directory that holds anything a build did not write, and a file", () => {
    const { base, project, root } = layout();
    const other = path.join(base, "elsewhere");
    mkdirSync(other);
    writeFileSync(path.join(other, "thesis.docx"), "years of work");
    expect(refuseOutDir(other, root, project)).toMatch(/holds files that no build wrote/);
    expect(refuseOutDir(path.join(other, "thesis.docx"), root, project)).toBe("it is a file");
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
  });
});

describe("replaceOutDir", () => {
  it("replaces a previous build as a whole and leaves the marker", () => {
    const { out } = layout();
    replaceOutDir(out, (dir) => writeFileSync(path.join(dir, "a.json"), "1"));
    replaceOutDir(out, (dir) => writeFileSync(path.join(dir, "b.json"), "2"));
    expect(readdirSync(out).sort()).toEqual([MARKER, "b.json"]);
    expect(readdirSync(path.dirname(out)).sort()).toEqual([".content", "content"]);
  });

  it("keeps the previous build untouched when writing fails", () => {
    const { out } = layout();
    replaceOutDir(out, (dir) => writeFileSync(path.join(dir, "a.json"), "1"));
    expect(() =>
      replaceOutDir(out, (dir) => {
        writeFileSync(path.join(dir, "half.json"), "x");
        throw new Error("disk full");
      }),
    ).toThrow("disk full");
    expect(readFileSync(path.join(out, "a.json"), "utf8")).toBe("1");
    expect(existsSync(path.join(out, "half.json"))).toBe(false);
    expect(readdirSync(path.dirname(out)).sort()).toEqual([".content", "content"]);
  });
});

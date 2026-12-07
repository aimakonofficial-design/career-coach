import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyCoreFiles, copyWheels, packagesDir } from "../scripts/pyodide/copy-assets";
import manifest from "../scripts/pyodide/core-files.json";
import {
  PYODIDE_BASE,
  PYODIDE_PACKAGES_BASE,
  SERVED_IMPORTS,
  servedImportNotLoaded,
} from "../src/runner/protocol";

// Plan item W1 (architect's ruling, issue #140, sections 3.1, 3.2 and 3.5): numpy's wheel is
// committed under scripts/pyodide/wheels/ and published to /pyodide/<version>/packages-<16
// hex>/ only after a check against pyodide-lock.json, whose own hash core-files.json pins.

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const installed = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
const wheels = path.resolve(import.meta.dirname, "../scripts/pyodide/wheels");
type Lock = {
  packages: Record<
    string,
    { file_name: string; sha256: string; depends: string[]; imports: string[] }
  >;
};
const lock = JSON.parse(readFileSync(path.join(installed, "pyodide-lock.json"), "utf8")) as Lock;

const WHEEL = "demo-1.0-py3-none-any.whl";
const BYTES = "PK wheel bytes";

/** A stand-in for node_modules/pyodide (with a lock file), the wheels folder and public/. */
function world(wheel: string | null = BYTES) {
  const root = mkdtempSync(path.join(tmpdir(), "copy-wheels-"));
  const from = path.join(root, "pyodide");
  const wheelsDir = path.join(root, "wheels");
  const publicDir = path.join(root, "public");
  mkdirSync(from);
  mkdirSync(wheelsDir);
  const lockText = JSON.stringify({
    packages: {
      demo: { file_name: WHEEL, sha256: sha256(BYTES), depends: [], imports: ["demo"] },
      other: { file_name: "other-1.0-py3-none-any.whl", sha256: sha256("x"), depends: [] },
    },
  });
  writeFileSync(path.join(from, "package.json"), JSON.stringify({ version: "1.2.3" }));
  writeFileSync(path.join(from, "pyodide-lock.json"), lockText);
  if (wheel !== null) writeFileSync(path.join(wheelsDir, WHEEL), wheel);
  const files = { [WHEEL]: sha256(BYTES) };
  const m = {
    version: "1.2.3",
    files: { "pyodide-lock.json": sha256(lockText) },
    packages: { dir: packagesDir(files), files },
  };
  const out = path.join(publicDir, "pyodide", "1.2.3");
  return { from, wheelsDir, publicDir, manifest: m, out, packages: path.join(out, m.packages.dir) };
}

describe("the folder's name", () => {
  it("is packages- and 16 hex of the SHA-256 of '<name> <sha256>\\n' per wheel, sorted by name", () => {
    const files = { "b.whl": "B".repeat(64), "a.whl": "a".repeat(64) };
    const text = `a.whl ${"a".repeat(64)}\nb.whl ${"b".repeat(64)}\n`;
    expect(packagesDir(files)).toBe(`packages-${sha256(text).slice(0, 16)}`);
    // A different byte in one wheel, or another set, gives another address.
    expect(packagesDir({ "a.whl": "c".repeat(64) })).not.toBe(
      packagesDir({ "a.whl": "a".repeat(64) }),
    );
    expect(packagesDir({ "a.whl": "a".repeat(64) })).not.toBe(packagesDir(files));
  });
});

describe("copyWheels", () => {
  it("publishes a matching wheel, byte for byte, in its own folder under the version", () => {
    const w = world();
    copyCoreFiles({ ...w, manifest: { version: "1.2.3", files: {} } });
    expect(copyWheels(w)).toEqual([WHEEL]);
    expect(readdirSync(w.packages)).toEqual([WHEEL]);
    expect(readFileSync(path.join(w.packages, WHEEL), "utf8")).toBe(BYTES);
  });

  it("refuses a wheel with one changed byte, publishes nothing, and leaves what was published", () => {
    const w = world();
    copyWheels(w);
    writeFileSync(path.join(w.wheelsDir, WHEEL), "PK wheel bytez");
    expect(() => copyWheels(w)).toThrow(
      `${WHEEL} does not match the SHA-256 in pyodide-lock.json: not copied`,
    );
    expect(readFileSync(path.join(w.packages, WHEEL), "utf8")).toBe(BYTES);
    const fresh = world();
    writeFileSync(path.join(fresh.wheelsDir, WHEEL), "PK wheel bytez");
    expect(() => copyWheels(fresh)).toThrow(/does not match/);
    expect(existsSync(fresh.out)).toBe(false);
  });

  it("refuses a missing wheel, and says where to get it", () => {
    const w = world(null);
    expect(() => copyWheels(w)).toThrow(
      new RegExp(`${WHEEL} is not in .*: copy it from node_modules/pyodide after`),
    );
    expect(existsSync(w.out)).toBe(false);
  });

  it("refuses a name that is not a plain wheel name", () => {
    const w = world();
    for (const name of [
      "../demo.whl",
      "sub/demo.whl",
      "/etc/hosts",
      "demo.zip",
      ".whl",
      "demo.whl/",
    ]) {
      const files = { [name]: sha256(BYTES) };
      const packages = { dir: packagesDir(files), files };
      expect(() => copyWheels({ ...w, manifest: { ...w.manifest, packages } }), name).toThrow(
        /is not a plain wheel file name/,
      );
    }
    expect(existsSync(w.out)).toBe(false);
  });

  it("refuses a file the lock does not name, and a listed hash that is not the lock's", () => {
    const w = world();
    writeFileSync(path.join(w.wheelsDir, "unknown-1.0-py3-none-any.whl"), BYTES);
    const unknown = { "unknown-1.0-py3-none-any.whl": sha256(BYTES) };
    expect(() =>
      copyWheels({
        ...w,
        manifest: { ...w.manifest, packages: { dir: packagesDir(unknown), files: unknown } },
      }),
    ).toThrow("unknown-1.0-py3-none-any.whl is not named in pyodide-lock.json");
    const other = { [WHEEL]: sha256("another") };
    expect(() =>
      copyWheels({
        ...w,
        manifest: { ...w.manifest, packages: { dir: packagesDir(other), files: other } },
      }),
    ).toThrow(
      `${WHEEL}: core-files.json lists ${sha256("another")}, pyodide-lock.json says ${sha256(BYTES)}`,
    );
    expect(existsSync(w.out)).toBe(false);
  });

  it("refuses a folder name that is not the one computed from the list, and gives the right one", () => {
    const w = world();
    const packages = { ...w.manifest.packages, dir: "packages-0000000000000000" };
    expect(() => copyWheels({ ...w, manifest: { ...w.manifest, packages } })).toThrow(
      `core-files.json names the folder packages-0000000000000000; for these wheels it is ${w.manifest.packages.dir}`,
    );
    expect(existsSync(w.out)).toBe(false);
  });

  it("names a listed hash that differs from the lock's before the folder name it changes (qa on #142)", () => {
    const w = world();
    const files = { [WHEEL]: "0".repeat(64) };
    const packages = { ...w.manifest.packages, files };
    expect(() => copyWheels({ ...w, manifest: { ...w.manifest, packages } })).toThrow(
      `${WHEEL}: core-files.json lists ${"0".repeat(64)}, pyodide-lock.json says ${sha256(BYTES)}`,
    );
    expect(existsSync(w.out)).toBe(false);
  });

  it("refuses a lock file that is not the one core-files.json pins", () => {
    const w = world();
    writeFileSync(path.join(w.from, "pyodide-lock.json"), "{}");
    expect(() => copyWheels(w)).toThrow(
      /pyodide-lock\.json does not match the SHA-256 in core-files\.json/,
    );
    expect(existsSync(w.out)).toBe(false);
  });

  it("removes stale packages folders and unlisted files in its own, and touches nothing else", () => {
    const w = world();
    const stale = path.join(w.out, "packages-abc");
    mkdirSync(stale, { recursive: true });
    writeFileSync(path.join(stale, WHEEL), "old");
    mkdirSync(w.packages, { recursive: true });
    writeFileSync(path.join(w.packages, "extra.whl"), "extra");
    writeFileSync(path.join(w.out, "pyodide.mjs"), "core");
    const otherVersion = path.join(w.publicDir, "pyodide", "0.9.0", "packages-abc");
    mkdirSync(otherVersion, { recursive: true });
    copyWheels(w);
    expect(readdirSync(w.out).sort()).toEqual([w.manifest.packages.dir, "pyodide.mjs"]);
    expect(readdirSync(w.packages)).toEqual([WHEEL]);
    expect(readFileSync(path.join(w.out, "pyodide.mjs"), "utf8")).toBe("core");
    expect(existsSync(otherVersion)).toBe(true);
  });
});

describe("copyWheels and links (reviewer's S1 on #142)", () => {
  /** A folder outside public/ with a file in it, which no copy may touch. */
  function elsewhere(w: ReturnType<typeof world>) {
    const outside = path.join(path.dirname(w.publicDir), "elsewhere");
    mkdirSync(outside);
    writeFileSync(path.join(outside, "keep.txt"), "keep");
    return outside;
  }

  it("refuses a listed folder that is a link, and touches nothing it leads to", () => {
    const w = world();
    const outside = elsewhere(w);
    mkdirSync(w.out, { recursive: true });
    symlinkSync(outside, w.packages);
    expect(() => copyWheels(w)).toThrow(
      /is a link or a file, not a folder: remove it; no wheel copied/,
    );
    expect(readdirSync(outside)).toEqual(["keep.txt"]);
  });

  it("refuses a version folder or a pyodide folder that is a link", () => {
    const w = world();
    const outside = elsewhere(w);
    mkdirSync(path.join(w.publicDir, "pyodide"), { recursive: true });
    symlinkSync(outside, w.out);
    expect(() => copyWheels(w)).toThrow(/is a link or a file/);
    const v = world();
    const away = elsewhere(v);
    mkdirSync(v.publicDir, { recursive: true });
    symlinkSync(away, path.join(v.publicDir, "pyodide"));
    expect(() => copyWheels(v)).toThrow(/is a link or a file/);
    expect(readdirSync(outside)).toEqual(["keep.txt"]);
    expect(readdirSync(away)).toEqual(["keep.txt"]);
  });

  it("removes a stale packages entry that is a link as a link only", () => {
    const w = world();
    const outside = elsewhere(w);
    mkdirSync(w.out, { recursive: true });
    symlinkSync(outside, path.join(w.out, "packages-stale"));
    copyWheels(w);
    expect(readdirSync(w.out)).toEqual([w.manifest.packages.dir]);
    expect(readdirSync(outside)).toEqual(["keep.txt"]);
  });

  it("replaces a listed name that is a link with the real file, and leaves its target alone", () => {
    const w = world();
    const outside = elsewhere(w);
    writeFileSync(path.join(outside, WHEEL), BYTES);
    mkdirSync(w.packages, { recursive: true });
    symlinkSync(path.join(outside, WHEEL), path.join(w.packages, WHEEL));
    symlinkSync(outside, path.join(w.packages, "linked-folder"));
    copyWheels(w);
    expect(readdirSync(w.packages)).toEqual([WHEEL]);
    expect(() => readlinkSync(path.join(w.packages, WHEEL))).toThrow();
    expect(readFileSync(path.join(w.packages, WHEEL), "utf8")).toBe(BYTES);
    expect(readdirSync(outside).sort()).toEqual(["keep.txt", WHEEL].sort());
    expect(readFileSync(path.join(outside, WHEEL), "utf8")).toBe(BYTES);
  });
});

describe("where the copy writes (reviewer's S3 on #142: git status stays clean)", () => {
  /** Every file and link under a folder, as paths relative to it. */
  const everything = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
      .sort();

  it("writes only under public/pyodide/<version>/<packages folder>/", () => {
    const w = world();
    const root = path.dirname(w.publicDir);
    const before = everything(root);
    copyWheels(w);
    const added = everything(root).filter((file) => !before.includes(file));
    expect(added).toEqual([
      path.join("public", "pyodide", "1.2.3", w.manifest.packages.dir, WHEEL),
    ]);
    expect(everything(root).filter((file) => before.includes(file))).toEqual(before);
  });

  it("and git ignores that place in this repository", () => {
    const repo = path.resolve(import.meta.dirname, "..");
    const target = `public/pyodide/${manifest.version}/${manifest.packages.dir}/${Object.keys(manifest.packages.files)[0]}`;
    const ignored = execFileSync("git", ["check-ignore", "--no-index", target], {
      cwd: repo,
      encoding: "utf8",
    });
    expect(ignored.trim()).toBe(target);
  });
});

describe("the committed wheel and the checked-in list", () => {
  it("lists numpy's wheel only, with the SHA-256 the installed lock file gives, in the computed folder", () => {
    const { dir, files } = manifest.packages;
    expect(Object.keys(files)).toEqual(["numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl"]);
    const locked = new Map(Object.values(lock.packages).map((p) => [p.file_name, p]));
    for (const [name, hash] of Object.entries(files)) {
      expect(locked.get(name)?.sha256, name).toBe(hash);
      expect(sha256(readFileSync(path.join(wheels, name))), name).toBe(hash);
      // Every package a listed one needs is listed too (numpy needs none).
      for (const needed of locked.get(name)?.depends ?? []) {
        expect(Object.keys(files), needed).toContain(lock.packages[needed]?.file_name);
      }
    }
    expect(dir).toBe(packagesDir(files));
  });

  // The secrets scan does not read binary files (as read in gitleaks' source; issue #140's
  // follow-up ruling): nothing unlisted and unhashed may sit in the wheels folder.
  it("the wheels folder holds exactly the files listed under packages.files, and nothing else", () => {
    const entries = readdirSync(wheels, { withFileTypes: true });
    expect(entries.every((entry) => entry.isFile())).toBe(true);
    expect(entries.map((entry) => entry.name).sort()).toEqual(
      Object.keys(manifest.packages.files).sort(),
    );
  });

  it("names the folder the worker is given, and the imports it serves", () => {
    expect(PYODIDE_PACKAGES_BASE).toBe(`${PYODIDE_BASE}${manifest.packages.dir}/`);
    const names = new Set(Object.keys(manifest.packages.files));
    const imports = Object.values(lock.packages)
      .filter((p) => names.has(p.file_name))
      .flatMap((p) => p.imports);
    expect([...SERVED_IMPORTS].sort()).toEqual(imports.sort());
  });
});

describe("servedImportNotLoaded: the advice when a served package did not load", () => {
  const error = (type: string, module: string | null) => ({ type, module });
  it("names the package for ModuleNotFoundError of a served import", () => {
    expect(servedImportNotLoaded(error("ModuleNotFoundError", "numpy"))).toBe("numpy");
  });
  it("says nothing for another module, another error, a submodule, or no error", () => {
    expect(servedImportNotLoaded(error("ModuleNotFoundError", "pandas"))).toBeNull();
    expect(servedImportNotLoaded(error("ImportError", "numpy"))).toBeNull();
    expect(servedImportNotLoaded(error("ModuleNotFoundError", "scipy.numpy"))).toBeNull();
    expect(servedImportNotLoaded(error("ModuleNotFoundError", "numpy.nothing"))).toBeNull();
    expect(servedImportNotLoaded(error("ModuleNotFoundError", null))).toBeNull();
    expect(servedImportNotLoaded(null)).toBeNull();
  });
});

describe("pnpm pyodide:copy, with wheels, as a command", () => {
  // The script started as `pnpm build` starts it, in a folder of its own with the real
  // copy-assets.ts and a small world: a bad wheel or folder name must stop the build.
  function project(change: "none" | "byte" | "missing" | "dir") {
    const w = world(change === "missing" ? null : change === "byte" ? "PK wheel bytez" : BYTES);
    const root = path.dirname(w.from);
    const scripts = path.join(root, "scripts", "pyodide");
    const pkg = path.join(root, "node_modules", "pyodide");
    mkdirSync(scripts, { recursive: true });
    mkdirSync(path.dirname(pkg), { recursive: true });
    cpSync(w.from, pkg, { recursive: true });
    cpSync(w.wheelsDir, path.join(scripts, "wheels"), { recursive: true });
    const here = path.resolve(import.meta.dirname, "../scripts/pyodide");
    writeFileSync(
      path.join(scripts, "copy-assets.ts"),
      readFileSync(path.join(here, "copy-assets.ts")),
    );
    const packages =
      change === "dir"
        ? { ...w.manifest.packages, dir: "packages-0000000000000000" }
        : w.manifest.packages;
    writeFileSync(
      path.join(scripts, "core-files.json"),
      JSON.stringify({ ...w.manifest, packages }),
    );
    const tsx = path.resolve(import.meta.dirname, "../node_modules/.bin/tsx");
    const run = spawnSync(tsx, [path.join(scripts, "copy-assets.ts")], {
      cwd: root,
      encoding: "utf8",
    });
    return {
      run,
      packages: path.join(root, "public", "pyodide", "1.2.3", w.manifest.packages.dir),
    };
  }

  it("exits zero and publishes the wheel when it matches", () => {
    const { run, packages } = project("none");
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(readdirSync(packages)).toEqual([WHEEL]);
  }, 30_000);

  for (const change of ["byte", "missing", "dir"] as const) {
    it(`exits 1 and publishes no wheel: ${change}`, () => {
      const { run, packages } = project(change);
      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/^pyodide:copy failed: /);
      expect(existsSync(packages)).toBe(false);
    }, 30_000);
  }
});

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyCoreFiles, packagesDir, type CoreFiles } from "../scripts/pyodide/copy-assets";
import manifest from "../scripts/pyodide/core-files.json";
import { PYODIDE_LOAD_BYTES, PYODIDE_VERSION } from "../src/runner/protocol";

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const installed = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));

/** A stand-in for node_modules/pyodide and an empty public folder. */
function world(files: Record<string, string> = { "a.mjs": "export {};", "b.wasm": "\0asm" }) {
  const root = mkdtempSync(path.join(tmpdir(), "copy-assets-"));
  const from = path.join(root, "pyodide");
  const publicDir = path.join(root, "public");
  mkdirSync(from);
  writeFileSync(path.join(from, "package.json"), JSON.stringify({ version: "1.2.3" }));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(from, name), text);
  const manifest: CoreFiles = {
    version: "1.2.3",
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256(text)])),
  };
  return { from, publicDir, manifest, out: path.join(publicDir, "pyodide", "1.2.3") };
}

describe("the checked-in list of Pyodide's core files", () => {
  it("names the installed version, which is the one the worker's address carries", () => {
    const pkg = JSON.parse(readFileSync(path.join(installed, "package.json"), "utf8")) as {
      version: string;
    };
    expect(manifest.version).toBe(pkg.version);
    expect(PYODIDE_VERSION).toBe(manifest.version);
  });

  it("lists exactly the five files a browser needs, each with the hash of the installed file", () => {
    expect(Object.keys(manifest.files).sort()).toEqual([
      "pyodide-lock.json",
      "pyodide.asm.mjs",
      "pyodide.asm.wasm",
      "pyodide.mjs",
      "python_stdlib.zip",
    ]);
    for (const [name, hash] of Object.entries(manifest.files)) {
      expect(hash, name).toMatch(/^[0-9a-f]{64}$/);
      expect(sha256(readFileSync(path.join(installed, name))), name).toBe(hash);
    }
  });
});

describe("the size the progress line counts up to", () => {
  it("is the size of the files Pyodide fetches while it loads: all but the two scripts", () => {
    const fetched = Object.keys(manifest.files).filter((name) => !name.endsWith(".mjs"));
    expect(fetched.sort()).toEqual(["pyodide-lock.json", "pyodide.asm.wasm", "python_stdlib.zip"]);
    const bytes = fetched.map((name) => statSync(path.join(installed, name)).size);
    expect(PYODIDE_LOAD_BYTES).toBe(bytes.reduce((sum, size) => sum + size, 0));
  });
});

describe("copyCoreFiles", () => {
  it("copies every listed file, byte for byte, under the version", () => {
    const w = world();
    expect(copyCoreFiles(w).sort()).toEqual(["a.mjs", "b.wasm"]);
    expect(readdirSync(w.out).sort()).toEqual(["a.mjs", "b.wasm"]);
    expect(readFileSync(path.join(w.out, "b.wasm"), "utf8")).toBe("\0asm");
  });

  it("refuses a file whose hash is not the listed one, and publishes nothing", () => {
    const w = world();
    writeFileSync(path.join(w.from, "b.wasm"), "tampered");
    expect(() => copyCoreFiles(w)).toThrow(/b\.wasm.*does not match/);
    expect(existsSync(w.out)).toBe(false);
  });

  it("refuses a missing file, and another version than the listed one", () => {
    const w = world();
    expect(() =>
      copyCoreFiles({ ...w, manifest: { ...w.manifest, files: { "gone.mjs": sha256("") } } }),
    ).toThrow(/gone\.mjs/);
    expect(() => copyCoreFiles({ ...w, manifest: { ...w.manifest, version: "1.2.4" } })).toThrow(
      /1\.2\.3.*1\.2\.4|1\.2\.4.*1\.2\.3/,
    );
    expect(existsSync(w.out)).toBe(false);
  });

  it("refuses a name that could leave the folder", () => {
    const w = world();
    for (const name of ["../a.mjs", "sub/a.mjs", "/etc/hosts", ".", ".."]) {
      const files = { [name]: w.manifest.files["a.mjs"]! };
      expect(() => copyCoreFiles({ ...w, manifest: { ...w.manifest, files } }), name).toThrow(
        /not a plain file name/,
      );
    }
  });

  it("replaces a published file that differs, and leaves an identical one untouched", () => {
    const w = world();
    copyCoreFiles(w);
    const kept = path.join(w.out, "a.mjs");
    const before = statSync(kept).mtimeMs;
    writeFileSync(path.join(w.out, "b.wasm"), "changed after publishing");
    copyCoreFiles(w);
    expect(readFileSync(path.join(w.out, "b.wasm"), "utf8")).toBe("\0asm");
    expect(statSync(kept).mtimeMs).toBe(before);
    // No temporary file is left behind.
    expect(readdirSync(w.out).sort()).toEqual(["a.mjs", "b.wasm"]);
  });

  it("removes the folders of other versions, and keeps what else is under this one", () => {
    const w = world();
    const old = path.join(w.publicDir, "pyodide", "0.9.0");
    mkdirSync(old, { recursive: true });
    writeFileSync(path.join(old, "pyodide.mjs"), "old");
    const wheels = path.join(w.out, "packages-abc");
    mkdirSync(wheels, { recursive: true });
    copyCoreFiles(w);
    expect(readdirSync(path.join(w.publicDir, "pyodide"))).toEqual(["1.2.3"]);
    expect(existsSync(wheels)).toBe(true);
  });
});

describe("pnpm pyodide:copy, as a command", () => {
  // The script itself, started as `pnpm build` starts it, in a folder that has its own
  // node_modules/pyodide: a build must stop when a file is not the reviewed one.
  function project(tamper: boolean) {
    const root = mkdtempSync(path.join(tmpdir(), "copy-command-"));
    const scripts = path.join(root, "scripts", "pyodide");
    const pkg = path.join(root, "node_modules", "pyodide");
    mkdirSync(scripts, { recursive: true });
    mkdirSync(pkg, { recursive: true });
    const here = path.resolve(import.meta.dirname, "../scripts/pyodide");
    writeFileSync(
      path.join(scripts, "copy-assets.ts"),
      readFileSync(path.join(here, "copy-assets.ts")),
    );
    // A lock file naming no wheel, and no wheel listed (W1's wheels: tests/pyodide-wheels.test.ts).
    const files = {
      "a.mjs": "export {};",
      "b.wasm": "\0asm",
      "pyodide-lock.json": '{"packages":{}}',
    };
    const listed = Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, sha256(text)]),
    );
    const packages = { dir: packagesDir({}), files: {} };
    writeFileSync(
      path.join(scripts, "core-files.json"),
      JSON.stringify({ version: "1.2.3", files: listed, packages }),
    );
    writeFileSync(
      path.join(pkg, "package.json"),
      JSON.stringify({ name: "pyodide", version: "1.2.3" }),
    );
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(pkg, name), text);
    if (tamper) writeFileSync(path.join(pkg, "b.wasm"), "tampered");
    const tsx = path.resolve(import.meta.dirname, "../node_modules/.bin/tsx");
    const run = spawnSync(tsx, [path.join(scripts, "copy-assets.ts")], {
      cwd: root,
      encoding: "utf8",
    });
    return { run, out: path.join(root, "public", "pyodide") };
  }

  it("exits non-zero on a hash mismatch, says which file, and publishes nothing", () => {
    const { run, out } = project(true);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/pyodide:copy failed: b\.wasm does not match the SHA-256/);
    expect(existsSync(out)).toBe(false);
  }, 30_000);

  it("exits zero and publishes when every file matches", () => {
    const { run, out } = project(false);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(readdirSync(path.join(out, "1.2.3")).sort()).toEqual(
      ["a.mjs", "b.wasm", packagesDir({}), "pyodide-lock.json"].sort(),
    );
  }, 30_000);
});

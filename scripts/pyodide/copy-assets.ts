/**
 * pnpm pyodide:copy (runs before `dev` and `build`). Copies Pyodide's core files from
 * node_modules/pyodide to public/pyodide/<version>/, where the learner's browser loads
 * them (plan phase 2, section 4.2). Pyodide's lock file has no hashes for these files, so
 * core-files.json, checked in and reviewed whenever the version changes, lists the SHA-256
 * of each. A file that does not match is refused, and then nothing is published.
 * Then it publishes the wheels committed under ./wheels (numpy's; plan item W1, issue #140)
 * to public/pyodide/<version>/packages-<hash>/, each checked against pyodide-lock.json.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import checkedIn from "./core-files.json";

export type CoreFiles = { version: string; files: Record<string, string> };
type Options = { from: string; publicDir: string; manifest: CoreFiles };
export type Packages = { dir: string; files: Record<string, string> };
type WheelOptions = Options & { wheelsDir: string; manifest: CoreFiles & { packages: Packages } };

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file) : null);
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

/** Whole or absent: a server that is running never sends half a file. */
function writeWhole(target: string, data: Buffer) {
  if (read(target)?.equals(data)) return;
  fs.writeFileSync(`${target}.tmp`, data);
  fs.renameSync(`${target}.tmp`, target);
}

/** packages- and 16 hex of the SHA-256 of "<name> <sha256>\n" per wheel, sorted by name. */
export function packagesDir(files: Record<string, string>): string {
  const list = Object.keys(files)
    .sort()
    .map((name) => `${name} ${files[name]!.toLowerCase()}\n`)
    .join("");
  return `packages-${sha256(list).slice(0, 16)}`;
}

/** Verifies every file, then writes them; returns the names. Throws without publishing. */
export function copyCoreFiles({ from, publicDir, manifest }: Options): string[] {
  const pkg = JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8")) as {
    version?: string;
  };
  if (pkg.version !== manifest.version) {
    throw new Error(
      `Pyodide ${pkg.version} is installed and core-files.json lists ${manifest.version}: ` +
        "review the new version's files and update the list and PYODIDE_VERSION",
    );
  }
  const verified = Object.entries(manifest.files).map(([name, sha256]) => {
    if (!/^\w[\w.-]*$/.test(name)) throw new Error(`"${name}" is not a plain file name`);
    const data = read(path.join(from, name));
    if (!data) throw new Error(`${name} is not in ${from}`);
    if (createHash("sha256").update(data).digest("hex") !== sha256) {
      throw new Error(`${name} does not match the SHA-256 in core-files.json: not copied`);
    }
    return { name, data };
  });

  const root = path.join(publicDir, "pyodide");
  const out = path.join(root, manifest.version);
  fs.mkdirSync(out, { recursive: true });
  // Only the listed version is served: an older folder would stay reachable.
  for (const other of fs.readdirSync(root)) {
    if (other !== manifest.version) fs.rmSync(path.join(root, other), { recursive: true });
  }
  for (const { name, data } of verified) writeWhole(path.join(out, name), data);
  return verified.map(({ name }) => name);
}

/** Verifies every listed wheel against the pinned lock file, then writes; throws without publishing. */
export function copyWheels({ from, wheelsDir, publicDir, manifest }: WheelOptions): string[] {
  const { dir, files } = manifest.packages;
  const lockData = read(path.join(from, "pyodide-lock.json"));
  if (!lockData || sha256(lockData) !== manifest.files["pyodide-lock.json"]) {
    throw new Error(
      "pyodide-lock.json does not match the SHA-256 in core-files.json: no wheel copied",
    );
  }
  const lock = JSON.parse(lockData.toString("utf8")) as {
    packages: Record<string, { file_name: string; sha256: string }>;
  };
  const locked = new Map(Object.values(lock.packages).map((p) => [p.file_name, p.sha256]));
  // Each listed entry against the lock file first, so a wrong hash is named as that and not
  // as the folder name it changes; then the folder name; then the bytes.
  for (const [name, listed] of Object.entries(files)) {
    if (!/^\w[\w.-]*\.whl$/.test(name)) throw new Error(`"${name}" is not a plain wheel file name`);
    const wanted = locked.get(name);
    if (wanted === undefined) throw new Error(`${name} is not named in pyodide-lock.json`);
    if (wanted !== listed) {
      throw new Error(`${name}: core-files.json lists ${listed}, pyodide-lock.json says ${wanted}`);
    }
  }
  const computed = packagesDir(files);
  if (dir !== computed) {
    throw new Error(`core-files.json names the folder ${dir}; for these wheels it is ${computed}`);
  }
  const verified = Object.entries(files).map(([name, wanted]) => {
    const data = read(path.join(wheelsDir, name));
    if (!data) {
      throw new Error(
        `${name} is not in ${wheelsDir}: copy it from node_modules/pyodide after ` +
          "`pnpm content:validate`, or download it from Pyodide's CDN; it is checked against the lock file",
      );
    }
    if (sha256(data) !== wanted) {
      throw new Error(`${name} does not match the SHA-256 in pyodide-lock.json: not copied`);
    }
    return { name, data };
  });

  const root = path.join(publicDir, "pyodide");
  const version = path.join(root, manifest.version);
  const out = path.join(version, dir);
  // Each folder written into or swept is a real one, never a link: a link would carry the
  // removals below to wherever it leads. Refused rather than replaced: nothing outside is touched.
  for (const folder of [root, version, out]) {
    const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) {
      throw new Error(`${folder} is a link or a file, not a folder: remove it; no wheel copied`);
    }
  }
  fs.mkdirSync(out, { recursive: true });
  // Exactly the listed set is served: other packages entries go (a link as a link, never what it
  // leads to), and in this folder anything that is not a listed regular file.
  for (const other of fs.readdirSync(version)) {
    if (other.startsWith("packages-") && other !== dir) {
      fs.rmSync(path.join(version, other), { recursive: true });
    }
  }
  for (const entry of fs.readdirSync(out, { withFileTypes: true })) {
    if (!Object.hasOwn(files, entry.name) || !entry.isFile()) {
      fs.rmSync(path.join(out, entry.name), { recursive: true });
    }
  }
  for (const { name, data } of verified) writeWhole(path.join(out, name), data);
  return verified.map(({ name }) => name);
}

const entry = process.argv[1];
if (entry && fs.existsSync(entry) && fs.realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    const from = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
    const publicDir = path.resolve("public");
    const names = copyCoreFiles({ from, publicDir, manifest: checkedIn });
    const wheelsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "wheels");
    const wheels = copyWheels({ from, wheelsDir, publicDir, manifest: checkedIn });
    console.log(
      `pyodide:copy ${names.length} files and ${wheels.length} wheel(s) in public/pyodide/${checkedIn.version}/`,
    );
  } catch (error) {
    console.error(`pyodide:copy failed: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

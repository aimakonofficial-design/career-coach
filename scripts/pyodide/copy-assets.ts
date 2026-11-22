/**
 * pnpm pyodide:copy (runs before `dev` and `build`). Copies Pyodide's core files from
 * node_modules/pyodide to public/pyodide/<version>/, where the learner's browser loads
 * them (plan phase 2, section 4.2). Pyodide's lock file has no hashes for these files, so
 * core-files.json, checked in and reviewed whenever the version changes, lists the SHA-256
 * of each. A file that does not match is refused, and then nothing is published.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import checkedIn from "./core-files.json";

export type CoreFiles = { version: string; files: Record<string, string> };
type Options = { from: string; publicDir: string; manifest: CoreFiles };

const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file) : null);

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
  for (const { name, data } of verified) {
    const target = path.join(out, name);
    if (read(target)?.equals(data)) continue;
    // Whole or absent: a server that is running never sends half a file.
    fs.writeFileSync(`${target}.tmp`, data);
    fs.renameSync(`${target}.tmp`, target);
  }
  return verified.map(({ name }) => name);
}

const entry = process.argv[1];
if (entry && fs.existsSync(entry) && fs.realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    const from = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
    const names = copyCoreFiles({ from, publicDir: path.resolve("public"), manifest: checkedIn });
    console.log(`pyodide:copy ${names.length} files in public/pyodide/${checkedIn.version}/`);
  } catch (error) {
    console.error(`pyodide:copy failed: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

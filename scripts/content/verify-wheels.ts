/**
 * pnpm content:verify-wheels
 * Pyodide under Node downloads the packages that code imports (numpy) and keeps them
 * next to itself, without checking them against the hashes in its own
 * pyodide-lock.json. This does that check: every package file in the Pyodide folder
 * must be named in the lock file and have the SHA-256 it gives.
 *
 * What this protects against: a corrupted or compromised download, and a bad package
 * file that an earlier run saved to the CI cache (the cache is checked before any of it
 * is used, against a lock file that pnpm has just installed and verified).
 * What it does not protect against: course code itself. It runs without a sandbox and
 * could rewrite a package, the lock file or this script; that is why the job that runs
 * it holds no secrets and cannot write anything (docs/decisions/0006).
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type WheelCheck = { ok: boolean; checked: number; problems: string[] };

const packageFile = /\.(whl|zip|tar|tar\.gz|tgz)$/i;
/** Part of the npm package itself, not a downloaded package. */
const shipped = new Set(["python_stdlib.zip"]);

export function verifyWheels(dir: string): WheelCheck {
  const lockFile = path.join(dir, "pyodide-lock.json");
  const lock = JSON.parse(readFileSync(lockFile, "utf8")) as {
    packages: Record<string, { file_name: string; sha256: string }>;
  };
  const expected = new Map(
    Object.values(lock.packages).map((entry) => [entry.file_name, entry.sha256]),
  );
  const problems: string[] = [];
  let checked = 0;
  for (const name of readdirSync(dir).sort()) {
    if (!packageFile.test(name) || shipped.has(name)) continue;
    checked += 1;
    const wanted = expected.get(name);
    if (wanted === undefined) {
      problems.push(`${name}: not named in pyodide-lock.json`);
      continue;
    }
    const actual = createHash("sha256")
      .update(readFileSync(path.join(dir, name)))
      .digest("hex");
    if (actual !== wanted) {
      problems.push(`${name}: SHA-256 is ${actual}, pyodide-lock.json says ${wanted}`);
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

export function pyodideDir(): string {
  return path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  let result: WheelCheck;
  try {
    result = verifyWheels(pyodideDir());
  } catch (error) {
    result = { ok: false, checked: 0, problems: [`could not run: ${(error as Error).message}`] };
  }
  if (result.ok) {
    console.log(
      `Pyodide packages: ${result.checked} checked against pyodide-lock.json, all match.`,
    );
  } else {
    console.error(`Pyodide packages: ${result.problems.length} problem(s)`);
    for (const problem of result.problems) console.error(`  ${problem}`);
  }
  process.exitCode = result.ok ? 0 : 1;
}

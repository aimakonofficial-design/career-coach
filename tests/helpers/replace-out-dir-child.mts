/** Child process for the builds-at-once tests: replaces argv[2] with 50 files tagged argv[3]. */
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { replaceOutDir } from "../../scripts/content/out-dir";

const [out, tag, root, cwd, go] = process.argv.slice(2) as [string, string, string, string, string];
// Start together: every child waits for the same file to appear.
while (!existsSync(go)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
replaceOutDir(out, { root, cwd }, (dir) => {
  for (let i = 0; i < 50; i += 1) writeFileSync(path.join(dir, `f${i}.json`), tag);
});

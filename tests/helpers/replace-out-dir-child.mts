/** Child process for the two-builds-at-once test: replaces argv[2] with 50 files tagged argv[3]. */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { replaceOutDir } from "../../scripts/content/out-dir";

const [out, tag, root, cwd] = process.argv.slice(2) as [string, string, string, string];
replaceOutDir(out, { root, cwd }, (dir) => {
  for (let i = 0; i < 50; i += 1) writeFileSync(path.join(dir, `f${i}.json`), tag);
});

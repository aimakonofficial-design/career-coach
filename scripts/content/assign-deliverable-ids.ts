/**
 * tsx scripts/content/assign-deliverable-ids.ts [content/courses]
 *
 * Run once (plan item DK1, the owner's decision of 2026-11-23): gives every deliverable of
 * every course a stable id, "d01", "d02", ... in the current order of each locale's list,
 * as the first field of the item. Nothing else in a file changes: a file that is not
 * exactly what JSON.stringify(value, null, 1) writes (one-space indent, no final newline)
 * is refused rather than reformatted, and the result is checked to differ from the
 * original only by the added id lines.
 *
 * Never renumbers. A course in which any deliverable already has an id is left alone if
 * every id is the one this script would write, and refused otherwise. After this script
 * has run, an author gives a new deliverable the next unused id by hand
 * (docs/content-spec.md); an id is never changed or reused.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Item = Record<string, unknown>;

const write = (value: unknown) => JSON.stringify(value, null, 1);
const idFor = (index: number) => `d${String(index + 1).padStart(2, "0")}`;
const ID_LINE = /^\s*"id": "d[0-9]{2}",$/;

export function assignDeliverableIds(text: string): { text: string; changed: boolean } {
  const course = JSON.parse(text) as { deliverables?: Record<string, Item[]> };
  if (write(course) !== text) {
    throw new Error("not in the canonical form (JSON.stringify with a one-space indent)");
  }
  const lists = Object.values(course.deliverables ?? {});
  const items = lists.flat();
  if (items.some((item) => Object.hasOwn(item, "id"))) {
    const same = lists.every((list) => list.every((item, i) => item.id === idFor(i)));
    if (!same) throw new Error("some deliverables already have ids; this script never renumbers");
    return { text, changed: false };
  }
  if (lists.some((list) => list.length > 99)) {
    throw new Error("more than 99 deliverables in one list");
  }
  for (const list of lists) {
    list.forEach((item, i) => {
      list[i] = { id: idFor(i), ...item };
    });
  }
  const result = write(course);
  const kept = result
    .split("\n")
    .filter((line) => !ID_LINE.test(line))
    .join("\n");
  if (kept !== text) throw new Error("the rewrite changed more than the id lines");
  return { text: result, changed: true };
}

/** Every `<dir>/<course>/course.json`; answers how many files it read and how many it changed. */
export function assignInTree(dir: string): { files: number; changed: number } {
  let files = 0;
  let changed = 0;
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name, "course.json");
    if (!existsSync(file)) continue;
    files += 1;
    let result: { text: string; changed: boolean };
    try {
      result = assignDeliverableIds(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`${name}/course.json: ${(error as Error).message}`);
    }
    if (result.changed) {
      writeFileSync(file, result.text);
      changed += 1;
    }
  }
  return { files, changed };
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? "content/courses");
  try {
    const { files, changed } = assignInTree(dir);
    console.log(`Deliverable ids: ${files} course files read, ${changed} changed.`);
  } catch (error) {
    console.error(`Deliverable ids: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

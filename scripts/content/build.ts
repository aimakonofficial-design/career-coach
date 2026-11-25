/**
 * pnpm content:build [--root <dir>] [--out <dir>] [--schemas <dir>]
 * Checks the content with the structure rules (no code is run: the full
 * validator is the CI gate) and compiles it into `.content/`, which only the
 * server reads. Output is deterministic: the same content gives the same bytes.
 * An error in an English or shared file stops the build; a translated file with
 * an error is left out and English is shown for it (owner decision, 2026-11-18).
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  compileCourse,
  compileLanding,
  compileManifest,
  compileTrack,
} from "../../src/content/compile";
import { checklistProblems } from "../../src/content/deliverable-id";
import type { Finding } from "../../src/content/findings";
import { structureRules } from "../../src/content/rules";
import type { ContentTree } from "../../src/content/tree";
import { locales } from "../../src/i18n/locales";
import { discover, loadSchemas } from "./discover";
import { refuseOutDir, replaceOutDir } from "./out-dir";
import { loadHostList } from "./validate";

/** Written by `pnpm content:check-urls` into the build folder. */
export const LINK_STATUS = "link-status.json";

export type BuildResult = { ok: boolean; output: string; files: number };
const failed = (output: string): BuildResult => ({ ok: false, files: 0, output });

const translationFile = /\.(ru|uz)\.(json|html)$/;

/** Stable JSON: object keys sorted, two-space indent, final newline. */
export function stableJson(value: unknown): string {
  const sort = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(sort);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, child]) => [key, sort(child)]),
      );
    }
    return node;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

/**
 * Removes from the tree every translated file that has an error, so the build falls
 * back to English for it. Returns one note per such file, with the first rule it broke.
 */
function dropBrokenTranslations(tree: ContentTree, errors: Finding[]): string[] {
  const dropped = new Map<string, string>();
  for (const finding of errors) {
    if (!finding.file || dropped.has(finding.file)) continue;
    dropped.set(finding.file, finding.rule);
    const landing = /^landing\/exercise\.(ru|uz)\.json$/.exec(finding.file);
    if (landing && tree.landing) delete tree.landing[landing[1] as "ru" | "uz"];
    const match = /^courses\/([^/]+)\/(quiz|practice|screens|lesson)\.(ru|uz)\./.exec(finding.file);
    const entry = match && tree.courses.find((course) => course.id === match[1]);
    if (!match || !entry) continue;
    const locale = match[3] as "ru" | "uz";
    if (match[2] === "lesson") delete entry.lessonHtml[locale];
    else delete entry[match[2] as "quiz" | "practice" | "screens"][locale];
  }
  return [...dropped]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([file, rule]) => `  not used, has errors (${rule}): ${file}`);
}

/** `schemas` is the schemas folder; the tree's own unless set (the test fixtures have none). */
export function buildContent(
  root: string,
  out: string,
  cwd = process.cwd(),
  schemas?: string,
): BuildResult {
  const refused = refuseOutDir(out, root, cwd);
  if (refused) return failed(`content:build will not write to ${out}: ${refused}`);
  const { tree, findings } = discover(root, loadSchemas(root, schemas));
  const all = [...findings, ...structureRules(tree, { hostList: loadHostList(root) })];
  const errors = all.filter((finding) => finding.level === "error");
  // Under landing/, an unknown entry (F5) stops the build whatever its name, so a link or a
  // stray file named like a translation cannot pass as one that is merely left out.
  const landingF5 = (f: Finding) => f.rule === "F5" && /^landing(\/|$)/.test(f.file ?? "");
  const blocking = errors.filter((f) => landingF5(f) || !(f.file && translationFile.test(f.file)));
  if (blocking.length > 0) {
    const lines = blocking.slice(0, 20).map((f) => `  ${f.rule} · ${f.file ?? "-"} · ${f.message}`);
    const more = blocking.length > 20 ? [`  … and ${blocking.length - 20} more`] : [];
    const head = `content:build stopped: ${blocking.length} error(s). Run pnpm content:validate for the full report.`;
    return failed([head, ...lines, ...more].join("\n"));
  }
  const noChecklist = checklistProblems(tree.courses);
  if (noChecklist.length > 0) {
    const head = `content:build stopped: ${noChecklist.length} deliverable list(s) give no project checklist (ids missing, malformed or repeated, or more than 40; docs/content-spec.md, section 1.1).`;
    return failed([head, ...noChecklist.map((line) => `  ${line}`)].join("\n"));
  }
  const notes = dropBrokenTranslations(
    tree,
    errors.filter((f) => !blocking.includes(f)),
  );

  const files: [string, string][] = [];
  const write = (file: string, content: string) => void files.push([file, content]);
  write("manifest.json", stableJson(compileManifest(tree, locales)));
  for (const { track } of tree.tracks)
    write(`tracks/${track.id}.json`, stableJson(compileTrack(track)));
  for (const locale of locales) {
    // The landing exercise, without its solution (plan section 7.8). None until it is written.
    const landing = compileLanding(tree.landing, locale);
    if (landing) write(`${locale}/landing.json`, stableJson(landing));
    for (const entry of tree.courses) {
      const compiled = compileCourse(entry, locale);
      if (!compiled) continue;
      const dir = `${locale}/courses/${entry.id}`;
      write(`${dir}/course.json`, stableJson(compiled.course));
      if (compiled.screens) write(`${dir}/screens.json`, stableJson(compiled.screens));
      if (compiled.answers) write(`${dir}/answers.json`, stableJson(compiled.answers));
      if (compiled.quiz) write(`${dir}/quiz.json`, stableJson(compiled.quiz));
      if (compiled.practice) write(`${dir}/practice.json`, stableJson(compiled.practice));
      if (compiled.referenceHtml)
        write(`${dir}/reference.json`, stableJson(compiled.referenceHtml));
    }
  }
  // The weekly link check keeps its results beside the compiled content (owner decision);
  // they are not derived from the content, so a rebuild carries them over.
  const linkStatus = path.join(out, LINK_STATUS);
  const kept = existsSync(linkStatus) ? readFileSync(linkStatus, "utf8") : null;
  // Everything is compiled before anything is written, and the tree is put in place whole.
  replaceOutDir(out, { root, cwd }, (fresh) => {
    if (kept !== null) writeFileSync(path.join(fresh, LINK_STATUS), kept, "utf8");
    for (const [file, content] of files) {
      const target = path.join(fresh, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  });

  return {
    ok: true,
    files: files.length,
    output: [
      `content:build wrote ${files.length} files to ${path.relative(process.cwd(), out) || out}`,
      ...notes,
    ].join("\n"),
  };
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  let result: BuildResult;
  try {
    const { values } = parseArgs({
      options: {
        root: { type: "string", default: "content" },
        out: { type: "string", default: ".content" },
        schemas: { type: "string" },
      },
    });
    if (!values.root || !values.out || values.schemas === "") {
      throw new Error("--root, --out and --schemas need a value");
    }
    const schemas = values.schemas === undefined ? undefined : path.resolve(values.schemas);
    result = buildContent(path.resolve(values.root), path.resolve(values.out), undefined, schemas);
  } catch (error) {
    result = failed(`content:build could not run: ${(error as Error).message}`);
  }
  if (result.ok) console.log(result.output);
  else console.error(result.output);
  process.exitCode = result.ok ? 0 : 1;
}

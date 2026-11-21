/**
 * pnpm content:check-urls [--root <dir>] [--out <file>]
 * Requests every link in the content and writes the result to
 * .content/link-status.json. Exit 1 when a link is dead. Not part of CI for
 * pull requests: it runs weekly and when content changes.
 */
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  checkLinks,
  collectLinks,
  type Fetcher,
  type LinkResult,
  type LinkUse,
} from "../../src/content/link-check";
import { discover, loadSchemas } from "./discover";
import { loadHostList } from "./validate";

export type LinkReport = {
  checkedAt: string;
  counts: Record<LinkResult["state"], number>;
  /** http exception links whose https address answered: these can be upgraded. */
  upgradable: string[];
  results: (LinkResult & { files: string[] })[];
};

export async function checkContentLinks(
  root: string,
  fetcher: Fetcher,
  now: Date,
  options: { timeoutMs?: number; retries?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<LinkReport> {
  const hostList = loadHostList(root);
  const { tree } = discover(root, loadSchemas(root));
  const uses: LinkUse[] = collectLinks(tree, hostList);
  const results = await checkLinks(
    uses.map((use) => use.url),
    hostList,
    { fetcher, ...options },
  );
  const counts = { alive: 0, dead: 0, unverified: 0 };
  for (const result of results) counts[result.state] += 1;
  return {
    checkedAt: now.toISOString(),
    counts,
    upgradable: results.filter((r) => r.httpsWorks).map((r) => r.url),
    results: results.map((result, index) => ({ ...result, files: uses[index]!.files })),
  };
}

export function formatLinkReport(report: LinkReport): string {
  const lines: string[] = [];
  const list = (title: string, items: LinkReport["results"]) => {
    if (items.length === 0) return;
    lines.push(title);
    for (const item of items) {
      lines.push(`  ${item.url} (${item.detail})`, ...item.files.map((file) => `      ${file}`));
    }
    lines.push("");
  };
  list(
    "DEAD: these links are gone and must be replaced:",
    report.results.filter((r) => r.state === "dead"),
  );
  list(
    "Unverified: the site refused or failed; check these by hand if they persist:",
    report.results.filter((r) => r.state === "unverified"),
  );
  if (report.upgradable.length > 0) {
    lines.push("These http links also work over https and can be upgraded:");
    lines.push(...report.upgradable.map((url) => `  ${url}`), "");
  }
  const { alive, dead, unverified } = report.counts;
  lines.push(
    `${alive + dead + unverified} links checked · ${alive} alive · ${dead} dead · ${unverified} unverified`,
  );
  lines.push(dead > 0 ? "FAILED: replace the dead links." : "OK: no dead links.");
  return lines.join("\n");
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const failed = (error: unknown) => {
    console.error(`content:check-urls could not run: ${(error as Error).message}`);
    process.exitCode = 2;
  };
  try {
    const { values } = parseArgs({
      options: {
        root: { type: "string", default: "content" },
        out: { type: "string", default: ".content/link-status.json" },
      },
    });
    const out = path.resolve(values.out);
    // Before any request is made. By default the results live in the compiled-content
    // folder, which only a build may create.
    if (!existsSync(path.dirname(out))) {
      const hint = values.out.startsWith(".content") ? "; run pnpm content:build first" : "";
      throw new Error(`the folder for ${values.out} does not exist${hint}`);
    }
    void checkContentLinks(path.resolve(values.root), fetch as unknown as Fetcher, new Date())
      .then((report) => {
        // The report first: it is still useful if the file cannot be written.
        console.log(formatLinkReport(report));
        process.exitCode = report.counts.dead > 0 ? 1 : 0;
        writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
      })
      .catch(failed);
  } catch (error) {
    failed(error);
  }
}

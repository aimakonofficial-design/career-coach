import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.resolve(import.meta.dirname, "../.github/workflows");
const workflows = readdirSync(dir)
  .filter((name) => name.endsWith(".yml"))
  .map((name) => ({ name, text: readFileSync(path.join(dir, name), "utf8") }));

/** The text of each job: from its two-space-indented key to the next one. */
function jobs(text: string): { id: string; body: string }[] {
  const start = text.search(/^jobs:\s*$/m);
  if (start < 0) return [];
  const lines = text.slice(start).split("\n").slice(1);
  const found: { id: string; body: string }[] = [];
  for (const line of lines) {
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) found.push({ id: key[1]!, body: "" });
    else if (found.length > 0) found[found.length - 1]!.body += `${line}\n`;
  }
  return found;
}

describe("workflows that install dependencies", () => {
  // `pnpm install` runs `prisma generate`, and prisma.config.ts refuses to load without
  // DATABASE_URL. A workflow gets no environment from another workflow, so each one must
  // provide it itself: twice a new workflow was written without it and could never run.
  it("give every job that runs pnpm install a DATABASE_URL", () => {
    const installing = workflows.flatMap(({ name, text }) => {
      const before = text.slice(0, Math.max(0, text.search(/^jobs:\s*$/m)));
      const workflowWide = /^env:\n(?: {2}.*\n)*? {2}DATABASE_URL:/m.test(before);
      return jobs(text)
        .filter((job) => /pnpm install/.test(job.body))
        .map((job) => ({
          job: `${name} › ${job.id}`,
          has: workflowWide || /^ {4}env:\n(?: {6}.*\n)*? {6}DATABASE_URL:/m.test(job.body),
        }));
    });
    // The check must be looking at something: CI alone has five such jobs.
    expect(installing.length).toBeGreaterThanOrEqual(7);
    expect(installing.filter((entry) => !entry.has).map((entry) => entry.job)).toEqual([]);
  });

  it("the check above notices a job without one", () => {
    const text = "name: x\njobs:\n  a:\n    steps:\n      - run: pnpm install\n";
    expect(jobs(text).map((job) => job.id)).toEqual(["a"]);
    expect(jobs(text)[0]!.body).toContain("pnpm install");
    expect(/^ {4}env:\n(?: {6}.*\n)*? {6}DATABASE_URL:/m.test(jobs(text)[0]!.body)).toBe(false);
  });
});

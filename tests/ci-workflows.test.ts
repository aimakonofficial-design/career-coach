import { spawnSync } from "node:child_process";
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

/** The text of every `run:` of a job: its inline value, or the block indented under it. */
function runBlocks(body: string): string[] {
  const lines = body.split("\n");
  const blocks: string[] = [];
  lines.forEach((line, index) => {
    const match = /^(\s*)(?:- )?run:\s*(.*)$/.exec(line);
    if (!match) return;
    const indent = match[1]!.length + (line.trimStart().startsWith("- ") ? 2 : 0);
    let text = `${match[2]}\n`;
    for (const next of lines.slice(index + 1)) {
      if (next.trim() !== "" && next.length - next.trimStart().length <= indent) break;
      text += `${next}\n`;
    }
    blocks.push(text);
  });
  return blocks;
}

describe("the secrets scan (issue #61)", () => {
  const ci = workflows.find(({ name }) => name === "ci.yml")!.text;
  const security = jobs(ci).find((job) => job.id === "security")!.body;
  const script = readFileSync(
    path.resolve(import.meta.dirname, "../scripts/ci/secrets-scan.sh"),
    "utf8",
  );

  it("still fetches full depth, so all of main's history is there to scan", () => {
    expect(security).toMatch(/uses: actions\/checkout@v4\n\s+with: \{ fetch-depth: 0[,}]/);
  });

  it("takes the range from the event's commit hashes through env", () => {
    expect(security).toContain("BASE_SHA: ${{ github.event.pull_request.base.sha }}");
    expect(security).toContain("HEAD_SHA: ${{ github.event.pull_request.head.sha }}");
    expect(security).toContain("PUSH_SHA: ${{ github.sha }}");
    expect(security).toContain("EVENT_NAME: ${{ github.event_name }}");
    expect(runBlocks(security).some((run) => run.includes("scripts/ci/secrets-scan.sh"))).toBe(
      true,
    );
  });

  it("puts no ${{ … }} expression inside any run line of any workflow", () => {
    const offending = workflows.flatMap(({ name, text }) =>
      jobs(text).flatMap((job) =>
        runBlocks(job.body)
          .filter((run) => run.includes("${{"))
          .map(() => `${name} › ${job.id}`),
      ),
    );
    expect(runBlocks(security).length).toBeGreaterThanOrEqual(3);
    expect(offending).toEqual([]);
  });

  it("the check above notices an expression in a run block", () => {
    const body =
      "    steps:\n      - run: |\n          echo ${{ github.head_ref }}\n      - run: ok\n";
    expect(runBlocks(body).map((run) => run.trim())).toEqual([
      "|\n          echo ${{ github.head_ref }}",
      "ok",
    ]);
  });

  it("checks the gitleaks download against a pinned checksum", () => {
    expect(security).toMatch(/GITLEAKS_SHA256: [0-9a-f]{64}\n/);
    expect(security).toContain("sha256sum -c -");
  });

  it("walks main's history and the pull request's range commit by commit, then the files", () => {
    expect(script).toContain('--log-opts="--full-history $MERGES $main"');
    expect(script).toContain('--log-opts="--full-history $MERGES $base..$head"');
    // A merge commit's own change is read too (git log -p shows none for a merge).
    expect(script).toContain('MERGES="--diff-merges=first-parent"');
    expect(script).toMatch(/run_gitleaks "the checked-out files" --no-git/);
    // Never every ref: that is what turned every pull request red (issue #61).
    expect(script).not.toMatch(/--all"|--log-opts="[^"]*--all/);
  });

  it("fails closed on an unresolved hash or an empty range", () => {
    expect(script).toContain("git rev-parse --verify --quiet");
    expect(script).toMatch(/\[ "\$main_count" -gt 0 \] \|\| fail/);
    expect(script).toMatch(/\[ "\$pr_count" -gt 0 \] \|\| fail/);
    expect(script).toContain('[ "$(git rev-parse --is-shallow-repository)" = false ] ||');
  });

  // Security review of #76 (F1): an allowlist would make the job green without anyone
  // seeing why. Adding one must be a visible change to this test, reviewed like any other.
  // Reads the repository with git, so it needs a git checkout (CI's unit job has one).
  it("has no gitleaks allowlist, ignore file or inline allow anywhere in the repository", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const files = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
    expect(files.status, files.stderr).toBe(0);
    const tracked = files.stdout.split("\0").filter((file) => file !== "");
    expect(tracked.length).toBeGreaterThan(50);
    expect(tracked.filter((file) => /(^|\/)\.gitleaks(\.toml|ignore)$/.test(file))).toEqual([]);
    const allow = spawnSync(
      "git",
      // Built from pieces so this file does not match itself.
      ["grep", "-l", "-I", "-F", ["gitleaks", "allow"].join(":")],
      { cwd: root, encoding: "utf8" },
    );
    // git grep answers 1 when nothing matches, 0 with the files that do.
    expect(allow.status, allow.stdout + allow.stderr).toBe(1);
  });
});

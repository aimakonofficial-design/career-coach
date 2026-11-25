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

/** The steps of a job, each from its `- ` line to the next one at the same indentation. */
const stepsOf = (body: string) => body.split(/\n(?= {6}- )/).slice(1);

/**
 * Follow-up 9 of #104: the fixture server's content (plan item FX1) is held to the content
 * rules in CI. The content job validates (no code execution) and builds the fixture tree on
 * every pull request; the course-code job runs its code. Empty when both steps are there and
 * neither can be skipped or allowed to fail.
 */
function fixtureContentProblems(ci: string, exec: string): string[] {
  const problems: string[] = [];
  const fixture =
    "pnpm content:validate --root tests/fixtures/content/e2e --schemas content/schemas";
  const step = (text: string, job: string, command: string) =>
    stepsOf(jobs(text).find((entry) => entry.id === job)?.body ?? "").find((entry) =>
      runBlocks(entry).some((block) => block.split("\n").some((line) => line.trim() === command)),
    );
  const content = jobs(ci).find((entry) => entry.id === "content")?.body ?? "";
  if (/^ {4}(if|needs):/m.test(content)) problems.push("ci.yml › content: made conditional");
  for (const command of [`${fixture} --no-exec`, "pnpm content:build-fixture"]) {
    const found = step(ci, "content", command);
    if (!found) problems.push(`ci.yml › content: no step runs ${command}`);
    else if (/^\s+(if|continue-on-error):/m.test(found))
      problems.push(`ci.yml › content: the step that runs ${command} is conditional or may fail`);
  }
  const execJob = jobs(exec).find((entry) => entry.id === "exec")?.body ?? "";
  if (/^ {4}(if|needs):/m.test(execJob)) problems.push("content-exec.yml › exec: made conditional");
  const run = step(exec, "exec", fixture);
  if (!run) problems.push(`content-exec.yml › exec: no step runs ${fixture}`);
  else if (/^\s+(if|continue-on-error):/m.test(run))
    problems.push("content-exec.yml › exec: the fixture's code run is conditional or may fail");
  // The caller still calls it.
  if (!/^ {4}uses: \.\/\.github\/workflows\/content-exec\.yml$/m.test(ci))
    problems.push("ci.yml does not call content-exec.yml");
  return problems;
}

describe("the fixture server's content in CI (plan item FX1)", () => {
  const ci = workflows.find(({ name }) => name === "ci.yml")!.text;
  const exec = workflows.find(({ name }) => name === "content-exec.yml")!.text;

  it("is validated and built by the content job, and its code is run by the course-code job", () => {
    expect(fixtureContentProblems(ci, exec)).toEqual([]);
  });

  const validate =
    "pnpm content:validate --root tests/fixtures/content/e2e --schemas content/schemas";
  const mutations: [string, string, string, string][] = [
    [
      "the fixture's validation dropped from the content job",
      `          ${validate} --no-exec\n`,
      "",
      `ci.yml › content: no step runs ${validate} --no-exec`,
    ],
    [
      "the fixture's build dropped from the content job",
      "          pnpm content:build-fixture\n",
      "",
      "ci.yml › content: no step runs pnpm content:build-fixture",
    ],
    [
      "the content job's fixture step made conditional",
      "      - name: Validate and build the fixture server's content (no code execution)\n",
      "      - name: Validate and build the fixture server's content (no code execution)\n        if: false\n",
      "ci.yml › content: the step that runs pnpm content:build-fixture is conditional or may fail",
    ],
  ];
  it.each(mutations)("notices %s", (_, from, to, problem) => {
    const mutated = ci.replace(from, to);
    expect(mutated).not.toBe(ci);
    expect(fixtureContentProblems(mutated, exec)).toContain(problem);
  });

  const execMutations: [string, string, string, string][] = [
    [
      "the fixture's code run dropped from content-exec.yml",
      `        run: ${validate}\n`,
      "        run: true\n",
      `content-exec.yml › exec: no step runs ${validate}`,
    ],
    [
      "the fixture's code run given --no-exec",
      `        run: ${validate}\n`,
      `        run: ${validate} --no-exec\n`,
      `content-exec.yml › exec: no step runs ${validate}`,
    ],
    [
      "the fixture's code run allowed to fail",
      "      - name: Validate the fixture server's content (runs its course code)\n",
      "      - name: Validate the fixture server's content (runs its course code)\n        continue-on-error: true\n",
      "content-exec.yml › exec: the fixture's code run is conditional or may fail",
    ],
  ];
  it.each(execMutations)("notices %s", (_, from, to, problem) => {
    const mutated = exec.replace(from, to);
    expect(mutated).not.toBe(exec);
    expect(fixtureContentProblems(ci, mutated)).toContain(problem);
  });
});

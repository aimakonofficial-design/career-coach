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

/**
 * Plan item LK1 (plan phase 2, section 6.3): the weekly link check saves its results to
 * the Actions cache from `main`; the always-on content job restores them after the build,
 * outside the workspace, copies one checked file into `.content/`, then validates. The
 * content job never saves to the cache, and no workflow that runs for a pull request saves
 * a link-status entry (the course-code job's Pyodide cache is another key, and stays).
 * Empty when all of that holds.
 */
function linkStatusProblems(ci: string, links: string, exec: string): string[] {
  const problems: string[] = [];
  const restorePath = "path: ${{ runner.temp }}/link-status";
  const content = stepsOf(jobs(ci).find((entry) => entry.id === "content")?.body ?? "");
  const runs = (step: string, command: string) =>
    runBlocks(step).some((block) => block.split("\n").some((line) => line.trim() === command));
  const at = (found: (step: string) => boolean) => content.findIndex(found);
  const build = at((step) => runs(step, "pnpm content:build"));
  const restore = at((step) => /^\s+uses: actions\/cache\/restore@v4$/m.test(step));
  const copy = at((step) =>
    runBlocks(step).some((block) => block.includes("scripts/content/link-status.ts")),
  );
  const validate = at((step) => runs(step, "pnpm content:validate --no-exec"));
  if (build < 0 || validate < 0)
    problems.push("ci.yml › content: the build or the validation is gone");
  if (restore < 0) problems.push("ci.yml › content: no restore step");
  else {
    if (!(build < restore)) problems.push("ci.yml › content: the restore comes before the build");
    if (!(restore < copy && copy < validate))
      problems.push("ci.yml › content: restore, copy and validate are not in that order");
    const step = content[restore]!;
    if (!step.includes(restorePath) || !/^\s+restore-keys: link-status-$/m.test(step))
      problems.push(
        "ci.yml › content: the restore is not from link-status- into the runner's temp",
      );
  }
  const validateStep = content[validate] ?? "";
  if (
    /^\s+continue-on-error:/m.test(validateStep) ||
    /^\s+if:(?! "!cancelled\(\)"$)/m.test(validateStep)
  )
    problems.push("ci.yml › content: the validation may be skipped or may fail");
  // Restore only: the content job never saves (actions/cache saves in its post step), and
  // no step of a pull request's workflows but a restore names a link-status- key.
  if (content.some((step) => /uses: actions\/cache(\/save)?@/.test(step)))
    problems.push("ci.yml › content: saves to the cache");
  for (const [name, text] of [
    ["ci.yml", ci],
    ["content-exec.yml", exec],
  ] as const) {
    const saving = jobs(text)
      .flatMap((job) => stepsOf(job.body))
      .filter((step) => !/^\s+uses: actions\/cache\/restore@v4$/m.test(step));
    if (saving.some((step) => /link-status-/.test(step) && /actions\/cache/.test(step)))
      problems.push(`${name} saves a link-status entry`);
  }
  if (
    /secrets\.|^\s+permissions:/m.test(jobs(ci).find((entry) => entry.id === "content")?.body ?? "")
  )
    problems.push("ci.yml › content: given secrets or permissions");
  // The weekly workflow: the same path, a new key each run, from main only, no new permission.
  if (!/^permissions:\n {2}contents: read\n {2}issues: write\n\n/m.test(links))
    problems.push("content-links.yml: its permissions changed");
  const linkSteps = stepsOf(jobs(links).find((entry) => entry.id === "check")?.body ?? "");
  const save = linkSteps.find((step) => /^\s+uses: actions\/cache\/save@v4$/m.test(step));
  const stage = linkSteps.find((step) => /^\s+id: stage$/m.test(step));
  if (!save) problems.push("content-links.yml: the link status is not saved to the cache");
  else {
    if (!save.includes(restorePath)) problems.push("content-links.yml: saved under another path");
    if (!save.includes("key: link-status-${{ github.run_id }}-${{ github.run_attempt }}"))
      problems.push("content-links.yml: not saved under a new link-status- key");
    if (!save.includes("steps.stage.outputs.staged == 'true'"))
      problems.push("content-links.yml: saved without the staging step");
  }
  if (!stage?.includes("github.ref == 'refs/heads/main'"))
    problems.push("content-links.yml: the link status may be saved from a branch other than main");
  return problems;
}

describe("the link status in CI (plan item LK1)", () => {
  const ci = workflows.find(({ name }) => name === "ci.yml")!.text;
  const links = workflows.find(({ name }) => name === "content-links.yml")!.text;
  const exec = workflows.find(({ name }) => name === "content-exec.yml")!.text;

  it("the restore step exists, comes after the build and never saves; the weekly run saves from main", () => {
    expect(linkStatusProblems(ci, links, exec)).toEqual([]);
  });

  const restoreStep = (text: string) =>
    /\n {6}- name: Restore the last link status[^\n]*\n(?: {8}.*\n)+/.exec(text)![0];
  const mutations: [string, (text: string) => string, string][] = [
    [
      "the restore moved before the build",
      (text) => {
        const step = restoreStep(text);
        return text
          .replace(step, "\n")
          .replace("\n      - name: Build content\n", `${step}      - name: Build content\n`);
      },
      "ci.yml › content: the restore comes before the build",
    ],
    [
      "the restore replaced by actions/cache, which also saves",
      (text) => text.replace("uses: actions/cache/restore@v4", "uses: actions/cache@v4"),
      "ci.yml › content: saves to the cache",
    ],
    [
      "a save step added to the content job",
      (text) =>
        text.replace(
          "uses: actions/cache/restore@v4",
          "uses: actions/cache/restore@v4\n      - uses: actions/cache/save@v4",
        ),
      "ci.yml › content: saves to the cache",
    ],
    [
      "a link-status save added to another CI job",
      (text) =>
        text.replace(
          "      # Fails below 85% on src/server",
          "      - uses: actions/cache/save@v4\n        with: { path: x, key: link-status-x }\n      # Fails below 85% on src/server",
        ),
      "ci.yml saves a link-status entry",
    ],
    [
      "the restore unpacked into the workspace",
      (text) => text.replace("path: ${{ runner.temp }}/link-status", "path: .content"),
      "ci.yml › content: the restore is not from link-status- into the runner's temp",
    ],
    [
      "the validation allowed to fail",
      (text) =>
        text.replace(
          '        if: "!cancelled()"\n        run: pnpm content:validate --no-exec\n',
          "        continue-on-error: true\n        run: pnpm content:validate --no-exec\n",
        ),
      "ci.yml › content: the validation may be skipped or may fail",
    ],
    [
      "a secret given to the content job",
      (text) =>
        text.replace(
          "restore-keys: link-status-\n",
          "restore-keys: link-status-\n        env: { T: ${{ secrets.T }} }\n",
        ),
      "ci.yml › content: given secrets or permissions",
    ],
  ];
  it.each(mutations)("notices %s", (_, change, problem) => {
    const mutated = change(ci);
    expect(mutated).not.toBe(ci);
    expect(linkStatusProblems(mutated, links, exec)).toContain(problem);
  });

  const weekly: [string, string, string, string][] = [
    [
      "a permission added to the weekly workflow",
      "  issues: write\n",
      "  issues: write\n  actions: write\n",
      "content-links.yml: its permissions changed",
    ],
    [
      "the save allowed from any branch",
      " && github.ref == 'refs/heads/main'",
      "",
      "content-links.yml: the link status may be saved from a branch other than main",
    ],
    [
      "the save dropped",
      "uses: actions/cache/save@v4",
      "uses: actions/upload-artifact@v4",
      "content-links.yml: the link status is not saved to the cache",
    ],
    [
      "a fixed key",
      "key: link-status-${{ github.run_id }}-${{ github.run_attempt }}",
      "key: link-status-latest",
      "content-links.yml: not saved under a new link-status- key",
    ],
  ];
  it.each(weekly)("notices %s", (_, from, to, problem) => {
    const mutated = links.replace(from, to);
    expect(mutated).not.toBe(links);
    expect(linkStatusProblems(ci, mutated, exec)).toContain(problem);
  });

  it("notices a save in the course-code workflow", () => {
    const mutated = exec.replace(
      "    steps:\n",
      "    steps:\n      - uses: actions/cache/save@v4\n        with: { path: x, key: link-status-x }\n",
    );
    expect(mutated).not.toBe(exec);
    expect(linkStatusProblems(ci, links, mutated)).toContain(
      "content-exec.yml saves a link-status entry",
    );
  });
});

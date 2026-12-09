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

describe("checkouts in CI (issue #129)", () => {
  // No step in ci.yml fetches, pushes or otherwise uses git credentials after its checkout,
  // and some run code from outside the lockfile (`pnpm dlx`): the job token stays off disk.
  it("leave no job token in .git/config", () => {
    const ci = workflows.find(({ name }) => name === "ci.yml")!.text;
    const checkouts = jobs(ci).flatMap(({ id, body }) =>
      body
        .split(/^(?= {6}- )/m)
        .filter((step) => step.includes("uses: actions/checkout@"))
        .map((step) => ({ id, kept: !/persist-credentials: false\b/.test(step) })),
    );
    expect(checkouts.length).toBeGreaterThanOrEqual(10);
    expect(checkouts.filter(({ kept }) => kept).map(({ id }) => id)).toEqual([]);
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
    expect(security).toContain("MAIN_SHA: ${{ github.sha }}");
    expect(security).not.toContain("PUSH_SHA");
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
 * the Actions cache from `main`; the always-on content job builds, restores them outside
 * the workspace, copies one checked file into `.content/`, then validates. Whole steps are
 * pinned, as tests/ci-skipped-tests.test.ts pins the Playwright gate's: comment and blank
 * lines aside, a step that differs in any line is a problem.
 */
const pinnedStep = (...lines: string[]) =>
  lines.map((line, i) => (i === 0 ? `      - ${line}` : `        ${line}`)).join("\n");
/** The steps of a job without comment and blank lines, each as `pinnedStep` writes one. */
const cleanSteps = (body: string) =>
  stepsOf(body).map((step) =>
    step
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"))
      .join("\n"),
  );
const linkStatusPath = "path: ${{ runner.temp }}/link-status";
/** "Content rules and build", from the build to the validation, exactly. */
const contentSteps = [
  pinnedStep("name: Build content", "id: build", "run: pnpm content:build"),
  pinnedStep(
    "name: Restore the last link status (restore only)",
    "uses: actions/cache/restore@v4",
    "continue-on-error: true",
    "with:",
    `  ${linkStatusPath}`,
    "  key: link-status-${{ github.run_id }}",
    "  restore-keys: link-status-",
  ),
  pinnedStep(
    "name: Copy the link status into the build (size cap and schema check)",
    "continue-on-error: true",
    'run: pnpm -s exec tsx scripts/content/link-status.ts "$RUNNER_TEMP/link-status/link-status.json" .content/link-status.json',
  ),
  // When everything before it passed, or when the build itself failed; at no other time.
  pinnedStep(
    "name: Validate all content (structure rules, no code execution)",
    `if: "!cancelled() && (success() || steps.build.outcome == 'failure')"`,
    "run: pnpm content:validate --no-exec",
  ),
];
/** The weekly workflow's two steps, exactly: from main only, under a new key each run. */
const weeklySteps = [
  pinnedStep(
    "name: Stage the link status for the cache",
    "id: stage",
    `if: "!cancelled() && github.ref == 'refs/heads/main'"`,
    "shell: bash",
    "run: |",
    "  if [ -f .content/link-status.json ] && [ ! -L .content/link-status.json ]; then",
    '    mkdir -p "$RUNNER_TEMP/link-status"',
    '    cp .content/link-status.json "$RUNNER_TEMP/link-status/link-status.json"',
    '    echo "staged=true" >> "$GITHUB_OUTPUT"',
    "  fi",
  ),
  pinnedStep(
    "name: Save the link status to the cache",
    `if: "!cancelled() && steps.stage.outputs.staged == 'true'"`,
    "uses: actions/cache/save@v4",
    "continue-on-error: true",
    "with:",
    `  ${linkStatusPath}`,
    "  key: link-status-${{ github.run_id }}-${{ github.run_attempt }}",
  ),
];
const usesCache = /^\s+(?:- )?uses: actions\/cache(?:\/(?:save|restore))?@/m;

/** Empty when all of the above holds. `all` is every workflow file, by name. */
function linkStatusProblems(all: Map<string, string>): string[] {
  const problems: string[] = [];
  const ci = all.get("ci.yml") ?? "";
  const links = all.get("content-links.yml") ?? "";
  const contentJob = jobs(ci).find((entry) => entry.id === "content")?.body ?? "";
  const content = cleanSteps(contentJob);
  const from = content.indexOf(contentSteps[0]!);
  if (
    from < 0 ||
    JSON.stringify(content.slice(from, from + contentSteps.length)) !== JSON.stringify(contentSteps)
  )
    problems.push(
      "ci.yml › content: the steps from the build to the validation are not the pinned ones",
    );
  // A job that hangs (a read that waits, a stalled download) must not run for six hours.
  if (!/^ {4}timeout-minutes: 15$/m.test(contentJob))
    problems.push("ci.yml › content: no timeout-minutes: 15");
  // Restore only: no other cache step in the job (actions/cache saves in its post step).
  if (content.filter((step) => usesCache.test(step)).length !== 1)
    problems.push("ci.yml › content: a cache step besides the restore");
  if (/secrets\.|^ {4}permissions:|^ {4}env:/m.test(contentJob))
    problems.push("ci.yml › content: given secrets, permissions or env");
  // The weekly workflow: its permissions as they were, the two steps exactly, one save.
  if (!/^permissions:\n {2}contents: read\n {2}issues: write\n\n/m.test(links))
    problems.push("content-links.yml: its permissions changed");
  const weekly = cleanSteps(jobs(links).find((entry) => entry.id === "check")?.body ?? "");
  const stage = weekly.indexOf(weeklySteps[0]!);
  if (stage < 0 || weekly[stage + 1] !== weeklySteps[1])
    problems.push("content-links.yml: the stage and save steps are not the pinned ones");
  if (weekly.filter((step) => usesCache.test(step)).length !== 1)
    problems.push("content-links.yml: not exactly one cache step");
  // No other step of any workflow names a link-status- key or saves one: a cache step that
  // may save must name a key that does not start with "link".
  for (const [name, text] of all) {
    for (const job of jobs(text)) {
      for (const step of cleanSteps(job.body)) {
        if (step === contentSteps[1] || step === weeklySteps[1]) continue;
        if (step.includes("link-status-"))
          problems.push(`${name} › ${job.id}: names a link-status- key`);
        else if (
          /uses: actions\/cache(?:\/save)?@/.test(step) &&
          !/^\s+key: (?!link)[A-Za-z]/m.test(step)
        )
          problems.push(`${name} › ${job.id}: a cache save whose key may be a link-status- one`);
      }
    }
  }
  return problems;
}

describe("the link status in CI (plan item LK1)", () => {
  const all = new Map(workflows.map(({ name, text }) => [name, text]));
  const ci = all.get("ci.yml")!;
  const links = all.get("content-links.yml")!;
  const exec = all.get("content-exec.yml")!;
  const pinned =
    "ci.yml › content: the steps from the build to the validation are not the pinned ones";
  const weeklyPinned = "content-links.yml: the stage and save steps are not the pinned ones";
  const withFile = (name: string, text: string) => new Map([...all, [name, text]]);

  it("the restore step exists, comes after the build and never saves; the weekly run saves from main", () => {
    expect(all.size).toBeGreaterThanOrEqual(5);
    expect(linkStatusProblems(all)).toEqual([]);
  });

  const restore = "      - name: Restore the last link status (restore only)\n";
  const ciMutations: [string, (text: string) => string, string][] = [
    [
      "the restore moved before the build",
      (text) => {
        const step = /\n {6}- name: Restore the last link status[^\n]*\n(?: {8}.*\n)+/.exec(
          text,
        )![0];
        return text
          .replace(step, "\n")
          .replace("\n      - name: Build content\n", `${step}      - name: Build content\n`);
      },
      pinned,
    ],
    [
      "the restore replaced by actions/cache, which also saves",
      (text) => text.replace("uses: actions/cache/restore@v4", "uses: actions/cache@v4"),
      pinned,
    ],
    [
      "a save step added to the content job",
      (text) =>
        text.replace(
          restore,
          `      - uses: actions/cache/save@v4\n        with: { path: x, key: x }\n${restore}`,
        ),
      "ci.yml › content: a cache step besides the restore",
    ],
    [
      "the restore unpacked into the workspace",
      (text) => text.replace("path: ${{ runner.temp }}/link-status", "path: .content"),
      pinned,
    ],
    [
      "the restore allowed to fail no more",
      (text) =>
        text.replace(
          `uses: actions/cache/restore@v4\n        continue-on-error: true\n`,
          "uses: actions/cache/restore@v4\n",
        ),
      pinned,
    ],
    [
      "the copy allowed to fail no more",
      (text) =>
        text.replace(
          "(size cap and schema check)\n        continue-on-error: true\n",
          "(size cap and schema check)\n",
        ),
      pinned,
    ],
    [
      "the copy written elsewhere",
      (text) =>
        text.replace(
          'link-status.json" .content/link-status.json',
          'link-status.json" scripts/content/validate.ts',
        ),
      pinned,
    ],
    [
      "the validation allowed to fail",
      (text) =>
        text.replace(
          "        run: pnpm content:validate --no-exec\n",
          "        continue-on-error: true\n        run: pnpm content:validate --no-exec\n",
        ),
      pinned,
    ],
    [
      "the validation run after any failure",
      (text) =>
        text.replace(
          `if: "!cancelled() && (success() || steps.build.outcome == 'failure')"`,
          `if: "!cancelled()"`,
        ),
      pinned,
    ],
    [
      "the validation's command changed",
      (text) =>
        text.replace(
          "        run: pnpm content:validate --no-exec\n",
          "        run: pnpm content:validate --no-exec || true\n",
        ),
      pinned,
    ],
    [
      "the validation given env",
      (text) =>
        text.replace(
          "        run: pnpm content:validate --no-exec\n",
          "        env: { X: y }\n        run: pnpm content:validate --no-exec\n",
        ),
      pinned,
    ],
    [
      "the validation given a shell",
      (text) =>
        text.replace(
          "        run: pnpm content:validate --no-exec\n",
          "        shell: bash\n        run: pnpm content:validate --no-exec\n",
        ),
      pinned,
    ],
    ["the build's id dropped", (text) => text.replace("        id: build\n", ""), pinned],
    [
      "the content job's timeout dropped",
      (text) => text.replace("    timeout-minutes: 15\n", ""),
      "ci.yml › content: no timeout-minutes: 15",
    ],
    [
      "a secret given to the content job",
      (text) =>
        text.replace(
          "restore-keys: link-status-\n",
          "restore-keys: link-status-\n        env: { T: ${{ secrets.T }} }\n",
        ),
      "ci.yml › content: given secrets, permissions or env",
    ],
    [
      "a link-status save added to another CI job",
      (text) =>
        text.replace(
          "      # Fails below 85% on src/server",
          "      - uses: actions/cache/save@v4\n        with: { path: x, key: link-status-x }\n      # Fails below 85% on src/server",
        ),
      "ci.yml › unit: names a link-status- key",
    ],
  ];
  it.each(ciMutations)("notices %s", (_, change, problem) => {
    const mutated = change(ci);
    expect(mutated).not.toBe(ci);
    expect(linkStatusProblems(withFile("ci.yml", mutated))).toContain(problem);
  });

  const stageIf = `if: "!cancelled() && github.ref == 'refs/heads/main'"`;
  const weeklyMutations: [string, string, string, string][] = [
    [
      "a permission added",
      "  issues: write\n",
      "  issues: write\n  actions: write\n",
      "content-links.yml: its permissions changed",
    ],
    ["the main condition dropped", stageIf, `if: "!cancelled()"`, weeklyPinned],
    [
      "the main condition moved into a comment",
      `        ${stageIf}\n`,
      `        # ${stageIf}\n`,
      weeklyPinned,
    ],
    [
      "the main condition made always true",
      stageIf,
      `if: "!cancelled() && (github.ref == 'refs/heads/main' || true)"`,
      weeklyPinned,
    ],
    [
      "the main condition widened",
      stageIf,
      `if: "!cancelled() && github.ref == 'refs/heads/main' || github.ref != ''"`,
      weeklyPinned,
    ],
    [
      "the save made unconditional",
      `        if: "!cancelled() && steps.stage.outputs.staged == 'true'"\n`,
      "",
      weeklyPinned,
    ],
    [
      "the save dropped",
      "uses: actions/cache/save@v4",
      "uses: actions/upload-artifact@v4",
      weeklyPinned,
    ],
    [
      "a fixed key",
      "key: link-status-${{ github.run_id }}-${{ github.run_attempt }}",
      "key: link-status-latest",
      weeklyPinned,
    ],
    [
      "a second save",
      "      - name: Open or update the content issue for dead links\n",
      "      - uses: actions/cache/save@v4\n        with: { path: x, key: other }\n      - name: Open or update the content issue for dead links\n",
      "content-links.yml: not exactly one cache step",
    ],
  ];
  it.each(weeklyMutations)("notices %s", (_, from, to, problem) => {
    const mutated = links.replace(from, to);
    expect(mutated).not.toBe(links);
    expect(linkStatusProblems(withFile("content-links.yml", mutated))).toContain(problem);
  });

  it.each([
    ["content-exec.yml", "content-exec.yml › exec: names a link-status- key", "key: link-status-x"],
    [
      "content-exec.yml",
      "content-exec.yml › exec: a cache save whose key may be a link-status- one",
      "key: ${{ format('link-{0}', 'status') }}-x",
    ],
  ])("notices a save in %s (%s)", (name, problem, key) => {
    const mutated = exec.replace(
      "    steps:\n",
      `    steps:\n      - uses: actions/cache/save@v4\n        with:\n          path: x\n          ${key}\n`,
    );
    expect(mutated).not.toBe(exec);
    expect(linkStatusProblems(withFile(name, mutated))).toContain(problem);
  });

  it("notices a link-status save in a workflow file it has never seen", () => {
    const extra =
      "name: x\non: [pull_request]\njobs:\n  sneak:\n    steps:\n      - uses: actions/cache@v4\n        with: { path: x, key: link-status-x }\n";
    expect(linkStatusProblems(withFile("new.yml", extra))).toContain(
      "new.yml › sneak: names a link-status- key",
    );
  });
});

/**
 * Plan item CI4 (decision 0025): CI no longer runs on a push to main; "Nightly on main" calls
 * the whole of ci.yml once a night (course code included) and a separate job, which checks
 * nothing out and can only write issues, opens the issue whose title the merge script
 * refuses on. Empty when all of that holds.
 */
const NIGHTLY_TITLE = "nightly: the full run failed on main";
function nightlyProblems(nightly: string, mergeReady: string): string[] {
  const problems: string[] = [];
  const code = (text: string) =>
    text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  const head = code(nightly.slice(0, nightly.search(/^jobs:$/m)));
  const expectedHead = [
    "name: Nightly on main",
    "on:",
    "  schedule:",
    '    - cron: "41 2 * * *"',
    "  workflow_dispatch:",
    "permissions:",
    "  contents: read",
    "concurrency:",
    "  group: content-nightly",
    "  cancel-in-progress: true",
  ];
  if (JSON.stringify(head) !== JSON.stringify(expectedHead))
    problems.push("content-nightly.yml: its name, triggers, permissions or concurrency changed");
  const all = jobs(nightly);
  if (JSON.stringify(all.map(({ id }) => id)) !== JSON.stringify(["full", "report"]))
    problems.push("content-nightly.yml: its jobs are not exactly full and report");
  const full = code(all.find(({ id }) => id === "full")?.body ?? "");
  const expectedFull = [
    "    name: Full run on main",
    "    uses: ./.github/workflows/ci.yml",
    "    permissions:",
    "      contents: read",
  ];
  if (JSON.stringify(full) !== JSON.stringify(expectedFull))
    problems.push("content-nightly.yml: full does not call ci.yml with contents: read only");
  const report = all.find(({ id }) => id === "report")?.body ?? "";
  if (!/^ {4}needs: full\n {4}if: failure\(\)\n/m.test(report))
    problems.push("content-nightly.yml: report does not run on full's failure");
  if (!/^ {4}permissions:\n {6}issues: write\n(?! {6})/m.test(report) || /contents:/.test(report))
    problems.push("content-nightly.yml: report holds more than issues: write");
  if (/uses:/.test(report))
    problems.push("content-nightly.yml: report checks out or uses an action");
  if (!report.includes(`title="${NIGHTLY_TITLE}"`))
    problems.push(
      "content-nightly.yml: report's issue title is not the one the merge script reads",
    );
  if (!mergeReady.includes(`NIGHTLY_TITLES=("${NIGHTLY_TITLE}" `))
    problems.push("merge-ready.sh: does not refuse on the nightly's issue title");
  return problems;
}

describe("the nightly full run on main (plan item CI4)", () => {
  const nightly = workflows.find(({ name }) => name === "content-nightly.yml")!.text;
  const mergeReady = readFileSync(
    path.resolve(import.meta.dirname, "../scripts/ci/merge-ready.sh"),
    "utf8",
  );

  it("calls ci.yml with contents: read, and reports a failure without checking anything out", () => {
    expect(nightlyProblems(nightly, mergeReady)).toEqual([]);
  });

  const mutations: [string, string, string, string][] = [
    [
      "the call aimed at the course-code workflow only",
      "uses: ./.github/workflows/ci.yml",
      "uses: ./.github/workflows/content-exec.yml",
      "content-nightly.yml: full does not call ci.yml with contents: read only",
    ],
    [
      "the call given write access",
      "      contents: read\n\n  report:",
      "      contents: write\n\n  report:",
      "content-nightly.yml: full does not call ci.yml with contents: read only",
    ],
    [
      "a second called job",
      "\n  report:\n",
      "\n  again:\n    uses: ./.github/workflows/content-exec.yml\n\n  report:\n",
      "content-nightly.yml: its jobs are not exactly full and report",
    ],
    [
      "the schedule removed",
      '    - cron: "41 2 * * *"\n',
      "",
      "content-nightly.yml: its name, triggers, permissions or concurrency changed",
    ],
    [
      "the workflow given write access",
      "permissions:\n  contents: read\n",
      "permissions:\n  contents: write\n",
      "content-nightly.yml: its name, triggers, permissions or concurrency changed",
    ],
    [
      "the report run always",
      "    if: failure()\n",
      "    if: always()\n",
      "content-nightly.yml: report does not run on full's failure",
    ],
    [
      "the report given contents: read",
      "      issues: write\n",
      "      issues: write\n      contents: read\n",
      "content-nightly.yml: report holds more than issues: write",
    ],
    [
      "the report checking out the repository",
      "    steps:\n",
      "    steps:\n      - uses: actions/checkout@v4\n",
      "content-nightly.yml: report checks out or uses an action",
    ],
    [
      "the issue's title changed",
      `title="${NIGHTLY_TITLE}"`,
      'title="nightly failed"',
      "content-nightly.yml: report's issue title is not the one the merge script reads",
    ],
  ];
  it.each(mutations)("notices %s", (_, from, to, problem) => {
    const mutated = nightly.replace(from, to);
    expect(mutated).not.toBe(nightly);
    expect(nightlyProblems(mutated, mergeReady)).toContain(problem);
  });

  it("notices the merge script no longer reading the title", () => {
    const mutated = mergeReady.replace(NIGHTLY_TITLE, "something else");
    expect(mutated).not.toBe(mergeReady);
    expect(nightlyProblems(nightly, mutated)).toContain(
      "merge-ready.sh: does not refuse on the nightly's issue title",
    );
  });
});

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// Plan item CI4 (decision 0025): before a squash-merge, scripts/ci/merge-ready.sh refuses
// unless the pull request is based on main and holds main's tip, its newest CI run finished
// with every job of main's ci.yml present and a success (or skipped where main's own filters
// allow it), no re-run but one of the Lighthouse job, no nightly failure issue is open and the
// latest nightly run is green and recent; after the merge it proves main's tree is the tree CI
// tested. Run here against a temporary origin and a fake `gh` that answers only the exact
// arguments it expects, so a call that loses an argument fails.
const root = path.resolve(import.meta.dirname, "..");
const script = path.join(root, "scripts/ci/merge-ready.sh");
let origin = "";
let clone = "";
let fake = "";
const sha: Record<string, string> = {};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function commitFiles(cwd: string, message: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  }
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}
/** A pull request: a commit on `from` with its files, pushed to origin as refs/pull/<n>/head. */
function pullRequest(n: number, from: string, files: Record<string, string>) {
  git(clone, "checkout", "-q", "--detach", from);
  const head = commitFiles(clone, `pr ${n}`, files);
  git(clone, "push", "-q", "origin", `${head}:refs/pull/${n}/head`);
  return head;
}

const LIGHTHOUSE = "Playwright runner (Chromium, desktop) and Lighthouse";
const PLAYWRIGHT = [
  "Playwright desktop (with the fixture server)",
  "Playwright mobile (with the fixture server)",
  LIGHTHOUSE,
  "Playwright runner (Chromium, mobile)",
  "Playwright runner (Firefox)",
  "Playwright runner (WebKit)",
];
const MIGRATIONS = "Migrations on a fresh database";
const EXEC = "Content code execution";
const ALWAYS = [
  "Typecheck, lint, format",
  "Unit tests and coverage",
  "Content rules and build",
  "What needs to run?",
  "Secrets and dependency audit",
];
const ALL = [...ALWAYS, EXEC, MIGRATIONS, ...PLAYWRIGHT];
/** Main's ci.yml, as far as the script reads it: each job's id and name. */
const ciYml = `name: CI\non:\n  pull_request:\n\njobs:\n${ALL.map(
  (name, i) => `  job-${i}:\n    name: ${name}\n    runs-on: ubuntu-latest\n`,
).join("\n")}`;
const START = "2026-12-08T10:00:00Z";
/** A run's jobs as the script reads them: "<conclusion>\t<started>\t<name>" per line. */
function jobs(over: Record<string, string | null> = {}, started: Record<string, string> = {}) {
  const all: Record<string, string | null> = Object.fromEntries(ALL.map((n) => [n, "success"]));
  Object.assign(all, over);
  return Object.entries(all)
    .filter(([, conclusion]) => conclusion !== null)
    .map(([name, conclusion]) => `${conclusion}\t${started[name] ?? START}\t${name}\n`)
    .join("");
}
const skipped = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "skipped"]));

type Call = { args: string[]; out?: string; fail?: boolean };
type Gh = {
  head?: string;
  base?: string;
  branch?: string;
  run?: string;
  jobs?: string;
  first?: string;
  issues?: string;
  oldIssues?: string;
  nightly?: string;
  fail?: string;
};
const JOBS = '.jobs[] | "\\(.conclusion)\\t\\(.startedAt)\\t\\(.name)"';
/** The calls the script may make, with their exact arguments and the fake's answers. */
function calls(pr: string, gh: Gh): Record<string, Call> {
  const head = gh.head ?? "";
  const branch = gh.branch ?? `branch-${pr}`;
  const issue = (title: string, out: string) => ({
    args: ["issue", "list", "--state", "open", "--search", `in:title "${title}"`].concat([
      "--json",
      "number",
      "--jq",
      ".[].number",
    ]),
    out,
  });
  return {
    pr: {
      args: ["pr", "view", pr, "--json", "headRefOid,baseRefName,headRefName", "--jq"].concat([
        '"\\(.headRefOid) \\(.baseRefName) \\(.headRefName)"',
      ]),
      out: `${head} ${gh.base ?? "main"} ${branch}\n`,
    },
    run: {
      args: ["run", "list", "--workflow", "ci.yml", "--commit", head, "--branch", branch]
        .concat(["--event", "pull_request", "--limit", "1", "--json"])
        .concat(["databaseId,status,attempt,headSha,headBranch", "--jq"])
        .concat(['.[] | "\\(.databaseId) \\(.status) \\(.attempt) \\(.headSha) \\(.headBranch)"']),
      out: gh.run ?? `4711 completed 1 ${head} ${branch}\n`,
    },
    jobs: { args: ["run", "view", "4711", "--json", "jobs", "--jq", JOBS], out: gh.jobs ?? jobs() },
    first: {
      args: ["run", "view", "4711", "--attempt", "1", "--json", "jobs", "--jq", JOBS],
      out: gh.first ?? jobs(),
    },
    issues: issue("nightly: the full run failed on main", gh.issues ?? ""),
    oldIssues: issue("content: nightly code execution failed on main", gh.oldIssues ?? ""),
    nightly: {
      args: ["run", "list", "--workflow", "content-nightly.yml", "--branch", "main"]
        .concat(["--status", "completed", "--limit", "1", "--json"])
        .concat(["databaseId,conclusion,createdAt", "--jq"])
        .concat([
          '.[] | "\\(.databaseId) \\(.conclusion) \\(now - (.createdAt | fromdateiso8601) | floor)"',
        ]),
      out: gh.nightly ?? "900 success 3600\n",
    },
  };
}

function ready(args: string[], gh: Gh = {}, env: Record<string, string> = {}) {
  const all = calls(args[0] ?? "", gh);
  if (gh.fail) all[gh.fail]!.fail = true;
  writeFileSync(path.join(fake, "state.json"), JSON.stringify(Object.values(all)));
  writeFileSync(path.join(fake, "calls"), "");
  const result = spawnSync("bash", [script, ...args], {
    cwd: clone,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${path.join(fake, "bin")}:${process.env.PATH}`,
      FAKE_GH: fake,
      NIGHTLY_WAIVER: "",
      ...env,
    },
  });
  return { status: result.status, out: result.stdout + result.stderr };
}

beforeAll(() => {
  const work = mkdtempSync(path.join(tmpdir(), "merge-ready-"));
  origin = path.join(work, "origin.git");
  clone = path.join(work, "clone");
  fake = path.join(work, "fake");
  mkdirSync(path.join(fake, "bin"), { recursive: true });
  const gh = path.join(fake, "bin", "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env node",
      'const fs = require("node:fs");',
      "const dir = process.env.FAKE_GH;",
      "const args = process.argv.slice(2);",
      'fs.appendFileSync(dir + "/calls", JSON.stringify(args) + "\\n");',
      'for (const call of JSON.parse(fs.readFileSync(dir + "/state.json", "utf8"))) {',
      "  if (JSON.stringify(call.args) !== JSON.stringify(args)) continue;",
      '  if (call.fail) { process.stderr.write("gh: HTTP 502\\n"); process.exit(1); }',
      "  process.stdout.write(call.out); process.exit(0);",
      "}",
      'process.stderr.write("fake gh: unexpected call " + JSON.stringify(args) + "\\n");',
      "process.exit(2);",
      "",
    ].join("\n"),
  );
  chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, clone]);
  for (const [key, value] of [
    ["user.email", "ci@example.test"],
    ["user.name", "ci"],
    ["commit.gpgsign", "false"],
  ])
    git(clone, "config", key!, value!);
  git(clone, "checkout", "-q", "-b", "main");
  // main holds the filters and the job list the script reads from main.
  mkdirSync(path.join(clone, "scripts/ci"), { recursive: true });
  for (const name of ["docs-only.sh", "content-exec-needed.sh"])
    copyFileSync(path.join(root, "scripts/ci", name), path.join(clone, "scripts/ci", name));
  sha.start = commitFiles(clone, "start", {
    "src/x.ts": "x\n",
    "docs/a.md": "a\n",
    ".github/workflows/ci.yml": ciYml,
  });
  sha.main = commitFiles(clone, "main moves on", { "src/y.ts": "y\n" });
  git(clone, "push", "-q", "origin", "main");
  sha.behind = pullRequest(1, sha.start!, { "src/x.ts": "changed\n" });
  sha.code = pullRequest(2, sha.main!, { "src/x.ts": "changed\n" });
  sha.docs = pullRequest(3, sha.main!, { "docs/a.md": "changed\n" });
  // A pull request that edits its own copy of the filter to call itself docs only.
  sha.sneaky = pullRequest(4, sha.main!, {
    "src/x.ts": "changed\n",
    "scripts/ci/docs-only.sh": "#!/usr/bin/env bash\necho true\n",
  });
  sha.content = pullRequest(5, sha.main!, { "content/c/lesson.json": "{}\n" });
});

describe("merge-ready.sh before a merge", () => {
  it("passes a pull request that holds main's tip and is green, and prints the merge command", () => {
    const { status, out } = ready(["2"], { head: sha.code });
    expect(status, out).toBe(0);
    expect(out).toContain(`gh pr merge 2 --squash --match-head-commit ${sha.code}`);
    expect(out).toContain(`merge-ready.sh | bash -s -- --after ${sha.code} ${sha.main}`);
    expect(out).not.toContain("WARNING");
    // Every call it made was one the fake expected, in this order.
    const made = readFileSync(path.join(fake, "calls"), "utf8").trim().split("\n");
    expect(made.map((line) => (JSON.parse(line) as string[]).slice(0, 2).join(" "))).toEqual([
      "pr view",
      "run list",
      "run view",
      "issue list",
      "issue list",
      "run list",
    ]);
  });

  it("refuses a pull request that does not hold main's tip", () => {
    const { status, out } = ready(["1"], { head: sha.behind });
    expect(status).toBe(1);
    expect(out).toContain(`main's tip ${sha.main} is not merged into ${sha.behind}`);
  });

  it("fetches main by name: a stale origin/main and an odd fetch setting do not let it pass", () => {
    const refspec = git(clone, "config", "remote.origin.fetch");
    git(clone, "update-ref", "refs/remotes/origin/main", sha.start!);
    git(clone, "config", "remote.origin.fetch", "+refs/heads/none:refs/remotes/origin/none");
    try {
      const { status, out } = ready(["1"], { head: sha.behind });
      expect(status).toBe(1);
      expect(out).toContain(`main's tip ${sha.main} is not merged`);
    } finally {
      git(clone, "config", "remote.origin.fetch", refspec);
    }
  });

  it.each([
    ["a failed job", { jobs: jobs({ "Unit tests and coverage": "failure" }) }, "failure"],
    ["a cancelled job", { jobs: jobs({ "Playwright runner (WebKit)": "cancelled" }) }, "cancelled"],
    ["no run at all", { run: "" }, "no CI run"],
    ["a run with no jobs", { jobs: "" }, "no jobs"],
    [
      "a skipped Playwright job on a change that is not docs only",
      { jobs: jobs(skipped("Playwright runner (Firefox)")) },
      "Playwright runner (Firefox)",
    ],
    [
      "a skipped migrations job on a change that is not docs only",
      { jobs: jobs(skipped(MIGRATIONS)) },
      MIGRATIONS,
    ],
    ["a skipped unit job", { jobs: jobs(skipped("Unit tests and coverage")) }, "Unit tests"],
    [
      "a job of main's ci.yml missing from the run",
      { jobs: jobs({ "Playwright runner (WebKit)": null }) },
      'no job "Playwright runner (WebKit)"',
    ],
    [
      "a run listing one successful job",
      { jobs: "success\t2026-12-08T10:00:00Z\tTypecheck, lint, format\n" },
      "has no job",
    ],
    [
      "a Playwright job renamed into the course-code job's skip and skipped",
      { jobs: jobs({ "Playwright runner (WebKit)": null, [`${EXEC} / webkit`]: "skipped" }) },
      'no job "Playwright runner (WebKit)"',
    ],
    [
      "a skipped job named like the course-code job's called job",
      { jobs: jobs({ [`${EXEC} / webkit`]: "skipped" }) },
      `"${EXEC} / webkit" is skipped`,
    ],
    ["the nightly's failure issue open", { issues: "17\n" }, "#17"],
    ["the issue under its title before CI4", { oldIssues: "9\n" }, "#9"],
    ["the latest nightly run failed", { nightly: "900 failure 3600\n" }, "hard stop"],
  ])("refuses %s", (_, gh, said) => {
    const { status, out } = ready(["2"], { head: sha.code, ...gh });
    expect(status, out).toBe(1);
    expect(out).toContain("NOT READY");
    expect(out).toContain(said);
  });

  it.each([
    ["a run still going", "in_progress 1", "not finished"],
    ["a third attempt", "completed 3", "at most one re-run"],
  ])("refuses %s", (_, middle, said) => {
    const { status, out } = ready(["2"], {
      head: sha.code,
      run: `4711 ${middle} ${sha.code} branch-2\n`,
    });
    expect(status, out).toBe(1);
    expect(out).toContain(said);
  });

  it("refuses a pull request not based on main", () => {
    const { status, out } = ready(["2"], { head: sha.code, base: "release" });
    expect(status).toBe(1);
    expect(out).toContain("not main");
  });

  it.each([
    ["another head", () => `4711 completed 1 ${sha.docs} branch-2\n`],
    ["another branch", () => `4711 completed 1 ${sha.code} branch-3\n`],
  ])("refuses a run of %s (not this pull request's)", (_, run) => {
    const { status, out } = ready(["2"], { head: sha.code, run: run() });
    expect(status).toBe(1);
    expect(out).toContain("is not #2's");
  });

  it("refuses when origin's head of the pull request is not the head gh gave", () => {
    const { status, out } = ready(["2"], { head: sha.docs });
    expect(status).toBe(1);
    expect(out).toContain("pushed since");
  });

  it.each(["pr", "run", "jobs", "issues", "oldIssues", "nightly"])(
    "says NOT READY, with the reason, when gh fails at %s",
    (fail) => {
      const { status, out } = ready(["2"], { head: sha.code, fail });
      expect(status).toBe(1);
      expect(out).toMatch(/NOT READY: (gh could not|could not)/);
    },
  );

  describe("re-runs", () => {
    const later = (name: string) => ({ [name]: "2026-12-08T11:00:00Z" });
    it("accepts one re-run of the Lighthouse job alone and reports the first result", () => {
      const { status, out } = ready(["2"], {
        head: sha.code,
        run: `4711 completed 2 ${sha.code} branch-2\n`,
        first: jobs({ [LIGHTHOUSE]: "failure" }),
        jobs: jobs({}, later(LIGHTHOUSE)),
      });
      expect(status, out).toBe(0);
      expect(out).toContain(`RE-RUN: "${LIGHTHOUSE}" was failure on the first attempt`);
    });

    it.each([
      ["another job", { ...later("Playwright runner (WebKit)") }],
      ["the Lighthouse job and another", { ...later(LIGHTHOUSE), ...later(MIGRATIONS) }],
      ["nothing that can be told", {}],
    ])("refuses a re-run of %s", (_, started) => {
      const { status, out } = ready(["2"], {
        head: sha.code,
        run: `4711 completed 2 ${sha.code} branch-2\n`,
        first: jobs({ [LIGHTHOUSE]: "failure" }),
        jobs: jobs({}, started),
      });
      expect(status, out).toBe(1);
      expect(out).toContain("was re-run, and not only");
    });

    it("says NOT READY when gh cannot read the first attempt", () => {
      const { status, out } = ready(["2"], {
        head: sha.code,
        run: `4711 completed 2 ${sha.code} branch-2\n`,
        fail: "first",
      });
      expect(status).toBe(1);
      expect(out).toContain("NOT READY: gh could not read the first attempt");
    });
  });

  describe("the nightly run on main", () => {
    it.each([
      ["none has finished", ""],
      ["the latest is older than 36 hours", `900 success ${37 * 3600}\n`],
    ])("refuses when %s, naming the owner's waiver", (_, nightly) => {
      const { status, out } = ready(["2"], { head: sha.code, nightly });
      expect(status).toBe(1);
      expect(out).toContain("NIGHTLY_WAIVER");
    });

    it("passes a stale nightly only with the owner's waiver, and says so loudly", () => {
      const { status, out } = ready(
        ["2"],
        { head: sha.code, nightly: "" },
        { NIGHTLY_WAIVER: "owner, 2026-12-09: merge #2 before the first nightly" },
      );
      expect(status, out).toBe(0);
      expect(out).toContain("WAIVED BY THE OWNER");
      expect(out).toContain("owner, 2026-12-09");
    });

    it("does not waive a failed nightly", () => {
      const { status } = ready(
        ["2"],
        { head: sha.code, nightly: "900 failure 3600\n" },
        { NIGHTLY_WAIVER: "anything" },
      );
      expect(status).toBe(1);
    });
  });

  it("accepts the skipped course-code job when the change does not need it, not otherwise", () => {
    expect(ready(["2"], { head: sha.code, jobs: jobs(skipped(EXEC)) }).status).toBe(0);
    const content = ready(["5"], { head: sha.content, jobs: jobs(skipped(EXEC)) });
    expect(content.status).toBe(1);
    expect(content.out).toContain(EXEC);
  });

  it("accepts the course-code job by its called job's name", () => {
    const ran = jobs({
      [EXEC]: null,
      [`${EXEC} / Content validation (runs course code)`]: "success",
    });
    expect(ready(["5"], { head: sha.content, jobs: ran }).status).toBe(0);
  });

  it("accepts the skipped Playwright and migrations jobs on a docs-only change", () => {
    const all = skipped(...PLAYWRIGHT, MIGRATIONS, EXEC);
    const { status, out } = ready(["3"], { head: sha.docs, jobs: jobs(all) });
    expect(status, out).toBe(0);
  });

  it("judges docs only with main's copy of the filter, not the pull request's, and warns", () => {
    const all = skipped(...PLAYWRIGHT, MIGRATIONS);
    const { status, out } = ready(["4"], { head: sha.sneaky, jobs: jobs(all) });
    expect(status).toBe(1);
    expect(out).toContain("is skipped (docs only: false");
    expect(out).toContain("WARNING: #4 changes CI itself");
    expect(out).toContain("  scripts/ci/docs-only.sh");
  });

  it.each([["abc"], ["0"], ["2; rm -rf /"], [""]])("refuses the argument %j", (arg) => {
    const { status, out } = ready([arg], { head: sha.code });
    expect(status).toBe(1);
    expect(out).toContain("usage");
  });

  it("refuses a head hash from gh that is not a full hash", () => {
    const { status, out } = ready(["2"], { head: "main" });
    expect(status).toBe(1);
    expect(out).toContain("not a full commit hash");
  });
});

describe("merge-ready.sh --after a merge", () => {
  /** Puts on origin's main a squash commit of `tree`'s tree with `parent` as its parent. */
  function squash(parent: string, tree: string) {
    const commit = git(clone, "commit-tree", `${tree}^{tree}`, "-p", parent, "-m", "squash");
    git(clone, "push", "-q", "-f", "origin", `${commit}:refs/heads/main`);
    return commit;
  }

  it("passes when main's new commit has the tip seen as parent and the tested tree", () => {
    squash(sha.main!, sha.code!);
    const { status, out } = ready(["--after", sha.code!, sha.main!]);
    expect(status, out).toBe(0);
    expect(out).toContain("Merged as tested");
  });

  it("is a hard stop when the tree differs", () => {
    squash(sha.main!, sha.docs!);
    const { status, out } = ready(["--after", sha.code!, sha.main!]);
    expect(status).toBe(1);
    expect(out).toContain("HARD STOP");
    expect(out).toContain(sha.code);
  });

  it("is a hard stop when the parent differs", () => {
    squash(sha.start!, sha.code!);
    const { status, out } = ready(["--after", sha.code!, sha.main!]);
    expect(status).toBe(1);
    expect(out).toContain("HARD STOP");
    expect(out).toContain(sha.main);
  });

  it.each([[["--after", "abc", "def"]], [["--after"]]])("refuses %j", (args) => {
    const { status, out } = ready(args);
    expect(status).toBe(1);
    expect(out).toContain("not a full commit hash");
  });
});

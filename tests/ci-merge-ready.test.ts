import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// Plan item CI4 (decision 0025): before a squash-merge, scripts/ci/merge-ready.sh refuses
// unless main's tip is in the pull request's head, the newest CI run of that head finished
// with every job a success (or skipped where main's own filters allow it), and no nightly
// failure issue is open; after the merge it proves main's tree is the tree CI tested. Run
// here against a temporary origin and a fake `gh` that answers from files.
const root = path.resolve(import.meta.dirname, "..");
const script = path.join(root, "scripts/ci/merge-ready.sh");
let work = "";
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

/** A pull request: a branch from `from`, its files, pushed to origin as refs/pull/<n>/head. */
function pullRequest(n: number, from: string, files: Record<string, string>) {
  git(clone, "checkout", "-q", "--detach", from);
  const head = commitFiles(clone, `pr ${n}`, files);
  git(clone, "push", "-q", "origin", `${head}:refs/pull/${n}/head`);
  return head;
}

const PLAYWRIGHT = [
  "Playwright desktop (with the fixture server)",
  "Playwright mobile (with the fixture server)",
  "Playwright runner (Chromium, desktop) and Lighthouse",
  "Playwright runner (Chromium, mobile)",
  "Playwright runner (Firefox)",
  "Playwright runner (WebKit)",
];
const ALWAYS = [
  "Typecheck, lint, format",
  "Unit tests and coverage",
  "Content rules and build",
  "What needs to run?",
  "Secrets and dependency audit",
];
/** The jobs of a run as the script reads them: "<conclusion>\t<name>" per line. */
function jobs(over: Record<string, string> = {}) {
  const all: Record<string, string> = {};
  for (const name of [
    ...ALWAYS,
    ...PLAYWRIGHT,
    "Migrations on a fresh database",
    "Content code execution",
  ])
    all[name] = "success";
  Object.assign(all, over);
  return `${Object.entries(all)
    .map(([name, conclusion]) => `${conclusion}\t${name}`)
    .join("\n")}\n`;
}
const skipped = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "skipped"]));

function ready(
  args: string[],
  gh: { head?: string; run?: string; jobs?: string; issues?: string } = {},
) {
  writeFileSync(path.join(fake, "head"), `${gh.head ?? ""}\n`);
  writeFileSync(path.join(fake, "run"), gh.run ?? "4711 completed\n");
  writeFileSync(path.join(fake, "jobs"), gh.jobs ?? jobs());
  writeFileSync(path.join(fake, "issues"), gh.issues ?? "");
  const result = spawnSync("bash", [script, ...args], {
    cwd: clone,
    encoding: "utf8",
    env: {
      PATH: `${path.join(fake, "bin")}:${process.env.PATH}`,
      HOME: process.env.HOME,
      FAKE_GH: fake,
    },
  });
  return { status: result.status, out: result.stdout + result.stderr };
}

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "merge-ready-"));
  origin = path.join(work, "origin.git");
  clone = path.join(work, "clone");
  fake = path.join(work, "fake");
  mkdirSync(path.join(fake, "bin"), { recursive: true });
  const gh = path.join(fake, "bin", "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env bash",
      'echo "$*" >> "$FAKE_GH/calls"',
      'case "$1 $2" in',
      '  "pr view") cat "$FAKE_GH/head" ;;',
      '  "run list") cat "$FAKE_GH/run" ;;',
      '  "run view") cat "$FAKE_GH/jobs" ;;',
      '  "issue list") [ ! -e "$FAKE_GH/issues-fail" ] || exit 1; cat "$FAKE_GH/issues" ;;',
      '  *) echo "fake gh: $*" >&2; exit 2 ;;',
      "esac",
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
  // main holds the filters the script reads from main.
  for (const name of ["docs-only.sh", "content-exec-needed.sh"]) {
    mkdirSync(path.join(clone, "scripts/ci"), { recursive: true });
    copyFileSync(path.join(root, "scripts/ci", name), path.join(clone, "scripts/ci", name));
  }
  sha.start = commitFiles(clone, "start", { "src/x.ts": "x\n", "docs/a.md": "a\n" });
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
    expect(out).toContain(`scripts/ci/merge-ready.sh --after ${sha.code} ${sha.main}`);
  });

  it("refuses a pull request that does not hold main's tip", () => {
    const { status, out } = ready(["1"], { head: sha.behind });
    expect(status).toBe(1);
    expect(out).toContain(`main's tip ${sha.main} is not merged into ${sha.behind}`);
  });

  it.each([
    ["a failed job", { jobs: jobs({ "Unit tests and coverage": "failure" }) }, "failure"],
    ["a cancelled job", { jobs: jobs({ "Playwright runner (WebKit)": "cancelled" }) }, "cancelled"],
    ["a run still going", { run: "4711 in_progress\n" }, "not finished"],
    ["no run at all", { run: "" }, "no CI run"],
    ["a run with no jobs", { jobs: "" }, "no jobs"],
    [
      "a skipped Playwright job on a change that is not docs only",
      { jobs: jobs(skipped("Playwright runner (Firefox)")) },
      "Playwright runner (Firefox)",
    ],
    [
      "a skipped migrations job on a change that is not docs only",
      { jobs: jobs(skipped("Migrations on a fresh database")) },
      "Migrations on a fresh database",
    ],
    ["a skipped unit job", { jobs: jobs(skipped("Unit tests and coverage")) }, "Unit tests"],
    [
      "the nightly's failure issue open",
      { issues: "nightly: the full run failed on main\n" },
      "nightly",
    ],
  ])("refuses %s", (_, gh, said) => {
    const { status, out } = ready(["2"], { head: sha.code, ...gh });
    expect(status, out).toBe(1);
    expect(out).toContain("NOT READY");
    expect(out).toContain(said);
  });

  it("accepts the skipped course-code job when the change does not need it, not otherwise", () => {
    expect(
      ready(["2"], { head: sha.code, jobs: jobs(skipped("Content code execution")) }).status,
    ).toBe(0);
    const content = ready(["5"], {
      head: sha.content,
      jobs: jobs(skipped("Content code execution")),
    });
    expect(content.status).toBe(1);
    expect(content.out).toContain("Content code execution");
  });

  it("accepts the skipped Playwright and migrations jobs on a docs-only change", () => {
    const all = skipped(...PLAYWRIGHT, "Migrations on a fresh database", "Content code execution");
    const { status, out } = ready(["3"], { head: sha.docs, jobs: jobs(all) });
    expect(status, out).toBe(0);
  });

  it("judges docs only with main's copy of the filter, not the pull request's", () => {
    const all = skipped(...PLAYWRIGHT, "Migrations on a fresh database");
    const { status, out } = ready(["4"], { head: sha.sneaky, jobs: jobs(all) });
    expect(status).toBe(1);
    expect(out).toContain("Playwright");
  });

  it("refuses when gh cannot list the issues, instead of reading that as none", () => {
    writeFileSync(path.join(fake, "issues-fail"), "");
    try {
      const { status } = ready(["2"], { head: sha.code });
      expect(status).not.toBe(0);
    } finally {
      rmSync(path.join(fake, "issues-fail"));
    }
  });

  it("an issue whose title only contains the nightly's does not block", () => {
    const { status } = ready(["2"], {
      head: sha.code,
      issues: "Re: nightly: the full run failed on main (closed elsewhere)\n",
    });
    expect(status).toBe(0);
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

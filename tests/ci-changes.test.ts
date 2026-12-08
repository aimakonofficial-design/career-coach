import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// Plan item CI4 (decision 0025): the CI job "What needs to run?" decides, from `git diff`
// against the base as merged, whether course code runs (`exec`) and whether every job runs
// (`full`). Whenever it cannot tell, both are "true". Run here in temporary repositories,
// laid out as actions/checkout leaves a pull request: HEAD is the test merge commit.
const script = path.resolve(import.meta.dirname, "../scripts/ci/changes.sh");
let repo = "";
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const sha: Record<string, string> = {};

function write(file: string, text = `${file}\n`) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
}
function commit(message: string, ...files: string[]): string {
  for (const file of files) write(file);
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", message);
  return git("rev-parse", "HEAD");
}
/** The test merge commit of `branch` into `into`, checked out detached, as for a pull request. */
function mergeOf(into: string, branch: string): string {
  git("checkout", "-q", "--detach", into);
  git("merge", "-q", "--no-ff", "--no-edit", branch);
  return git("rev-parse", "HEAD");
}

function decide(env: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "changes-out-"));
  const output = path.join(dir, "output");
  writeFileSync(output, "");
  const result = spawnSync("bash", [script], {
    cwd: repo,
    encoding: "utf8",
    // Nothing from the parent's environment decides the answer.
    env: { ...process.env, EVENT_NAME: "", BASE: "", GITHUB_OUTPUT: output, ...env },
  });
  expect(result.status, result.stderr).toBe(0);
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=") as [string, string]),
  );
  return { outputs, log: result.stdout };
}

beforeAll(() => {
  repo = mkdtempSync(path.join(tmpdir(), "changes-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "ci@example.test");
  git("config", "user.name", "ci");
  git("config", "commit.gpgsign", "false");
  sha.base = commit("base", "src/x.ts", "docs/a.md", "content/c/lesson.md");
  // main moves on after the pull requests were opened: base.sha stays at `base`.
  sha.mainTip = commit("main moves on", "src/newer.ts");
  for (const [name, change] of [
    ["docs", () => write("docs/a.md", "changed\n")],
    ["content-md", () => write("content/c/lesson.md", "changed\n")],
    ["code", () => write("src/x.ts", "changed\n")],
    ["rename", () => git("mv", "src/x.ts", "src/x.md")],
    ["lock", () => write("pnpm-lock.yaml", "changed\n")],
  ] as const) {
    git("checkout", "-q", "-b", name, sha.base!);
    change();
    git("add", "-A");
    git("commit", "-q", "-m", name);
    sha[name] = mergeOf(sha.mainTip!, name);
  }
  // A commit with no history in common with anything here: a comparison with it fails.
  git("checkout", "-q", "--orphan", "unrelated");
  git("rm", "-q", "-rf", ".");
  sha.unrelated = commit("unrelated", "other.txt");
  git("checkout", "-q", "--detach", sha.docs!);
});

const pr = (base = sha.base!) => ({ EVENT_NAME: "pull_request", BASE: base });
const run = (at: string, env: Record<string, string>) => {
  git("checkout", "-q", "--detach", at);
  return decide(env).outputs;
};

describe("what needs to run", () => {
  it("a pull request that changes only docs: neither course code nor the full run", () => {
    expect(run(sha.docs!, pr())).toEqual({ exec: "false", full: "false" });
  });

  it("compares with the base as merged, not the older base.sha: main's newer commits are not the pull request's", () => {
    // src/newer.ts is on main only; against base.sha it would count as changed.
    expect(git("diff", "--name-only", `${sha.base}...${sha.mainTip}`)).toBe("src/newer.ts");
    expect(run(sha.docs!, pr())).toEqual({ exec: "false", full: "false" });
  });

  it("without a merge commit it compares with base.sha", () => {
    const docsBranchTip = git("rev-parse", "docs");
    expect(run(docsBranchTip, pr())).toEqual({ exec: "false", full: "false" });
    // From mainTip's own history: base.sha..mainTip holds a code change.
    expect(run(sha.mainTip!, pr())).toEqual({ exec: "false", full: "true" });
  });

  it.each([
    ["markdown under content/", "content-md", { exec: "true", full: "true" }],
    ["code", "code", { exec: "false", full: "true" }],
    ["a rename of x.ts to x.md (both names count)", "rename", { exec: "false", full: "true" }],
    ["the lock file", "lock", { exec: "true", full: "true" }],
  ])("%s", (_, name, expected) => {
    expect(run(sha[name]!, pr())).toEqual(expected);
  });

  it.each([
    ["no base", () => pr(""), "No base commit"],
    ["a base that does not resolve", () => pr("0".repeat(40)), "No base commit"],
    [
      "a base with no history in common (the comparison fails)",
      () => pr(sha.unrelated!),
      "Could not compare",
    ],
  ])("runs everything with %s", (_, env, said) => {
    // On a branch tip, so the merge commit's first parent does not replace the base.
    const { outputs, log } = (() => {
      git("checkout", "-q", "--detach", git("rev-parse", "docs"));
      return decide(env());
    })();
    expect(outputs).toEqual({ exec: "true", full: "true" });
    expect(log).toContain(said);
  });

  it.each(["schedule", "workflow_dispatch", "push", ""])(
    "runs everything on the event %j (the nightly full run)",
    (event) => {
      expect(run(sha.docs!, { EVENT_NAME: event, BASE: sha.base! })).toEqual({
        exec: "true",
        full: "true",
      });
    },
  );

  it("refuses to run without GITHUB_OUTPUT", () => {
    git("checkout", "-q", "--detach", sha.docs!);
    const result = spawnSync("bash", [script], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, GITHUB_OUTPUT: "", ...pr() },
    });
    expect(result.status).not.toBe(0);
  });
});

import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs scripts/ci/secrets-scan.sh against a small repository with a stub in place of
// gitleaks. The stub records how it was called and reads history the way gitleaks does
// (`git log -p -U0 <log opts>`, the options split on spaces), flagging an added line that
// holds MARKER. What the real gitleaks finds is shown in the pull requests of issue #61.
const script = path.resolve(import.meta.dirname, "../scripts/ci/secrets-scan.sh");
const MARKER = "STUB-FLAGGED-MARKER";
let dir: string;
let repo: string;
let stub: string;
let calls: string;
const sha: Record<string, string> = {};

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
};

function gitIn(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}
const git = (...args: string[]) => gitIn(repo, ...args);

function commit(file: string, text = `${file}\n`): string {
  writeFileSync(path.join(repo, file), text);
  git("add", file);
  git("commit", "-q", "-m", file);
  return git("rev-parse", "HEAD");
}

function scan(env: Record<string, string>, stubBehaviour = "", cwd = repo) {
  writeFileSync(calls, "");
  const result = spawnSync("bash", [script], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      // Nothing from the parent's environment decides what is scanned.
      EVENT_NAME: "",
      BASE_SHA: "",
      HEAD_SHA: "",
      MAIN_SHA: "",
      GITLEAKS: stub,
      STUB: stubBehaviour,
      ...env,
    },
  });
  const invocations = readFileSync(calls, "utf8").split("\n").filter(Boolean);
  return { status: result.status, out: result.stdout + result.stderr, invocations };
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "secrets-scan-"));
  repo = path.join(dir, "repo");
  calls = path.join(dir, "calls");
  stub = path.join(dir, "gitleaks");
  writeFileSync(
    stub,
    [
      "#!/usr/bin/env bash",
      `printf '%s\\n' "$*" >> "${calls}"`,
      'code=1; opts=""; nogit=0; prev=""',
      'for a in "$@"; do',
      '  case "$a" in --log-opts=*) opts="${a#--log-opts=}" ;; --no-git) nogit=1 ;; esac',
      '  [ "$prev" = --exit-code ] && code="$a"; prev="$a"',
      "done",
      'case "$STUB" in',
      '  error) echo "1:00PM ERR failed to scan Git repository"; exit 0 ;;',
      '  fatal) echo "1:00PM FTL could not start"; exit 1 ;;',
      // Dies without an ERR or FTL line: only the exit code shows it.
      '  missing) echo "gitleaks: command not found"; exit 127 ;;',
      '  panic) echo "panic: runtime error"; exit 2 ;;',
      '  nogit-missing) [ "$nogit" = 1 ] && { echo "killed"; exit 137; } ;;',
      "esac",
      'if [ "$nogit" = 1 ]; then',
      `  grep -rq --exclude-dir=.git ${MARKER} . && { echo "1:00PM WRN leaks found: 1"; exit "$code"; }`,
      "else",
      `  git log -p -U0 $opts | grep -q '^+.*${MARKER}' && { echo "1:00PM WRN leaks found: 1"; exit "$code"; }`,
      "fi",
      'echo "1:00PM INF no leaks found"',
    ].join("\n"),
  );
  chmodSync(stub, 0o755);
  const init = spawnSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8" });
  expect(init.status, init.stderr).toBe(0);
  sha.m1 = commit("m1");
  sha.m2 = commit("m2");
  // A marker on a branch no pull request here contains.
  git("checkout", "-q", "-b", "other");
  sha.other = commit("other", `${MARKER}\n`);
  // A clean pull request.
  git("checkout", "-q", "main");
  git("checkout", "-q", "-b", "pr");
  commit("p1");
  sha.head = commit("p2");
  // A pull request that adds the marker and removes it in a later commit.
  git("checkout", "-q", "-b", "pr-removed", "main");
  commit("r1", `${MARKER}\n`);
  sha.removed = commit("r1", "clean\n");
  // A pull request in which only a merge commit brings the marker in; the next commit
  // removes it. Branched from m1, it merges main (m2) in.
  git("checkout", "-q", "-b", "pr-merge", sha.m1);
  commit("q1");
  git("merge", "-q", "--no-commit", "main");
  writeFileSync(path.join(repo, "evil"), `${MARKER}\n`);
  git("add", "evil");
  git("commit", "-q", "-m", "merge main");
  git("rm", "-q", "evil");
  git("commit", "-q", "-m", "remove");
  sha.merge = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  git("update-ref", "refs/remotes/origin/main", sha.m2);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const pr = (head = sha.head!) => ({
  EVENT_NAME: "pull_request",
  BASE_SHA: sha.m2!,
  HEAD_SHA: head,
});
const common = "detect --source . --redact --verbose --no-color --exit-code 42";
const history = "--log-opts=--full-history --diff-merges=first-parent";

describe("the secrets scan script", () => {
  it("on a pull request scans main's history, the pull request's commits and the files", () => {
    const { status, out, invocations } = scan(pr());
    expect(status, out).toBe(0);
    expect(invocations).toEqual([
      `${common} ${history} ${sha.m2}`,
      `${common} ${history} ${sha.m2}..${sha.head}`,
      `${common} --no-git`,
    ]);
    expect(out).toContain(`main (${sha.m2}): 2 commits (0 merges)`);
    expect(out).toContain(`Pull request (${sha.m2}..${sha.head}): 2 commits (0 merges)`);
    expect(out).toMatch(/Not in either history: \d+ commits/);
    expect(out).toContain("No value found.");
  });

  it("does not scan a marker that is only on another branch", () => {
    const { status, out, invocations } = scan(pr());
    expect(status, out).toBe(0);
    expect(invocations.join("\n")).not.toContain(sha.other);
  });

  it("finds a marker that a later commit of the pull request removes", () => {
    const { status, out } = scan(pr(sha.removed));
    expect(status).not.toBe(0);
    expect(out).toContain("gitleaks found a value in: the pull request's commits.");
    expect(out).toContain("FOUND:");
    expect(out).not.toContain("SCANNER ERROR");
  });

  it("finds a marker that only a merge commit brings in, removed by the next commit", () => {
    const { status, out } = scan(pr(sha.merge));
    expect(out).toContain("(1 merges)");
    expect(status).not.toBe(0);
    expect(out).toContain("gitleaks found a value in: the pull request's commits.");
  });

  // Plan item CI4 (decision 0025): CI no longer runs on a push to main; the nightly full run
  // (a schedule, or started by hand) scans main's history and the files.
  it.each(["schedule", "workflow_dispatch"])(
    "on the nightly run (%s) scans main's history and the files",
    (event) => {
      const { status, out, invocations } = scan({ EVENT_NAME: event, MAIN_SHA: sha.m2! });
      expect(status, out).toBe(0);
      expect(invocations).toEqual([`${common} ${history} ${sha.m2}`, `${common} --no-git`]);
    },
  );

  // Functions, so each value is read after beforeAll has filled `sha`.
  it.each<[string, () => Record<string, string>, string]>([
    ["a missing base", () => ({ ...pr(), BASE_SHA: "" }), "BASE_SHA is not a full commit hash"],
    ["a base that is not a hash", () => ({ ...pr(), BASE_SHA: "main" }), "BASE_SHA is not"],
    ["a head that is text", () => pr("$(touch pwned)"), "HEAD_SHA is not a full commit hash"],
    ["a short hash of a real commit", () => pr(sha.m1!.slice(0, 12)), "HEAD_SHA is not"],
    ["a hash of no commit here", () => pr("0".repeat(40)), "HEAD_SHA does not name a commit"],
    [
      "a main hash of no commit here",
      () => ({ EVENT_NAME: "schedule", MAIN_SHA: "0".repeat(40) }),
      "MAIN_SHA does not name a commit",
    ],
    [
      "a short main hash",
      () => ({ EVENT_NAME: "schedule", MAIN_SHA: sha.m2!.slice(0, 12) }),
      "MAIN_SHA is not",
    ],
  ])("fails before scanning on %s", (_, env, message) => {
    const { status, out, invocations } = scan(env());
    expect(status).not.toBe(0);
    expect(out).toContain(message);
    expect(out).toContain("SCANNER ERROR");
    expect(invocations).toEqual([]);
  });

  it("the short hash above does resolve, so only the pattern refuses it", () => {
    expect(git("rev-parse", "--verify", `${sha.m1!.slice(0, 12)}^{commit}`)).toBe(sha.m1);
  });

  it("fails on an empty range", () => {
    const { status, out, invocations } = scan(pr(sha.m1));
    expect(status).not.toBe(0);
    expect(out).toContain("holds no commit");
    expect(invocations).toEqual([]);
  });

  // A push to main is no longer an event CI runs on (plan item CI4): it is refused like any other.
  it.each(["push", "pull_request_target", "workflow_run", ""])(
    "fails on an event it does not know (%j)",
    (event) => {
      const { status, out, invocations } = scan({ EVENT_NAME: event, MAIN_SHA: sha.m2! });
      expect(status).not.toBe(0);
      expect(out).toContain("unknown event");
      expect(invocations).toEqual([]);
    },
  );

  it("fails when main is not in the checkout", () => {
    git("update-ref", "-d", "refs/remotes/origin/main");
    try {
      const { status, out, invocations } = scan(pr());
      expect(status).not.toBe(0);
      expect(out).toContain("main is not in this checkout");
      expect(invocations).toEqual([]);
    } finally {
      git("update-ref", "refs/remotes/origin/main", sha.m2!);
    }
  });

  it("fails on a shallow checkout", () => {
    const shallow = path.join(dir, "shallow");
    gitIn(dir, "clone", "-q", "--depth", "1", `file://${repo}`, shallow);
    const { status, out, invocations } = scan(
      { EVENT_NAME: "schedule", MAIN_SHA: sha.m2! },
      "",
      shallow,
    );
    expect(status).not.toBe(0);
    expect(out).toContain("the checkout is shallow");
    expect(invocations).toEqual([]);
  });

  it("runs every pass when one finds something", () => {
    const { invocations } = scan(pr(sha.removed));
    expect(invocations).toHaveLength(3);
  });

  it("calls an error reported with exit code 0 a scanner error, not a finding", () => {
    const { status, out } = scan(pr(), "error");
    expect(status).not.toBe(0);
    expect(out).toContain("gitleaks reported an error");
    expect(out).toContain("SCANNER ERROR");
    expect(out).not.toContain("FOUND:");
  });

  it.each([
    ["missing", 127],
    ["panic", 2],
  ])(
    "calls a scanner that dies silently (%s, exit %i) a scanner error, not a finding",
    (mode, code) => {
      const { status, out } = scan(pr(), mode);
      expect(status).not.toBe(0);
      expect(out).toContain(`gitleaks failed (exit ${code})`);
      expect(out).toContain(
        "SCANNER ERROR: gitleaks did not scan everything. This is not a finding",
      );
      expect(out).not.toContain("FOUND:");
      expect(out).not.toContain("No value found.");
    },
  );

  it("keeps the finding when a later pass also fails", () => {
    const { status, out } = scan(pr(sha.removed), "nogit-missing");
    expect(status).not.toBe(0);
    expect(out).toContain("FOUND:");
    expect(out).toContain("in addition to the finding above");
    expect(out).not.toContain("This is not a finding");
  });

  it("calls a gitleaks failure (exit 1) a scanner error, not a finding", () => {
    const { status, out } = scan(pr(), "fatal");
    expect(status).not.toBe(0);
    expect(out).toContain("gitleaks failed (exit 1)");
    expect(out).toContain("SCANNER ERROR");
    expect(out).not.toContain("FOUND:");
  });
});

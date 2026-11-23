import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs scripts/ci/secrets-scan.sh against a small repository with a stub in place of
// gitleaks that records how it was called. What gitleaks itself finds is shown in the
// pull request of issue #61, with the real binary in CI.
const script = path.resolve(import.meta.dirname, "../scripts/ci/secrets-scan.sh");
let dir: string;
let repo: string;
let stub: string;
let calls: string;
const sha: Record<string, string> = {};

function git(...args: string[]): string {
  const result = spawnSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
    },
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

function commit(file: string): string {
  writeFileSync(path.join(repo, file), `${file}\n`);
  git("add", file);
  git("commit", "-q", "-m", file);
  return git("rev-parse", "HEAD");
}

function scan(env: Record<string, string>, stubBehaviour = "") {
  writeFileSync(calls, "");
  const result = spawnSync("bash", [script], {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      // Nothing from the parent's environment decides what is scanned.
      EVENT_NAME: "",
      BASE_SHA: "",
      HEAD_SHA: "",
      PUSH_SHA: "",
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
      'case "$STUB" in',
      '  leak) [[ "$*" == *..* ]] && { echo "1:00PM WRN leaks found: 1"; exit 1; } ;;',
      '  error) echo "1:00PM ERR failed to scan Git repository"; exit 0 ;;',
      "esac",
      'echo "1:00PM INF no leaks found"',
    ].join("\n"),
  );
  chmodSync(stub, 0o755);
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  sha.m1 = commit("m1");
  sha.m2 = commit("m2");
  git("checkout", "-q", "-b", "other");
  sha.other = commit("other");
  git("checkout", "-q", "main");
  git("checkout", "-q", "-b", "pr");
  commit("p1");
  sha.head = commit("p2");
  git("checkout", "-q", "main");
  git("update-ref", "refs/remotes/origin/main", sha.m2);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const pr = () => ({ EVENT_NAME: "pull_request", BASE_SHA: sha.m2!, HEAD_SHA: sha.head! });

describe("the secrets scan script", () => {
  it("on a pull request scans main's history, the pull request's commits and the files", () => {
    const { status, out, invocations } = scan(pr());
    expect(status, out).toBe(0);
    expect(invocations).toEqual([
      `detect --source . --redact --verbose --no-color --log-opts=--full-history ${sha.m2}`,
      `detect --source . --redact --verbose --no-color --log-opts=--full-history ${sha.m2}..${sha.head}`,
      "detect --source . --redact --verbose --no-color --no-git",
    ]);
    expect(out).toContain(`main (${sha.m2}): 2 commits`);
    expect(out).toContain(`Pull request (${sha.m2}..${sha.head}): 2 commits`);
    // The commit on the other branch is in the checkout but in no scan.
    expect(out).toContain("Not scanned: 1 commits");
    expect(invocations.join("\n")).not.toContain(sha.other);
  });

  it("on a push to main scans main's history and the files", () => {
    const { status, out, invocations } = scan({ EVENT_NAME: "push", PUSH_SHA: sha.m2! });
    expect(status, out).toBe(0);
    expect(invocations).toEqual([
      `detect --source . --redact --verbose --no-color --log-opts=--full-history ${sha.m2}`,
      "detect --source . --redact --verbose --no-color --no-git",
    ]);
  });

  it.each([
    ["a missing base", { BASE_SHA: "" }],
    ["a base that is not a hash", { BASE_SHA: "main" }],
    ["a head that is text", { HEAD_SHA: "$(touch pwned)" }],
    ["a short hash", { HEAD_SHA: sha.m1?.slice(0, 12) ?? "" }],
    ["a hash of no commit here", { HEAD_SHA: "0".repeat(40) }],
  ])("fails before scanning on %s", (_, override) => {
    const { status, invocations } = scan({ ...pr(), ...override });
    expect(status).not.toBe(0);
    expect(invocations).toEqual([]);
  });

  it("fails on an empty range", () => {
    const { status, out, invocations } = scan({ ...pr(), HEAD_SHA: sha.m1! });
    expect(status).not.toBe(0);
    expect(out).toContain("holds no commit");
    expect(invocations).toEqual([]);
  });

  it("fails on an event it does not know", () => {
    const { status, invocations } = scan({ EVENT_NAME: "schedule", PUSH_SHA: sha.m2! });
    expect(status).not.toBe(0);
    expect(invocations).toEqual([]);
  });

  it("fails when main is not in the checkout", () => {
    git("update-ref", "-d", "refs/remotes/origin/main");
    try {
      expect(scan(pr()).status).not.toBe(0);
    } finally {
      git("update-ref", "refs/remotes/origin/main", sha.m2!);
    }
  });

  it("fails when a pass finds something, and still runs the other passes", () => {
    const { status, out, invocations } = scan(pr(), "leak");
    expect(status).not.toBe(0);
    expect(invocations).toHaveLength(3);
    expect(out).toContain("treated as leaked");
  });

  it("fails when gitleaks reports an error but answers 0", () => {
    const { status, out } = scan(pr(), "error");
    expect(status).not.toBe(0);
    expect(out).toContain("gitleaks reported an error");
  });
});

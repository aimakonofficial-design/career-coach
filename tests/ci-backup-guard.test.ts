import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The nightly backup runs only while the repository is confirmed private (the owner's order
// of 2026-12-13, when the repository became public). Artefacts of a public repository can be
// downloaded by any signed-in GitHub user, so "unknown" counts as public, and a backup secret
// that exists while the repository is not confirmed private fails the job loudly.

const script = path.resolve(import.meta.dirname, "../scripts/ci/backup-guard.sh");
const workflow = readFileSync(
  path.resolve(import.meta.dirname, "../.github/workflows/nightly-backup.yml"),
  "utf8",
);

type Answer = { status: string; body?: string };
/** Runs the guard with the API's answer and each secret's presence, as the workflow does. */
function guard(answer: Answer, url: string, passphrase: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "backup-guard-"));
  const body = path.join(dir, "repository.json");
  if (answer.body !== undefined) writeFileSync(body, answer.body);
  const output = path.join(dir, "output");
  writeFileSync(output, "");
  const result = spawnSync("bash", [script, answer.status, body], {
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_OUTPUT: output,
      HAS_DATABASE_URL: url,
      HAS_PASSPHRASE: passphrase,
    },
  });
  return {
    code: result.status,
    decision: readFileSync(output, "utf8"),
    printed: `${result.stdout}${result.stderr}`,
  };
}

const repo = (fields: Record<string, unknown>) =>
  JSON.stringify({ id: 1, full_name: "owner/repo", ...fields });
const PRIVATE: Answer = { status: "200", body: repo({ private: true, visibility: "private" }) };
const PUBLIC: Answer = { status: "200", body: repo({ private: false, visibility: "public" }) };
const UNKNOWN: [string, Answer][] = [
  ["an HTTP error", { status: "404", body: '{"message":"Not Found"}' }],
  ["a rate limit", { status: "403", body: repo({ private: true, visibility: "private" }) }],
  ["a server error", { status: "502", body: "" }],
  ["a timeout (curl failed, no answer)", { status: "curl exit 28" }],
  ["no status at all", { status: "", body: repo({ private: true }) }],
  ["malformed JSON", { status: "200", body: '{"private": true' }],
  ["an empty answer", { status: "200", body: "" }],
  ["two answers in one", { status: "200", body: `${repo({ private: true })}\n{}` }],
  ["an array", { status: "200", body: "[true]" }],
  ["a missing private field", { status: "200", body: repo({ visibility: "private" }) }],
  ["private: null", { status: "200", body: repo({ private: null, visibility: "private" }) }],
  ['private: "true" as text', { status: "200", body: repo({ private: "true" }) }],
  [
    "private but visibility public",
    { status: "200", body: repo({ private: true, visibility: "public" }) },
  ],
  [
    "private but visibility internal",
    { status: "200", body: repo({ private: true, visibility: "internal" }) },
  ],
];
const SECRETS: [string, string, string][] = [
  ["both secrets", "true", "true"],
  ["the database URL only", "true", "false"],
  ["the passphrase only", "false", "true"],
  ["an unreadable presence flag", "", "false"],
];

describe("the backup guard (scripts/ci/backup-guard.sh)", () => {
  it("proceeds when the repository is confirmed private and both secrets exist", () => {
    const run = guard(PRIVATE, "true", "true");
    expect(run).toMatchObject({ code: 0, decision: "decision=proceed\n" });
    expect(run.printed).toContain("private");
  });

  it("proceeds on a private repository whose answer has no visibility field (it is optional)", () => {
    expect(guard({ status: "200", body: repo({ private: true }) }, "true", "true")).toMatchObject({
      code: 0,
      decision: "decision=proceed\n",
    });
  });

  it.each([
    ["no secret", "false", "false"],
    ["the database URL only", "true", "false"],
    ["the passphrase only", "false", "true"],
  ])("on a private repository with %s, does nothing and stays green, as before", (_, url, pass) => {
    const run = guard(PRIVATE, url, pass);
    expect(run).toMatchObject({ code: 0, decision: "decision=off\n" });
    expect(run.printed).toMatch(/not configured/);
  });

  it("on a public repository with no secret, is off and green, saying why in one line", () => {
    const run = guard(PUBLIC, "false", "false");
    expect(run).toMatchObject({ code: 0, decision: "decision=off\n" });
    expect(run.printed.trim().split("\n")).toHaveLength(1);
    expect(run.printed).toMatch(/real backup is off because the repository is public/);
  });

  it.each(SECRETS)("on a public repository with %s, fails loudly", (_, url, pass) => {
    const run = guard(PUBLIC, url, pass);
    expect(run).toMatchObject({ code: 1, decision: "decision=fail\n" });
    expect(run.printed).toMatch(/^::error::/m);
    expect(run.printed).toMatch(/repository is public/);
    expect(run.printed).toMatch(/must not exist while it is/);
  });

  describe.each(UNKNOWN)("an unknown answer: %s", (_, answer) => {
    it("with no secret, is off and green", () => {
      const run = guard(answer, "false", "false");
      expect(run).toMatchObject({ code: 0, decision: "decision=off\n" });
      expect(run.printed).toMatch(/real backup is off because the repository is public/);
      expect(run.printed).toMatch(/could not be confirmed private/);
    });

    it.each(SECRETS)("with %s, fails", (_, url, pass) => {
      const run = guard(answer, url, pass);
      expect(run).toMatchObject({ code: 1, decision: "decision=fail\n" });
      expect(run.printed).toMatch(/must not exist while it is/);
    });
  });

  it("prints nothing of the answer it was given", () => {
    const secretish = repo({ private: false, description: "a-value-that-must-not-be-printed" });
    expect(guard({ status: "200", body: secretish }, "true", "true").printed).not.toContain(
      "a-value-that-must-not-be-printed",
    );
  });
});

/** Steps of the backup job, each from its "      - " line to the next. */
function steps(text: string): string[] {
  const start = text.search(/^ {4}steps:$/m);
  return text
    .slice(start)
    .split("\n")
    .slice(1)
    .join("\n")
    .split(/^(?= {6}- )/m)
    .filter((step) => step.trim() !== "");
}

/** What is wrong with the workflow's guard; empty when all of it holds. */
function guardProblems(text: string): string[] {
  const problems: string[] = [];
  const all = steps(text);
  const outside = text.slice(0, text.search(/^ {4}steps:$/m));
  if (/secrets\./.test(outside)) problems.push("a secret is given to the whole job or workflow");
  const first = all[0] ?? "";
  if (!first.includes("uses: actions/checkout@") || !/persist-credentials: false\b/.test(first))
    problems.push("the first step is not a checkout without persisted credentials");
  const at = all.findIndex((step) => /^ {8}id: guard$/m.test(step));
  if (at !== 1 || !(all[1] ?? "").includes("scripts/ci/backup-guard.sh"))
    problems.push("the guard is not the step after the checkout");
  if (all.slice(0, Math.max(at, 1)).some((step) => /secrets\./.test(step)))
    problems.push("a step before the guard is given a secret");
  const guardStep = all[at] ?? "";
  const presence = guardStep.match(/secrets\.[A-Z_]+[^}]*/g) ?? [];
  if (presence.length !== 2 || presence.some((use) => !/^secrets\.[A-Z_]+ != '' $/.test(use)))
    problems.push("the guard reads more of a secret than whether it is set");
  const readOnly =
    (text.match(/^\s*permissions:/gm) ?? []).length === 1 &&
    /^permissions:\n {2}contents: read\n(?! )/m.test(text);
  if (!/\$\{\{ github\.token \}\}/.test(guardStep) || !readOnly)
    problems.push("the guard's token is not the job's read-only one");
  const later = all.slice(Math.max(at, 1) + 1);
  if (later.length === 0) problems.push("no steps after the guard");
  for (const step of later)
    if (!step.includes("if: steps.guard.outputs.decision == 'proceed'"))
      problems.push(
        `a step after the guard is not conditioned on proceed: ${step.trim().split("\n")[0]}`,
      );
  for (const step of all)
    for (const line of step.split("\n"))
      if (/run:.*secrets\./.test(line)) problems.push("a secret is written into a run script");
  if (!later.some((step) => step.includes("actions/upload-artifact@")))
    problems.push("the upload step is missing");
  return problems;
}

describe("the nightly backup workflow runs its guard first", () => {
  it("holds every rule", () => {
    expect(guardProblems(workflow)).toEqual([]);
  });

  const mutations: [string, string, string, string][] = [
    [
      "a secret back in the job's env",
      "    steps:\n",
      "    env:\n      DATABASE_URL: ${{ secrets.BACKUP_DATABASE_URL }}\n    steps:\n",
      "a secret is given to the whole job or workflow",
    ],
    [
      "the checkout keeping its credentials",
      "persist-credentials: false",
      "persist-credentials: true",
      "the first step is not a checkout without persisted credentials",
    ],
    [
      "a secret given to the checkout",
      "persist-credentials: false",
      "persist-credentials: false\n          token: ${{ secrets.BACKUP_PASSPHRASE }}",
      "a step before the guard is given a secret",
    ],
    [
      "the guard reading a secret's value",
      "${{ secrets.BACKUP_PASSPHRASE != '' }}",
      "${{ secrets.BACKUP_PASSPHRASE }}",
      "the guard reads more of a secret than whether it is set",
    ],
    [
      "a stronger token for the guard",
      "permissions:\n  contents: read\n",
      "permissions:\n  contents: read\n  actions: write\n",
      "the guard's token is not the job's read-only one",
    ],
    [
      "the upload no longer conditioned on proceed",
      "    if: steps.guard.outputs.decision == 'proceed'\n        with: { name: db-backup",
      "    with: { name: db-backup",
      "a step after the guard is not conditioned on proceed: - uses: actions/upload-artifact@v4",
    ],
    [
      "the backup conditioned on something else",
      "steps.guard.outputs.decision == 'proceed'\n        env:\n          DATABASE_URL",
      "steps.guard.outputs.decision != 'fail'\n        env:\n          DATABASE_URL",
      "a step after the guard is not conditioned on proceed: - name: Backup",
    ],
  ];
  it.each(mutations)("notices %s", (_, from, to, problem) => {
    const mutated = workflow.replace(from, to);
    expect(mutated).not.toBe(workflow);
    expect(guardProblems(mutated)).toContain(problem);
  });

  it("notices a step moved in front of the guard", () => {
    const all = steps(workflow);
    const start = workflow.search(/^ {4}steps:$/m);
    const head = workflow.slice(0, start) + "    steps:\n";
    const moved = head + [all[0], all[2], all[1], ...all.slice(3)].join("");
    expect(guardProblems(moved)).toContain("the guard is not the step after the checkout");
  });
});

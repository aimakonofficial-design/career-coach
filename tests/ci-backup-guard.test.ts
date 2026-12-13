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
function guard(answer: Answer, url: string, passphrase: string, output?: string | null) {
  const dir = mkdtempSync(path.join(tmpdir(), "backup-guard-"));
  const body = path.join(dir, "repository.json");
  if (answer.body !== undefined) writeFileSync(body, answer.body);
  const file = path.join(dir, "output");
  writeFileSync(file, "");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GITHUB_OUTPUT: output === undefined ? file : (output ?? undefined),
    HAS_DATABASE_URL: url,
    HAS_PASSPHRASE: passphrase,
  };
  if (output === null) delete env.GITHUB_OUTPUT;
  const result = spawnSync("bash", [script, answer.status, body], { encoding: "utf8", env });
  return {
    code: result.status,
    decision: readFileSync(file, "utf8"),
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
  ["a 200 with no answer file", { status: "200" }],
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

  it("on a private repository with no secret, does nothing and stays green, as before", () => {
    const run = guard(PRIVATE, "false", "false");
    expect(run).toMatchObject({ code: 0, decision: "decision=off\n" });
    expect(run.printed).toMatch(/not configured/);
  });

  it.each([
    ["the database URL only", "true", "false", "BACKUP_PASSPHRASE"],
    ["the passphrase only", "false", "true", "BACKUP_DATABASE_URL"],
    ["an unreadable URL flag only", "", "false", "BACKUP_PASSPHRASE"],
  ])(
    "on a private repository with %s, fails naming the missing secret",
    (_, url, pass, missing) => {
      const run = guard(PRIVATE, url, pass);
      expect(run).toMatchObject({ code: 1, decision: "decision=fail\n" });
      expect(run.printed).toMatch(/^::error::/m);
      expect(run.printed).toContain(`${missing} is missing`);
    },
  );

  it.each([
    ["unset", null],
    ["empty", ""],
  ])("with GITHUB_OUTPUT %s, fails and never says the backup runs", (_, output) => {
    const run = guard(PRIVATE, "true", "true", output);
    expect(run.code).toBe(1);
    expect(run.printed).toMatch(/^::error::.*GITHUB_OUTPUT/m);
    expect(run.printed).not.toMatch(/backup runs/);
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

    it.each(SECRETS)("with %s, fails, saying what to do in either case", (_, url, pass) => {
      const run = guard(answer, url, pass);
      expect(run).toMatchObject({ code: 1, decision: "decision=fail\n" });
      expect(run.printed).toMatch(/^::error::/m);
      expect(run.printed).toMatch(/visibility could not be confirmed/);
      expect(run.printed).toMatch(/did not run tonight/);
      expect(run.printed).toContain(
        "If the repository is private, run the workflow again from main; if it is public, delete the two secrets",
      );
      expect(run.printed).not.toMatch(/must not exist while it is/);
    });
  });

  const MARK = "a-value-that-must-not-be-printed";
  it.each([
    ["proceed", repo({ private: true, visibility: "private", description: MARK }), "true", "true"],
    ["private, off", repo({ private: true, description: MARK }), "false", "false"],
    ["private, fail", repo({ private: true, description: MARK }), "true", "false"],
    ["public, off", repo({ private: false, description: MARK }), "false", "false"],
    ["public, fail", repo({ private: false, description: MARK }), "true", "true"],
    ["unclear, off", repo({ private: null, description: MARK }), "false", "false"],
    ["unclear, fail", repo({ private: null, description: MARK }), "true", "true"],
    ["malformed, fail", `{"private": true, "description": "${MARK}"`, "true", "true"],
  ])("prints nothing of the answer it was given (%s)", (_, body, url, pass) => {
    expect(guard({ status: "200", body }, url, pass).printed).not.toContain(MARK);
  });

  it("prints the status only with letters, digits and spaces", () => {
    const run = guard({ status: "500\n::warning::injected'%0A$(x)" }, "false", "false");
    expect(run.code).toBe(0);
    expect(run.printed).not.toMatch(/^::warning::/m);
    expect(run.printed).toContain("answered '500warninginjected0Ax', not 200");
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

/** The `run: |` block of a step, unindented, without blank or comment lines. */
function runOf(step: string): string[] {
  const at = step.search(/^ {8}run: \|$/m);
  if (at < 0) return [];
  const lines: string[] = [];
  for (const line of step.slice(at).split("\n").slice(1)) {
    if (line.trim() !== "" && !line.startsWith(" ".repeat(10))) break;
    if (line.trim() !== "" && !line.trim().startsWith("#")) lines.push(line.slice(10));
  }
  return lines;
}

const PROCEED = "        if: steps.guard.outputs.decision == 'proceed'";
const CALL = 'bash scripts/ci/backup-guard.sh "$status" "$RUNNER_TEMP/repository.json"';
const ADDRESS = '"$GITHUB_API_URL/repos/$GITHUB_REPOSITORY"';
/** Where each secret's value may go: the one step that needs it, by its name. */
const VALUE_STEPS: Record<string, string> = {
  "secrets.BACKUP_DATABASE_URL }}": "Backup",
  "secrets.BACKUP_PASSPHRASE }}": "Encrypt",
};

/** What is wrong with the workflow's guard; empty when all of it holds. */
function guardProblems(source: string): string[] {
  const problems: string[] = [];
  // Comment lines say what the workflow does; only the rest of it does it.
  const text = source
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
  const all = steps(text);
  const name = (step: string) =>
    /- name: (.*)/.exec(step)?.[1] ?? /uses: (.*)/.exec(step)?.[1] ?? "";

  const on = /^on:\n((?: {2}.*\n|\s*\n)*)/m.exec(text)?.[1] ?? "";
  const triggers = on.match(/^ {2}[a-z_]+:/gm) ?? [];
  if (JSON.stringify(triggers) !== JSON.stringify(["  schedule:", "  workflow_dispatch:"]))
    problems.push("the triggers are not exactly schedule and workflow_dispatch");
  const readOnly =
    (text.match(/^\s*permissions:/gm) ?? []).length === 1 &&
    /^permissions:\n {2}contents: read\n(?! )/m.test(text);
  if (!readOnly) problems.push("the workflow's token is not read-only");
  if (/continue-on-error/.test(text)) problems.push("something may continue on error");

  // Secrets: only ever as secrets.NAME, never the whole object or in bracket form.
  if ((text.match(/\bsecrets\b(?!\.[A-Z_]+\b)/g) ?? []).length > 0)
    problems.push("secrets are read other than as secrets.NAME");
  const outside = text.slice(0, text.search(/^ {4}steps:$/m));
  if (/\bsecrets\b/.test(outside)) problems.push("a secret is given to the whole job or workflow");
  for (const line of text.split("\n"))
    if (/run:.*\bsecrets\b/.test(line)) problems.push("a secret is written into a run script");

  for (const line of text.split("\n").filter((l) => /^\s*-? ?uses: /.test(l)))
    if (!/uses: [\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line))
      problems.push(`an action is not pinned to a full commit: ${line.trim()}`);

  const checkouts = text.match(/uses: actions\/checkout@/g) ?? [];
  const first = all[0] ?? "";
  if (
    checkouts.length !== 1 ||
    !first.includes("uses: actions/checkout@") ||
    !/^ {10}persist-credentials: false$/m.test(first) ||
    /^\s+ref:/m.test(first)
  )
    problems.push(
      "the first step is not the one checkout, of the default ref, without credentials",
    );

  const at = all.findIndex((step) => /^ {8}id: guard$/m.test(step));
  const guardStep = all[at] ?? "";
  if (at !== 1) problems.push("the guard is not the step after the checkout");
  if (all.slice(0, Math.max(at, 1)).some((step) => /\bsecrets\b/.test(step)))
    problems.push("a step before the guard is given a secret");
  const keys = guardStep.match(/^ {6}- [a-z-]+:|^ {8}[a-z-]+:/gm) ?? [];
  if (
    JSON.stringify(keys) !==
    JSON.stringify(["      - name:", "        id:", "        env:", "        run:"])
  )
    problems.push(
      "the guard has a key other than name, id, env and run (an if, or continue-on-error)",
    );
  const presence = guardStep.match(/\bsecrets\.[A-Z_]+[^}]*/g) ?? [];
  if (presence.length !== 2 || presence.some((use) => !/^secrets\.[A-Z_]+ != '' $/.test(use)))
    problems.push("the guard reads more of a secret than whether it is set");
  if (!/^ {10}GH_TOKEN: \$\{\{ github\.token \}\}$/m.test(guardStep))
    problems.push("the guard's token is not the job's own");

  const run = runOf(guardStep);
  const script = run.join("\n");
  if (run.at(-1) !== CALL) problems.push("the guard's run does not end with the guard call alone");
  if (
    !script.includes("-H @-") ||
    !script.includes('<<<"Authorization: Bearer $GH_TOKEN")"') ||
    (script.match(/GH_TOKEN|github\.token|Authorization/g) ?? []).length !== 2
  )
    problems.push("the token is not passed to curl on stdin alone");
  const addresses = script.match(/"?\$GITHUB_API_URL[^\s"]*"?|https?:\/\/\S*|api\.github\.com\S*/g);
  if (JSON.stringify(addresses) !== JSON.stringify([ADDRESS]))
    problems.push("the guard asks about an address other than the repository's own record");
  if (/\s-[A-Za-z]*L|--location/.test(script)) problems.push("curl follows redirects");
  if (
    !/^status="\$\(curl /.test(script) ||
    (script.match(/status=/g) ?? []).length !== 2 ||
    !script.includes(`|| status="curl exit $?"`) ||
    (script.match(/%\{http_code\}/g) ?? []).length !== 1
  )
    problems.push("the status passed on is not curl's own, or a failure is turned into another");

  const later = all.slice(Math.max(at, 1) + 1);
  if (later.length === 0) problems.push("no steps after the guard");
  for (const step of later) {
    const ifs = step.split("\n").filter((line) => /^\s*if:/.test(line));
    if (ifs.length !== 1 || ifs[0] !== PROCEED)
      problems.push(`a step after the guard is not conditioned on proceed: ${name(step)}`);
    if (/decision=|GITHUB_OUTPUT/.test(step))
      problems.push(`a step after the guard writes a decision: ${name(step)}`);
  }
  for (const step of all)
    for (const use of step.match(/\bsecrets\.[A-Z_]+ \}\}/g) ?? [])
      if (VALUE_STEPS[use] !== name(step))
        problems.push(
          `${use.replace(" }}", "")} goes to a step that does not need it: ${name(step)}`,
        );
  for (const [use, step] of Object.entries(VALUE_STEPS))
    if (!all.some((s) => name(s) === step && s.includes(use)))
      problems.push(`${step} does not get ${use.replace(" }}", "")}`);
  if (!later.some((step) => step.includes("uses: actions/upload-artifact@")))
    problems.push("the upload step is missing");
  return problems;
}

describe("the nightly backup workflow runs its guard first", () => {
  it("holds every rule", () => {
    expect(guardProblems(workflow)).toEqual([]);
  });

  const steps2 = "steps.guard.outputs.decision == 'proceed'";
  const mutations: [string, string, string, string][] = [
    // The reviewer's four must-fix mutations.
    [
      "continue-on-error on the guard",
      "        id: guard\n",
      "        id: guard\n        continue-on-error: true\n",
      "the guard has a key other than name, id, env and run (an if, or continue-on-error)",
    ],
    [
      "an if on the guard",
      "        id: guard\n",
      "        id: guard\n        if: github.event_name == 'schedule'\n",
      "the guard has a key other than name, id, env and run (an if, or continue-on-error)",
    ],
    [
      "the token on curl's command line",
      '-H @- -H "Accept',
      '-H "Authorization: Bearer $GH_TOKEN" -H "Accept',
      "the token is not passed to curl on stdin alone",
    ],
    [
      "the token on the command line and the here-string dropped",
      ' \\\n            <<<"Authorization: Bearer $GH_TOKEN")"',
      ' -H "Authorization: Bearer $GH_TOKEN")"',
      "the token is not passed to curl on stdin alone",
    ],
    [
      "another repository asked about",
      ADDRESS,
      '"$GITHUB_API_URL/repos/octocat/hello-world"',
      "the guard asks about an address other than the repository's own record",
    ],
    [
      "a fixed host asked about",
      ADDRESS,
      '"https://api.github.com/repos/$GITHUB_REPOSITORY"',
      "the guard asks about an address other than the repository's own record",
    ],
    [
      "a sub-resource asked about",
      ADDRESS,
      '"$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions"',
      "the guard asks about an address other than the repository's own record",
    ],
    // Tightening (qa m3 to m10, reviewer 9 and 10).
    [
      "always() added to a later step",
      `if: ${steps2}\n        with: { name: db-backup`,
      `if: ${steps2} || always()\n        with: { name: db-backup`,
      "a step after the guard is not conditioned on proceed: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2",
    ],
    [
      "the upload no longer conditioned on proceed",
      `    if: ${steps2}\n        with: { name: db-backup`,
      "    with: { name: db-backup",
      "a step after the guard is not conditioned on proceed: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2",
    ],
    [
      "the backup conditioned on something else",
      `${steps2}\n        env:\n          DATABASE_URL`,
      "steps.guard.outputs.decision != 'fail'\n        env:\n          DATABASE_URL",
      "a step after the guard is not conditioned on proceed: Backup",
    ],
    [
      "the guard's failure swallowed",
      `${CALL}\n`,
      `${CALL} || true\n`,
      "the guard's run does not end with the guard call alone",
    ],
    [
      "a line after the guard call",
      `${CALL}\n`,
      `${CALL}\n          echo done\n`,
      "the guard's run does not end with the guard call alone",
    ],
    [
      "a secret in bracket form",
      "${{ secrets.BACKUP_DATABASE_URL }}",
      "${{ secrets['BACKUP_DATABASE_URL'] }}",
      "secrets are read other than as secrets.NAME",
    ],
    [
      "every secret as JSON",
      "          GH_TOKEN: ${{ github.token }}\n",
      "          GH_TOKEN: ${{ github.token }}\n          ALL: ${{ toJSON(secrets) }}\n",
      "secrets are read other than as secrets.NAME",
    ],
    [
      "a second checkout",
      "      - name: Install a pg_dump",
      "      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0\n" +
        `        if: ${steps2}\n      - name: Install a pg_dump`,
      "the first step is not the one checkout, of the default ref, without credentials",
    ],
    [
      "a checkout of another ref",
      "          persist-credentials: false\n",
      "          persist-credentials: false\n          ref: some-branch\n",
      "the first step is not the one checkout, of the default ref, without credentials",
    ],
    [
      "the checkout keeping its credentials",
      "persist-credentials: false",
      "persist-credentials: true",
      "the first step is not the one checkout, of the default ref, without credentials",
    ],
    [
      "a later step writing a decision",
      "          CONFIRM_RESTORE: restore_scratch\n        run: scripts/restore.sh backups/*.dump",
      '          CONFIRM_RESTORE: restore_scratch\n        run: echo "decision=proceed" >> "$GITHUB_OUTPUT"',
      "a step after the guard writes a decision: Tested restore",
    ],
    [
      "the passphrase given to the restore",
      "          CONFIRM_RESTORE: restore_scratch\n",
      "          CONFIRM_RESTORE: restore_scratch\n          BACKUP_PASSPHRASE: ${{ secrets.BACKUP_PASSPHRASE }}\n",
      "secrets.BACKUP_PASSPHRASE goes to a step that does not need it: Tested restore",
    ],
    [
      "a push trigger",
      "  workflow_dispatch:\n",
      "  workflow_dispatch:\n  push:\n",
      "the triggers are not exactly schedule and workflow_dispatch",
    ],
    ["curl following redirects", "curl -sS ", "curl -sSL ", "curl follows redirects"],
    [
      "curl following redirects, long form",
      "curl -sS ",
      "curl -sS --location ",
      "curl follows redirects",
    ],
    [
      "a curl failure turned into 200",
      '|| status="curl exit $?"',
      '|| status="200"',
      "the status passed on is not curl's own, or a failure is turned into another",
    ],
    [
      "a literal status passed to the guard",
      'status="$(curl ',
      'status=200; ignored="$(curl ',
      "the status passed on is not curl's own, or a failure is turned into another",
    ],
    [
      "an action by tag",
      "uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0",
      "uses: actions/checkout@v4",
      "an action is not pinned to a full commit: - uses: actions/checkout@v4",
    ],
    [
      "a secret back in the job's env",
      "    steps:\n",
      "    env:\n      DATABASE_URL: ${{ secrets.BACKUP_DATABASE_URL }}\n    steps:\n",
      "a secret is given to the whole job or workflow",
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
      "a stronger token",
      "permissions:\n  contents: read\n",
      "permissions:\n  contents: read\n  actions: write\n",
      "the workflow's token is not read-only",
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

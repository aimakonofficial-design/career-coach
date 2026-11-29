/**
 * Rule U4 (plan phase 2, section 6.3; item LK1): the validator reads the weekly link
 * check's results and warns about links that were dead. The file is a report, never a
 * gate: missing, damaged, oversized or old, it gives one information line and no
 * warning, and nothing in it can add an error or change the exit code.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyLinkStatus, readLinkStatus } from "../scripts/content/link-status";
import { run } from "../scripts/content/validate";
import type { ParseTests } from "@/content/assert-placement";
import { linkStatusRule, maxLinkStatusBytes, parseLinkStatus } from "@/content/link-status";
import { discover, loadSchemas } from "../scripts/content/discover";
import { loadHostList } from "../scripts/content/validate";

const repo = path.resolve(import.meta.dirname, "..");
const schemas = loadSchemas(path.join(repo, "content"));
const course = "w01-fixture-course";
const url = "https://docs.python.org/3/";
const noPython: ParseTests = async (texts) => texts.map(() => ({ asserts: 1, nested: [] }));
const day = 24 * 60 * 60 * 1000;
const now = new Date("2026-11-25T12:00:00.000Z");

const temps: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "link-status-"));
  temps.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A named pipe: opening it to read waits for a writer, so a reader that does would hang. */
function fifo(): string {
  const file = path.join(tempDir(), "link-status.json");
  execFileSync("mkfifo", [file]);
  return file;
}

/**
 * Runs `code` (an ES module body with `m`, the module at `modulePath`) in its own Node
 * process, killed after 15 seconds: a read that blocks fails the test instead of hanging it.
 */
function inChild(modulePath: string, code: string): string {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `const m = await import(${JSON.stringify(modulePath)});\n${code}`,
    ],
    { cwd: repo, encoding: "utf8", timeout: 15_000 },
  );
  expect(result.signal, "the child was stopped: it hung").toBeNull();
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}
const statusModule = path.join(repo, "scripts/content/link-status.ts");
const validateModule = path.join(repo, "scripts/content/validate.ts");
/**
 * A valid report with one byte that is not UTF-8 inside a string (a result's `detail`):
 * decoded leniently it would still parse, with U+FFFD in place of the byte.
 */
const notUtf8 = (content: string) => {
  const at = content.indexOf('"404"') + 2;
  return Buffer.concat([
    Buffer.from(content.slice(0, at)),
    Buffer.from([0xff]),
    Buffer.from(content.slice(at)),
  ]);
};

/** A private copy of the fixture tree, as tests/content-discover.test.ts makes one. */
function tree(): string {
  const root = tempDir();
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"), { force: true });
  rmSync(path.join(root, "html-cases"), { recursive: true, force: true });
  return root;
}

/** What `pnpm content:check-urls` writes (scripts/content/check-urls.ts, `LinkReport`). */
function report(checkedAt: Date, results: { url: string; state: string }[]) {
  return {
    checkedAt: checkedAt.toISOString(),
    counts: { alive: 0, dead: 0, unverified: 0 },
    upgradable: [],
    results: results.map((r) => ({ ...r, detail: "404", files: ["x"] })),
  };
}
const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

describe("parseLinkStatus", () => {
  it("gives the dead links and the date of the check", () => {
    const parsed = parseLinkStatus(
      text(
        report(new Date(now.getTime() - 3 * day), [
          { url, state: "dead" },
          { url: "https://a.example/", state: "alive" },
          { url: "https://b.example/", state: "unverified" },
        ]),
      ),
      now,
    );
    expect(parsed).toEqual({ checkedAt: "2026-11-22", dead: new Set([url]) });
  });

  it("accepts a check exactly 14 days old and refuses one a moment older", () => {
    const at = (ms: number) => parseLinkStatus(text(report(new Date(now.getTime() - ms), [])), now);
    expect(at(14 * day)).not.toBeNull();
    expect(at(14 * day + 1)).toBeNull();
  });

  const broken: [string, string][] = [
    ["not JSON", "{ nope"],
    ["empty", ""],
    ["an array", "[]"],
    ["null", "null"],
    ["no date", text({ results: [] })],
    ["a date that is not a string", text({ checkedAt: 1, results: [] })],
    ["a date in another format", text({ checkedAt: "2026-11-24", results: [] })],
    ["a date that does not exist", text({ checkedAt: "2026-02-31T00:00:00.000Z", results: [] })],
    ["a date in the future", text(report(new Date(now.getTime() + 2 * day), []))],
    ["no results", text({ checkedAt: now.toISOString() })],
    ["results that are not a list", text({ checkedAt: now.toISOString(), results: {} })],
    ["a result that is not an object", text({ ...report(now, []), results: [1] })],
    ["a result with no URL", text({ checkedAt: now.toISOString(), results: [{ state: "dead" }] })],
    ["an unknown state", text(report(now, [{ url, state: "gone" }]))],
    [
      "a URL that is not a string",
      text({ ...report(now, []), results: [{ url: 1, state: "dead" }] }),
    ],
    [
      "a URL over 2048 characters",
      text(report(now, [{ url: `${url}${"a".repeat(2048)}`, state: "dead" }])),
    ],
    [
      "more than 20000 results",
      text(
        report(
          now,
          Array.from({ length: 20_001 }, () => ({ url, state: "dead" })),
        ),
      ),
    ],
    ["deep nesting", `${"[".repeat(100_000)}${"]".repeat(100_000)}`],
  ];
  it.each(broken)("is null for %s", (_, input) => {
    expect(parseLinkStatus(input, now)).toBeNull();
  });
});

describe("readLinkStatus", () => {
  it("reads a valid file", () => {
    const file = path.join(tempDir(), "link-status.json");
    writeFileSync(file, text(report(now, [{ url, state: "dead" }])));
    expect(readLinkStatus(file, now)).toEqual({ checkedAt: "2026-11-25", dead: new Set([url]) });
  });

  it("is null for a missing file, a folder, a symlink and a file over the size cap", () => {
    const dir = tempDir();
    expect(readLinkStatus(path.join(dir, "missing.json"), now)).toBeNull();
    expect(readLinkStatus(dir, now)).toBeNull();
    const real = path.join(dir, "real.json");
    writeFileSync(real, text(report(now, [{ url, state: "dead" }])));
    symlinkSync(real, path.join(dir, "link.json"));
    expect(readLinkStatus(path.join(dir, "link.json"), now)).toBeNull();
    const big = path.join(dir, "big.json");
    const padded = {
      ...report(now, [{ url, state: "dead" }]),
      pad: "x".repeat(maxLinkStatusBytes),
    };
    writeFileSync(big, text(padded));
    expect(readLinkStatus(big, now)).toBeNull();
  });

  it("is null for bytes that are not UTF-8", () => {
    const file = path.join(tempDir(), "link-status.json");
    const content = text(report(now, [{ url, state: "dead" }]));
    writeFileSync(file, notUtf8(content));
    // Decoded leniently, it is a valid report: only the strict decoding refuses it.
    expect(parseLinkStatus(readFileSync(file, "utf8"), now)).not.toBeNull();
    expect(readLinkStatus(file, now)).toBeNull();
    // A byte-order mark is not dropped silently either, so a copy is always the bytes read.
    writeFileSync(file, `﻿${content}`);
    expect(readLinkStatus(file, now)).toBeNull();
  });

  it("is null for a named pipe, at once", { timeout: 30_000 }, () => {
    const file = fifo();
    const out = inChild(
      statusModule,
      `console.log(JSON.stringify(m.readLinkStatus(${JSON.stringify(file)}, new Date())));`,
    );
    expect(out).toBe("null");
  });
});

describe("rule U4", () => {
  const loaded = () => {
    const root = tree();
    return { tree: discover(root, schemas).tree, hostList: loadHostList(root) };
  };

  it("a dead link warns once per file that uses it, with the content's URL and the check's date", () => {
    const { tree: t, hostList } = loaded();
    const findings = linkStatusRule(t, hostList, { checkedAt: "2026-11-22", dead: new Set([url]) });
    expect(findings).toEqual([
      {
        level: "warning",
        rule: "U4",
        course,
        file: `courses/${course}/course.json`,
        message: `"${url}" was dead at the last link check (2026-11-22). Replace it, or wait for the next check.`,
      },
    ]);
  });

  it("an entry the content does not use, however it is written, adds nothing", () => {
    const { tree: t, hostList } = loaded();
    const hostile = new Set(["https://docs.python.org/3", "\u001b[31mERROR", `${url} `]);
    expect(linkStatusRule(t, hostList, { checkedAt: "2026-11-22", dead: hostile })).toEqual([]);
  });

  it("nothing is reported without a link status", () => {
    const { tree: t, hostList } = loaded();
    expect(linkStatusRule(t, hostList, null)).toEqual([]);
  });
});

describe("the validator with a link status", () => {
  const statusFile = (content: string) => {
    const file = path.join(tempDir(), "link-status.json");
    writeFileSync(file, content);
    return file;
  };
  const recent = (state: string) => text(report(new Date(Date.now() - day), [{ url, state }]));
  const validate = (root: string, file: string, ...more: string[]) =>
    run(["--root", root, "--no-exec", "--link-status", file, ...more], noPython);

  it("shows the U4 warning for a link marked dead, and the exit code is unchanged", async () => {
    const root = tree();
    const without = await validate(root, statusFile(recent("alive")));
    const dead = await validate(root, statusFile(recent("dead")));
    expect(without.exitCode).toBe(0);
    expect(dead.exitCode).toBe(0);
    const date = new Date(Date.now() - day).toISOString().slice(0, 10);
    expect(dead.output).toContain(
      `WARNING · U4 · courses/${course}/course.json · "${url}" was dead at the last link check (${date}). Replace it, or wait for the next check.`,
    );
    expect(dead.output).toContain(`Link status (U4): from the link check of ${date}.`);
    expect(without.output).not.toContain("· U4 ·");
    expect(dead.output).toMatch(/0 errors · 7 warnings · 5 info\nOK: no errors\.$/);
    expect(without.output).toMatch(/0 errors · 6 warnings · 5 info\nOK: no errors\.$/);
  });

  it("content with an error still fails, with or without a dead link", async () => {
    const root = tree();
    rmSync(path.join(root, "courses", course, "lesson.en.html"));
    expect((await validate(root, statusFile(recent("dead")))).exitCode).toBe(1);
    expect((await validate(root, statusFile("{ nope"))).exitCode).toBe(1);
  });

  const missing = "Link status (U4): no recent link status; dead links are not shown.";
  it.each([
    ["missing", () => path.join(tempDir(), "none.json")],
    ["damaged", () => statusFile("{ nope")],
    [
      "older than 14 days",
      () => statusFile(text(report(new Date(Date.now() - 15 * day), [{ url, state: "dead" }]))),
    ],
    [
      "hostile",
      () => statusFile(text({ checkedAt: "\u001b[2J", results: [{ url: "\n", state: "dead" }] })),
    ],
  ])("a %s file gives the information line, no warning, and exit 0", async (_, make) => {
    const result = await validate(tree(), make());
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain(missing);
    expect(result.output).not.toContain("· U4 ·");
    expect(result.output.match(/no recent link status/g)).toHaveLength(1);
  });

  it("--json carries the date of the check, or null", async () => {
    const root = tree();
    const json = (file: string) =>
      validate(root, file, "--json").then((r) => JSON.parse(r.output) as { linkStatus: unknown });
    expect((await json(statusFile("{ nope"))).linkStatus).toBeNull();
    expect((await json(statusFile(recent("dead")))).linkStatus).toBe(
      new Date(Date.now() - day).toISOString().slice(0, 10),
    );
  });

  it(
    "a named pipe as --link-status gives the information line, at once",
    { timeout: 30_000 },
    () => {
      const file = fifo();
      const root = tree();
      const out = inChild(
        validateModule,
        [
          "const parse = async (texts) => texts.map(() => ({ asserts: 1, nested: [] }));",
          `const r = await m.run(["--root", ${JSON.stringify(root)}, "--no-exec", "--link-status", ${JSON.stringify(file)}], parse);`,
          "console.log(r.exitCode, r.output.includes('no recent link status'));",
        ].join("\n"),
      );
      expect(out).toBe("0 true");
    },
  );

  it("refuses an empty --link-status", async () => {
    const result = await run(["--root", tree(), "--no-exec", "--link-status", ""], noPython);
    expect(result).toMatchObject({ exitCode: 2 });
    expect(result.output).toContain("--link-status needs a file");
  });
});

describe("copyLinkStatus (the pull-request job's copy from the restored cache)", () => {
  const setUp = () => {
    const from = path.join(tempDir(), "link-status.json");
    const out = path.join(tempDir(), ".content");
    mkdirSync(out);
    return { from, to: path.join(out, "link-status.json") };
  };

  it("copies a valid file unchanged", () => {
    const { from, to } = setUp();
    const content = text(report(now, [{ url, state: "dead" }]));
    writeFileSync(from, content);
    expect(copyLinkStatus(from, to, now)).toBe("copied the link status of the check of 2026-11-25");
    expect(readFileSync(to, "utf8")).toBe(content);
  });

  it.each([
    ["no restored file", () => undefined, "no restored link status"],
    ["a damaged file", (from: string) => writeFileSync(from, "{ nope"), "not copied"],
    [
      "a file over the size cap",
      (from: string) => writeFileSync(from, "x".repeat(maxLinkStatusBytes + 1)),
      "not copied",
    ],
    [
      "a symlink",
      (from: string) => {
        const real = `${from}.real`;
        writeFileSync(real, text(report(now, [])));
        symlinkSync(real, from);
      },
      "not copied",
    ],
    ["a symlink to nothing", (from: string) => symlinkSync(`${from}.gone`, from), "not copied"],
    [
      "bytes that are not UTF-8",
      (from: string) => writeFileSync(from, notUtf8(text(report(now, [{ url, state: "dead" }])))),
      "not copied",
    ],
  ])("does not copy %s, and does not throw", (_, make, said) => {
    const { from, to } = setUp();
    make(from);
    expect(copyLinkStatus(from, to, now)).toContain(said);
    expect(() => readFileSync(to)).toThrow();
  });

  it("does not copy a named pipe, at once", { timeout: 30_000 }, () => {
    const from = fifo();
    const to = path.join(tempDir(), "link-status.json");
    const out = inChild(
      statusModule,
      `console.log(m.copyLinkStatus(${JSON.stringify(from)}, ${JSON.stringify(to)}, new Date()));`,
    );
    expect(out).toContain("not copied");
    expect(() => readFileSync(to)).toThrow();
  });

  it("does not throw when the build folder is missing", () => {
    const from = path.join(tempDir(), "link-status.json");
    writeFileSync(from, text(report(now, [])));
    const to = path.join(tempDir(), "no-build", "link-status.json");
    expect(copyLinkStatus(from, to, now)).toContain("not copied");
  });
});

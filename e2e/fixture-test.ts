import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test as base, type TestInfo } from "@playwright/test";
import { CLIENT_HEADER, FIXTURE_URL, MAIN_URL, RUN_ID } from "../playwright.config";

/**
 * `test` for the fixture server's journeys (`*.fixture.spec.ts`, plan item FX1). Before
 * every test it checks that the project's address is the fixture server's, so a fixture
 * journey cannot run against the main server by accident (tests/e2e-servers.test.ts
 * requires every fixture spec to import `test` from here). A journey that also asks the
 * main server names it explicitly, with `MAIN_URL`.
 */
export const test = base.extend<{ fixtureServer: void }>({
  // The fixture server counts sign-in emails per client address, read from CLIENT_HEADER:
  // each test is its own client, named after the run, so no test and no other run can use
  // up its allowance (plan for Phase 2, section 6.1).
  extraHTTPHeaders: async ({ extraHTTPHeaders }, provide, testInfo) => {
    await provide({ ...extraHTTPHeaders, [CLIENT_HEADER]: clientOf(testRun(testInfo)) });
  },
  fixtureServer: [
    async ({ baseURL }, use) => {
      expect(baseURL, "a fixture journey runs only against the fixture server").toBe(FIXTURE_URL);
      expect(FIXTURE_URL).not.toBe(MAIN_URL);
      await use();
    },
    { auto: true },
  ],
});
export { expect, FIXTURE_URL, MAIN_URL };

/**
 * A client address for the fixture server's sign-in limit, unique to this run and `name`:
 * an IPv6 address in the documentation range 2001:db8::/32 whose /64 (what the limit
 * counts) comes from a hash of both, since the limit takes only a bare address.
 */
export const clientOf = (name: string) => {
  const hex = createHash("sha256").update(`${RUN_ID}\u0000${name}`).digest("hex");
  return `2001:db8:${hex.slice(0, 4)}:${hex.slice(4, 8)}::1`;
};

/** This test in this run, also when it is repeated (`--repeat-each`): a name of its own. */
export const testRun = (testInfo: TestInfo) => `${testInfo.testId}-${testInfo.repeatEachIndex}`;

type Screen = {
  title: string;
  concept: string;
  hook?: string;
  example: { code: string; explain: string[] } | null;
  exercise: {
    instructions: string[];
    starter: string;
    solution: string;
    tests: string;
    checks: string;
  } | null;
};

/** A fixture course's lessons as written (tests/fixtures/content/e2e), in one locale. */
export const fixtureScreens = (course: string, locale = "en"): Screen[] =>
  JSON.parse(
    readFileSync(
      path.resolve(
        __dirname,
        `../tests/fixtures/content/e2e/courses/${course}/screens.${locale}.json`,
      ),
      "utf8",
    ),
  ) as Screen[];

/**
 * What a fixture course's lessons hold, in one locale, as the pieces a page would show: the
 * text cut at line ends and at HTML tags, each at least 8 characters. Titles are left out
 * with `titles: false`, for a page that may show them (a locked course's outline).
 */
export function lessonPieces(course: string, locale: string, { titles = true } = {}): string[] {
  return fixtureScreens(course, locale)
    .flatMap((screen) => [
      ...(titles ? [screen.title] : []),
      screen.concept,
      ...(screen.hook ? [screen.hook] : []),
      ...(screen.example ? [screen.example.code, ...screen.example.explain] : []),
      ...(screen.exercise
        ? [
            ...screen.exercise.instructions,
            screen.exercise.starter,
            screen.exercise.solution,
            screen.exercise.tests,
            screen.exercise.checks,
          ]
        : []),
    ])
    .flatMap((text) => text.split(/\n|<[^>]+>/))
    .map((line) => line.trim())
    .filter((line) => line.length >= 8);
}

/** A fixture course's fingerprints as compiled for the fixture server (`.content-fixture`). */
export function fixtureFingerprints(course: string): string[] {
  const compiled = (file: string) =>
    JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../.content-fixture/en/courses/${course}/${file}`),
        "utf8",
      ),
    ) as { screens?: { contentHash: string | null }[]; tasks?: { contentHash: string }[] } & {
      itemHashes?: string[];
    };
  return [
    ...(compiled("screens.json").screens ?? []).map((screen) => screen.contentHash),
    ...(compiled("practice.json").tasks ?? []).map((task) => task.contentHash),
    ...(compiled("quiz.json").itemHashes ?? []),
  ].filter((hash): hash is string => typeof hash === "string");
}

// Each piece is searched as written, as the text it stands for (entities decoded), and as a
// page or a payload escapes it (security on #105): in HTML, text only or with quotes too; in
// JSON, once or twice (an RSC payload inlined into a page's script is a JSON string in a JSON
// string), with or without <, > and & written as \u escapes.
const decode = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&");
const htmlText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const htmlAll = (text: string) => htmlText(text).replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const json = (text: string) => JSON.stringify(text).slice(1, -1);
const unicode = (text: string) =>
  text.replace(/&/g, "\\u0026").replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
const forms = (piece: string) => {
  const text = decode(piece);
  return [
    ...new Set(
      [piece, text, htmlText(text), htmlAll(text)].flatMap((form) => [
        form,
        json(form),
        json(json(form)),
        unicode(json(form)),
        unicode(json(json(form))),
      ]),
    ),
  ];
};

/** The pieces found in `text`, however HTML or JSON escapes them. */
export const leaked = (pieces: readonly string[], text: string) =>
  pieces.filter((piece) => forms(piece).some((form) => text.includes(form)));

import { describe, expect, it } from "vitest";
import {
  LINK_MAX_CODE_POINTS,
  LINK_MAX_STORED,
  LINK_MAX_UNITS,
  linkProblem,
  parseLink,
} from "../src/lib/project-link";

// The one check of a project link (plan item J1a; the architect's ruling of 2026-12-13): the
// schema, the repository and, from J1b, the page rest on it. What the learner typed, trimmed,
// is at most 500 code points; the address the URL parser writes is at most 2,000 UTF-16 units.
const link = "https://github.com/learner/project";
/** An https address of exactly `length` characters. */
const typed = (length: number) => `https://example.test/${"a".repeat(length - 21)}`;

describe("the limits", () => {
  it("are 500 code points typed, 1,000 UTF-16 units in the schema, 2,000 units stored", () => {
    expect([LINK_MAX_CODE_POINTS, LINK_MAX_UNITS, LINK_MAX_STORED]).toEqual([500, 1000, 2000]);
    // 500 code points can never be more than 1,000 UTF-16 units.
    expect("😀".repeat(LINK_MAX_CODE_POINTS)).toHaveLength(LINK_MAX_UNITS);
  });
});

describe("parseLink", () => {
  it("keeps an https link without credentials, as the URL parser writes it", () => {
    expect(parseLink(link)).toBe(link);
    expect(parseLink("https://Example.TEST/a b?q=é#x")).toBe(
      "https://example.test/a%20b?q=%C3%A9#x",
    );
    const longest = typed(2000);
    expect(longest).toHaveLength(2000);
    expect(parseLink(longest)).toBe(longest);
  });

  it("refuses anything else", () => {
    for (const text of [
      "http://example.test/",
      "javascript:alert(1)",
      "data:text/html,x",
      "//example.test/x",
      "/relative",
      "example.test",
      "https://user:pass@example.test/",
      "https://user@example.test/",
      typed(2001),
      "https://example.test/?q=a\\b",
      "",
      42,
      null,
      { href: link },
    ]) {
      expect(parseLink(text), String(text).slice(0, 40)).toBeNull();
    }
    // Longer once parsed: a space becomes %20.
    expect(parseLink(`https://example.test/${" ".repeat(10)}${"a".repeat(1960)}`)).toBeNull();
  });
});

describe("linkProblem", () => {
  it("accepts an https address of up to 500 code points, however many UTF-16 units", () => {
    expect(linkProblem(link)).toBeNull();
    expect(linkProblem(typed(500))).toBeNull();
    // 500 code points, 510 UTF-16 units: an emoji is one code point and two units.
    const emoji = `https://example.test/${"😀".repeat(10)}${"a".repeat(469)}`;
    expect([emoji.length, [...emoji].length]).toEqual([510, 500]);
    expect(linkProblem(emoji)).toBeNull();
    expect(linkProblem(`${emoji}a`)).toBe("too_long");
  });

  it("answers too long above 500 code points, and above 1,000 units without counting", () => {
    expect(linkProblem(typed(501))).toBe("too_long");
    expect(linkProblem(typed(1001))).toBe("too_long");
    expect(linkProblem(typed(100_000))).toBe("too_long");
    // Too long wins over bad: fixing the start alone would not make it acceptable.
    expect(linkProblem(`http://example.test/${"a".repeat(500)}`)).toBe("too_long");
  });

  it("trims spaces and line breaks at both ends before counting and checking", () => {
    expect(linkProblem(`  \n${link}\r\n\t `)).toBeNull();
    expect(linkProblem(` ${typed(500)}\n`)).toBeNull();
    expect(linkProblem(`${typed(500)}${" ".repeat(600)}`)).toBeNull();
    expect(linkProblem(" \n ")).toBe("bad");
  });

  it("answers bad for what parseLink refuses, also within 500 code points", () => {
    for (const text of ["", "http://example.test/", "example.test", "https://u:p@example.test/"]) {
      expect(linkProblem(text), text).toBe("bad");
    }
    // 421 code points typed, 2,421 units once percent-encoded: over the stored bound.
    const encoded = `https://example.test/${"é".repeat(400)}`;
    expect([...encoded]).toHaveLength(421);
    expect(linkProblem(encoded)).toBe("bad");
  });
});

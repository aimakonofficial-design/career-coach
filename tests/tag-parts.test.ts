import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tagParts } from "../src/lib/tag-parts";

// A message read raw (`t.raw`) and split at one kind of tag, instead of going through the ICU
// parser (`t.rich`): as the first rich message on a page that parser was compiled and run in
// one long task while the page hydrated (plan item L2a, the line under the lesson editor).

describe("tagParts", () => {
  it("splits at the tag: plain text and tagged text alternate, in order", () => {
    expect(tagParts("<kbd>Tab</kbd> indents. <kbd>Esc</kbd> leaves.", "kbd")).toEqual([
      { text: "", tagged: false },
      { text: "Tab", tagged: true },
      { text: " indents. ", tagged: false },
      { text: "Esc", tagged: true },
      { text: " leaves.", tagged: false },
    ]);
  });

  it("text without the tag is one plain part", () => {
    expect(tagParts("Nothing here.", "kbd")).toEqual([{ text: "Nothing here.", tagged: false }]);
  });

  it("only the named tag splits", () => {
    expect(tagParts("<b>x</b> <kbd>y</kbd>", "kbd")).toEqual([
      { text: "<b>x</b> ", tagged: false },
      { text: "y", tagged: true },
      { text: "", tagged: false },
    ]);
  });
});

describe("lesson.editorKeys in every locale", () => {
  const read = (locale: string) =>
    (
      JSON.parse(readFileSync(path.resolve(__dirname, `../messages/${locale}.json`), "utf8")) as {
        lesson: { editorKeys: string };
      }
    ).lesson.editorKeys;
  const keys = (value: string) => tagParts(value, "kbd").filter((part) => part.tagged);

  it.each(["ru", "uz"])("%s names the same keys as English, in the same order", (locale) => {
    expect(keys(read(locale))).toEqual(keys(read("en")));
  });

  it.each(["en", "ru", "uz"])("%s has no other markup", (locale) => {
    const plain = tagParts(read(locale), "kbd").map((part) => part.text);
    for (const text of plain) expect(text).not.toMatch(/[<>]/);
  });
});

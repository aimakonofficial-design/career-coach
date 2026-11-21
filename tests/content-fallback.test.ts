import { describe, expect, it } from "vitest";
import { fallbackKind, fieldLang } from "@/content/fallback";
import type { ContentLocale } from "@/content/types";

type Fields = Record<"title" | "goal" | "deliverables" | "project", ContentLocale>;
const course = (fieldLocales: Fields, project: { deliverables: string[] } | null = null) => ({
  fieldLocales,
  project,
});
const all = (locale: ContentLocale): Fields => ({
  title: locale,
  goal: locale,
  deliverables: locale,
  project: locale,
});
const checklist = { deliverables: ["Repository link"] };

describe("fallbackKind", () => {
  it("is none when every field is in the page's language", () => {
    expect(fallbackKind(course(all("ru"), checklist), "ru")).toBe("none");
    expect(fallbackKind(course(all("en"), checklist), "en")).toBe("none");
  });

  it("is course when every field fell back to English", () => {
    expect(fallbackKind(course(all("en"), checklist), "uz")).toBe("course");
    expect(fallbackKind(course(all("en")), "uz")).toBe("course");
  });

  it("is part when only some fields fell back", () => {
    expect(fallbackKind(course({ ...all("ru"), title: "en" }, checklist), "ru")).toBe("part");
    expect(fallbackKind(course({ ...all("ru"), project: "en" }, checklist), "ru")).toBe("part");
    expect(fallbackKind(course({ ...all("en"), title: "uz" }, checklist), "uz")).toBe("part");
  });

  it("does not count the project of a course that has none", () => {
    // The build marks an absent project as English; there is nothing to show or translate.
    expect(fallbackKind(course({ ...all("ru"), project: "en" }, null), "ru")).toBe("none");
    expect(fallbackKind(course({ ...all("en"), project: "ru" }, null), "ru")).toBe("course");
  });
});

describe("fieldLang", () => {
  it("marks only a field whose text is not in the page's language", () => {
    const mixed = course({ ...all("ru"), deliverables: "en" }, checklist);
    expect(fieldLang(mixed, "title", "ru")).toBeUndefined();
    expect(fieldLang(mixed, "deliverables", "ru")).toBe("en");
    // A translated project next to English deliverables keeps its own mark, not the list's.
    expect(fieldLang(mixed, "project", "ru")).toBeUndefined();
    expect(fieldLang(course(all("en")), "goal", "uz")).toBe("en");
  });
});

import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import ru from "../messages/ru.json";
import uz from "../messages/uz.json";
import type { GuardError } from "@/server/guard";
import type { codeProblem } from "@/server/lesson-input";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((acc, [key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string"
      ? { ...acc, [full]: value }
      : { ...acc, ...flatten(value, full) };
  }, {});
}

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe.each([
  ["ru", ru],
  ["uz", uz],
])("messages/%s.json", (_name, messages) => {
  const base = flatten(en);
  const other = flatten(messages);

  it("has exactly the same keys as English", () => {
    expect(Object.keys(other).sort()).toEqual(Object.keys(base).sort());
  });

  it("has no empty strings and keeps every placeholder", () => {
    for (const [key, value] of Object.entries(other)) {
      expect(value.trim(), key).not.toBe("");
      expect(placeholders(value), key).toEqual(placeholders(base[key] ?? ""));
    }
  });
});

// Plan item A1: every code an action or a route can answer has a message the learner can
// act on, in each language. The record's type makes this list fail to compile when the
// guard gains a code, and the two helper types name the codes the code route adds.
// "not_configured" is not a refusal: it is the status `runOnServer` answers while the torch
// runner is not configured (plan item A2), shown like a refusal. L1 moved it from `refusal`
// to the lesson's strings, `lesson.notConfigured`, and it is held to the same rules there.
describe("every refusal an action or a route can answer, and the torch runner's status, has a message", () => {
  type RouteCode = NonNullable<ReturnType<typeof codeProblem>> | "conflict";
  const codes: Record<GuardError | RouteCode, true> = {
    forbidden_origin: true,
    signed_out: true,
    invalid: true,
    rate_limited: true,
    not_found: true,
    failed: true,
    no_fetch_metadata: true,
    too_large: true,
    bad_characters: true,
    conflict: true,
  };
  const status = (messages: typeof en) => ({
    ...messages.refusal,
    not_configured: messages.lesson.notConfigured,
  });

  it.each([
    ["en", en],
    ["ru", ru],
    ["uz", uz],
  ])(
    "in %s: exactly one message per code, a full sentence, with no placeholder to fill",
    (_name, messages) => {
      const refusal: Record<string, string> = messages.refusal;
      expect(Object.keys(refusal).sort()).toEqual(Object.keys(codes).sort());
      for (const [code, text] of Object.entries(status(messages))) {
        expect(text.length, code).toBeGreaterThan(20);
        expect(text, code).toMatch(/\.$/);
        expect(text, code).not.toMatch(/[{}]/);
        // What to do, not the code's own name.
        expect(text, code).not.toContain(code);
      }
    },
  );

  it("the languages do not repeat one another", () => {
    for (const code of [...Object.keys(codes), "not_configured"] as const) {
      const texts = [en, ru, uz].map((messages) => status(messages)[code as keyof typeof codes]);
      expect(new Set(texts).size, code).toBe(3);
    }
  });
});

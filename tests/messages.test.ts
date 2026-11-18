import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import ru from "../messages/ru.json";
import uz from "../messages/uz.json";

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

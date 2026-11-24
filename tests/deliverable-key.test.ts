import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deliverableKey } from "@/content/deliverable-key";
import type { Deliverable } from "@/content/types";

const item = (kind: Deliverable["kind"], title: string): Deliverable => ({
  kind,
  title,
  note: "a note",
  resources: [],
});

describe("deliverableKey (plan for Phase 2, section 5.1)", () => {
  it("is the kind and the first 12 hex characters of the SHA-256 of the English title", () => {
    const title = "Python data model, iterators, generators";
    const hex = createHash("sha256").update(title, "utf8").digest("hex").slice(0, 12);
    expect(deliverableKey(item("learn", title))).toBe(`learn-${hex}`);
    expect(deliverableKey(item("learn", title))).toMatch(/^learn-[0-9a-f]{12}$/);
  });

  it("depends on the kind and the title only", () => {
    const base: Deliverable = item("build", "A CLI");
    const other: Deliverable = {
      ...base,
      note: "other",
      resources: [["x", "https://example.test"]],
    };
    expect(deliverableKey(other)).toBe(deliverableKey(base));
    expect(deliverableKey({ ...base, kind: "ship" })).not.toBe(deliverableKey(base));
    expect(deliverableKey({ ...base, title: "A CLI." })).not.toBe(deliverableKey(base));
  });

  it("gives every deliverable of every course in content/ its own key", () => {
    const dir = path.resolve(import.meta.dirname, "../content/courses");
    let courses = 0;
    for (const id of readdirSync(dir)) {
      const file = path.join(dir, id, "course.json");
      let source: { deliverables: { en: Deliverable[] } };
      try {
        source = JSON.parse(readFileSync(file, "utf8")) as typeof source;
      } catch {
        continue;
      }
      courses += 1;
      const keys = source.deliverables.en.map(deliverableKey);
      expect(new Set(keys).size, id).toBe(keys.length);
      expect(keys.length, id).toBeLessThanOrEqual(40);
    }
    expect(courses).toBeGreaterThan(50);
  });
});

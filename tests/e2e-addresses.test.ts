import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.resolve(import.meta.dirname, "../e2e");

describe("test users in the browser journeys", () => {
  // A run removes only users named e2e-<run id>-…, which `testEmail()` builds. An address
  // written by hand in a spec would be left behind, or deleted by another run's sweep.
  it("are named by testEmail(), never by hand", () => {
    const specs = readdirSync(dir).filter(
      (name) => name.endsWith(".spec.ts") && name !== "setup.spec.ts",
    );
    expect(specs.length).toBeGreaterThanOrEqual(4);
    const byHand = specs.filter((name) =>
      readFileSync(path.join(dir, name), "utf8").includes("@example.test"),
    );
    expect(byHand).toEqual([]);
  });
});

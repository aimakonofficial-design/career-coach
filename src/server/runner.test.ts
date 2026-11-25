import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runInContainer } from "./runner";

// Plan item A2: the stub of the torch runner. The container runner is Phase 4's; until it
// exists, a torch run is answered "not configured", and the learner's code is not read,
// so it cannot be run, logged or kept here.

describe("runInContainer (the stub)", () => {
  it('answers exactly { status: "not_configured" }, a fresh object each time', async () => {
    const first = await runInContainer({ code: "print(1)" });
    expect(first).toStrictEqual({ status: "not_configured" });
    const second = await runInContainer({ code: "print(1)" });
    expect(second).toStrictEqual(first);
    expect(second).not.toBe(first);
  });

  it("never reads the code it is handed", async () => {
    let reads = 0;
    const job = {
      get code() {
        reads += 1;
        return "import torch";
      },
    };
    await runInContainer(job);
    expect(reads).toBe(0);
    // The probe itself works: reading the field counts.
    void job.code;
    expect(reads).toBe(1);
  });

  it("is server-only, imports nothing else, throws nothing, and has no way to run, log, store or send anything", () => {
    const source = readFileSync(path.join(import.meta.dirname, "runner.ts"), "utf8");
    const imports = source.match(/^import .*$/gm) ?? [];
    expect(imports).toEqual(['import "server-only";']);
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).toContain("not_configured");
    expect(code).not.toMatch(
      /\b(console|Sentry|fetch|process|require|eval|Function|db|prisma|writeFile|appendFile|throw|globalThis)\b|\bError\(|import\(/,
    );
  });
});

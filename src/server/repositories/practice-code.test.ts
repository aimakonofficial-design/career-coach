import { describe, expect, it, vi } from "vitest";
import { ProgressRefusal } from "./lesson-progress";
import { practiceCodeRepo } from "./practice-code";

type Db = Parameters<typeof practiceCodeRepo>[0];
type Row = Record<string, unknown>;

// The course has one task.
const fingerprints = {
  practiceTask: (courseId: string, k: number) =>
    courseId === "c1" && k === 1 ? "task-now" : undefined,
};
const at = new Date("2026-11-22T09:00:00.000Z");

function fakeDb(answers: { raw?: Row[]; one?: Row | null } = {}) {
  const $queryRaw = vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) => answers.raw ?? []);
  const practiceCode = {
    findUnique: vi.fn(async (...[]: [{ where: Row }]) => answers.one ?? null),
  };
  const db = { $queryRaw, practiceCode } as unknown as Db;
  return { db, repo: practiceCodeRepo(db, "u1", fingerprints), $queryRaw, practiceCode };
}
const mine = { userId_courseId_taskIndex: { userId: "u1", courseId: "c1", taskIndex: 1 } };
const stored = { id: "row-id", userId: "u1", courseId: "c1", taskIndex: 1, code: "x = 1" };

describe("practiceCodeRepo", () => {
  it("refuses to run without a user id", () => {
    expect(() => practiceCodeRepo(fakeDb().db, "", fingerprints)).toThrow(/user id/);
  });

  it("reads this user's row and answers it field by field, with a boolean for a changed task", async () => {
    const row = {
      ...stored,
      contentHash: "task-now",
      codeVersion: 3,
      createdAt: at,
      updatedAt: at,
    };
    const { repo, practiceCode } = fakeDb({ one: row });
    expect(await repo.get("c1", 1)).toEqual({
      code: "x = 1",
      codeVersion: 3,
      updatedAt: at,
      changed: false,
    });
    expect(practiceCode.findUnique.mock.calls[0]?.[0].where).toEqual(mine);
    const before = fakeDb({ one: { ...row, contentHash: "task-before" } });
    expect(await before.repo.get("c1", 1)).toMatchObject({ changed: true });
    expect(await fakeDb().repo.get("c1", 1)).toBeNull();
  });

  it("asks the database nothing for a task the content does not have", async () => {
    const { repo, practiceCode, $queryRaw } = fakeDb({ one: stored });
    for (const k of [2, 0, 1.5, 10_000]) {
      expect(await repo.get("c1", k)).toBeNull();
      await expect(repo.save("c1", k, "x", 0)).rejects.toThrow(/no such task/);
    }
    expect(await repo.get("c2", 1)).toBeNull();
    for (const version of [-1, 1.5, 2 ** 31]) {
      await expect(repo.save("c1", 1, "x", version)).rejects.toThrow(/not a version/);
    }
    expect(practiceCode.findUnique).not.toHaveBeenCalled();
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it("saves in one statement whose every value is a bound parameter; the fingerprint is the content's", async () => {
    const { repo, $queryRaw, practiceCode } = fakeDb({ raw: [{ code_version: 4 }] });
    expect(await repo.save("c1", 1, "print('mine')", 3)).toEqual({ saved: true, version: 4 });
    const [strings, ...values] = $queryRaw.mock.calls[0]!;
    const text = strings.join("?");
    expect(text).toMatch(/INSERT INTO "practice_code"/);
    expect(text).toMatch(/ON CONFLICT \("user_id", "course_id", "task_index"\) DO UPDATE/);
    expect(text).toMatch(/"code_version" = p\."code_version" \+ 1/);
    expect(text).toMatch(/WHERE p\."code_version" <= \?/);
    for (const part of ["u1", "c1", "mine", "task-now"]) expect(text).not.toContain(part);
    expect(values.slice(1)).toEqual(["u1", "c1", 1, "task-now", "print('mine')", 3]);
    expect(practiceCode.findUnique).not.toHaveBeenCalled();
  });

  it("a refused save reads the newer code of this user's row", async () => {
    const { repo, practiceCode } = fakeDb({ raw: [], one: { code: "newer", codeVersion: 7 } });
    expect(await repo.save("c1", 1, "old", 3)).toEqual({ saved: false, version: 7, code: "newer" });
    expect(practiceCode.findUnique.mock.calls[0]?.[0].where).toEqual(mine);
    await expect(fakeDb({ raw: [] }).repo.save("c1", 1, "x", 0)).rejects.toThrow(/neither/);
  });
});

describe("what the practice repository refuses has a type (plan item A1)", () => {
  it("a task that is not there is not_found, a bad version is invalid, and neither names the input", async () => {
    const { repo, $queryRaw } = fakeDb();
    const missing = await repo.save("c1", 2, "learner-code-marker", 0).catch((e: unknown) => e);
    const version = await repo.save("c1", 1, "learner-code-marker", -1).catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(ProgressRefusal);
    expect(version).toBeInstanceOf(ProgressRefusal);
    expect((missing as ProgressRefusal).outcome).toBe("not_found");
    expect((version as ProgressRefusal).outcome).toBe("invalid");
    expect(`${String(missing)} ${String(version)}`).not.toContain("learner-code-marker");
    expect($queryRaw).not.toHaveBeenCalled();
  });
});

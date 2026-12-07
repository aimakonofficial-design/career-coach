import { describe, expect, it, vi } from "vitest";

// The account block's plan (ruling on #160, 8.2; reviewer S3 and security S3 on #161).
const found = vi.hoisted(() => ({
  row: null as { plan: string } | null,
  calls: [] as unknown[],
  writes: 0,
}));
vi.mock("./db", () => ({
  db: {
    subscription: {
      findUnique: async (query: unknown) => (found.calls.push(query), found.row),
      upsert: async () => (found.writes += 1),
      create: async () => (found.writes += 1),
    },
  },
}));

import { accountPlan } from "./account";

describe("accountPlan: the plan the account block shows, read without a write", () => {
  it("reads the user's own row and answers its plan", async () => {
    found.row = { plan: "learner" };
    expect(await accountPlan("u1")).toBe("learner");
    expect(found.calls.at(-1)).toMatchObject({ where: { userId: "u1" } });
  });

  it("no row yet: the free plan, the schema's default, and nothing is written", async () => {
    found.row = null;
    expect(await accountPlan("u2")).toBe("free");
    expect(found.writes).toBe(0);
  });

  it("refuses to run without a user id", async () => {
    await expect(accountPlan("")).rejects.toThrow(/user id/);
  });
});

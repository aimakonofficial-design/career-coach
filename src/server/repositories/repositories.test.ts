import { describe, expect, it, vi } from "vitest";
import { subscriptionsRepo } from "./subscriptions";
import { usersRepo } from "./users";

describe("usersRepo", () => {
  const user = { findUnique: vi.fn(), update: vi.fn() };
  const db = { user } as unknown as Parameters<typeof usersRepo>[0];

  it("refuses to run without a user id", () => {
    expect(() => usersRepo(db, "")).toThrow();
  });

  it("only ever queries the scoped user's row", async () => {
    const repo = usersRepo(db, "u1");
    await repo.getSelf();
    await repo.setLocale("uz");
    expect(user.findUnique.mock.calls[0]?.[0].where).toEqual({ id: "u1" });
    expect(user.update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "u1" },
      data: { locale: "uz" },
    });
  });
});

describe("subscriptionsRepo", () => {
  const subscription = { findUnique: vi.fn(), upsert: vi.fn() };
  const db = { subscription } as unknown as Parameters<typeof subscriptionsRepo>[0];

  it("refuses to run without a user id", () => {
    expect(() => subscriptionsRepo(db, "")).toThrow();
  });

  it("scopes reads to the user", async () => {
    await subscriptionsRepo(db, "u1").get();
    expect(subscription.findUnique.mock.calls[0]?.[0].where).toEqual({ userId: "u1" });
  });

  it("creates a free plan without overwriting an existing one", async () => {
    await subscriptionsRepo(db, "u1").ensureFree();
    expect(subscription.upsert.mock.calls[0]?.[0]).toMatchObject({
      where: { userId: "u1" },
      create: { userId: "u1", plan: "free", status: "active" },
      update: {},
    });
  });
});

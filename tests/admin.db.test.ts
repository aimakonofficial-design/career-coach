import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { adminRepo } from "@/server/repositories/admin";

// What the fake client in course-access.test.ts cannot prove: the grant and its
// record are written together or not at all, the migration's CHECK constraints hold, and
// the record outlives the user. It creates and deletes rows, so it runs only against a
// scratch database (a name ending in _test or _ci); any other is refused, never skipped.
function scratchDatabaseUrl(url: string | undefined): string {
  let name = "";
  try {
    const parsed = new URL(url ?? "");
    if (!parsed.searchParams.has("host")) name = parsed.pathname.replace(/^\//, "");
  } catch {
    // Reported below, without the address: it can hold a password.
  }
  if (!/^[A-Za-z0-9_]+_(test|ci)$/.test(name)) {
    throw new Error("database tests run only against a database whose name ends in _test or _ci");
  }
  return url as string;
}

describe("adminRepo against a real database", () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
  });
  const repo = adminRepo(db);
  // Records outlive their user, so the test finds and removes its own by this name.
  const by = `ag1-${crypto.randomUUID()}`;
  const email = `${by}@example.test`;
  const record = (command: string) => ({ by, command });
  const records = () =>
    db.accessGrant.findMany({ where: { grantedBy: by }, orderBy: { createdAt: "asc" } });

  afterAll(async () => {
    await db.accessGrant.deleteMany({ where: { grantedBy: by } });
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  });

  it("writes the grant and its record together; a repeat records changed false", async () => {
    const user = await db.user.create({ data: { email } });

    expect(await repo.makeAdmin(email, record("admin 1"))).toEqual({ changed: true });
    expect(await repo.makeAdmin(email, record("admin 2"))).toEqual({ changed: false });
    expect(await repo.enroll(email, "frontier", record("enroll 1"))).toEqual({ changed: true });
    expect(await repo.enroll(email, "frontier", record("enroll 2"))).toEqual({ changed: false });

    expect((await db.user.findUnique({ where: { email } }))?.role).toBe("admin");
    expect(await db.enrollment.count({ where: { userId: user.id } })).toBe(1);
    const rows = await records();
    expect(rows.map((r) => [r.command, r.action, r.trackId, r.changed])).toEqual([
      ["admin 1", "admin", null, true],
      ["admin 2", "admin", null, false],
      ["enroll 1", "enroll", "frontier", true],
      ["enroll 2", "enroll", "frontier", false],
    ]);
    for (const row of rows) {
      expect(row.subjectUserId).toBe(user.id);
      expect(Math.abs(Date.now() - row.createdAt.getTime())).toBeLessThan(60_000);
      expect(Math.abs(Date.now() - row.updatedAt.getTime())).toBeLessThan(60_000);
      // The address is in no column.
      expect(JSON.stringify(row)).not.toContain("example.test");
    }
  });

  it("when the record cannot be written, the grant is not made", async () => {
    const other = `other-${email}`;
    const user = await db.user.create({ data: { email: other } });
    try {
      // A record that names nobody is refused by the table (a CHECK constraint).
      for (const nobody of [
        { by: "", command: "c" },
        { by: "  ", command: "c" },
        { by, command: "" },
      ]) {
        await expect(repo.makeAdmin(other, nobody)).rejects.toThrow();
        await expect(repo.enroll(other, "frontier", nobody)).rejects.toThrow();
      }
      expect((await db.user.findUnique({ where: { email: other } }))?.role).toBe("learner");
      expect(await db.enrollment.count({ where: { userId: user.id } })).toBe(0);
      expect(await db.accessGrant.count({ where: { subjectUserId: user.id } })).toBe(0);
    } finally {
      await db.user.delete({ where: { id: user.id } });
    }
  });

  it("no grant, no record: an address nobody signed in with", async () => {
    const before = (await records()).length;
    await expect(repo.makeAdmin(`nobody-${email}`, record("admin 3"))).rejects.toThrow(
      "no user has that email address",
    );
    expect(await records()).toHaveLength(before);
  });

  it("a record names a track exactly when it records an enrolment", async () => {
    const row = { grantedBy: by, command: "c", changed: true };
    await expect(
      db.accessGrant.create({ data: { ...row, action: "admin", trackId: "x" } }),
    ).rejects.toThrow();
    await expect(db.accessGrant.create({ data: { ...row, action: "enroll" } })).rejects.toThrow();
  });

  it("deleting the user removes the enrolment and keeps the records, without the user", async () => {
    const before = await records();
    expect(before).toHaveLength(4);
    await db.user.delete({ where: { email } });
    expect(await db.enrollment.count({ where: { trackId: "frontier", user: { email } } })).toBe(0);
    const after = await records();
    expect(after.map((r) => [r.command, r.action, r.trackId, r.changed, r.grantedBy])).toEqual(
      before.map((r) => [r.command, r.action, r.trackId, r.changed, r.grantedBy]),
    );
    expect(after.map((r) => r.subjectUserId)).toEqual([null, null, null, null]);
    expect(after.map((r) => r.createdAt)).toEqual(before.map((r) => r.createdAt));
  });
});

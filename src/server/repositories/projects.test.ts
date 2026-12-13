import { describe, expect, it, vi } from "vitest";
import { ProgressRefusal } from "./lesson-progress";
import { projectsRepo } from "./projects";

type Db = Parameters<typeof projectsRepo>[0];
type Row = Record<string, unknown>;
type Kind = "learn" | "read" | "build" | "ship" | "watch";

// c1's checklist: one item of each kind, in this order. c2 has none; c3 has 41.
// Keys are the deliverables' ids (plan item DK1).
const c1: { key: string; kind: Kind }[] = [
  { key: "d01", kind: "learn" },
  { key: "d02", kind: "build" },
  { key: "ship-2", kind: "ship" },
  { key: "d04", kind: "read" },
  { key: "d05", kind: "watch" },
];
const many = Array.from({ length: 41 }, (_, i) => ({
  key: `d${String(i + 1).padStart(2, "0")}`,
  kind: "build" as Kind,
}));
const source = {
  projectItems: (courseId: string) =>
    (({ c1, c2: [], c3: many }) as Record<string, typeof c1>)[courseId],
};
const [learn, build, ship, read, watch] = c1.map((item) => item.key) as [
  string,
  string,
  string,
  string,
  string,
];
const link = "https://github.com/learner/project";

function fakeDb(answers: { raw?: Row[]; one?: Row | null } = {}) {
  const $queryRaw = vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) => answers.raw ?? []);
  const project = { findUnique: vi.fn(async (...[]: [Row]) => answers.one ?? null) };
  const db = { $queryRaw, project } as unknown as Db;
  return { db, repo: projectsRepo(db, "u1", source), $queryRaw, project };
}

describe("projectsRepo", () => {
  it("refuses to run without a user id", () => {
    expect(() => projectsRepo(fakeDb().db, "", source)).toThrow(/user id/);
  });

  it("reads this learner's checklist in the content's order, every item, and nothing the content lacks", async () => {
    const stored = {
      [build]: { done: true, href: link },
      [learn]: { done: true },
      // An old title-hash key (before DK1) is not read.
      "build-0123456789ab": { done: true, href: "https://old.example.test/" },
      [read]: { done: "yes" },
    };
    const { repo, project } = fakeDb({ one: { items: stored } });
    expect(await repo.get("c1")).toEqual([
      { key: learn, done: true, href: null },
      { key: build, done: true, href: link },
      { key: ship, done: false, href: null },
      { key: read, done: false, href: null },
      { key: watch, done: false, href: null },
    ]);
    expect(project.findUnique.mock.calls[0]?.[0]).toEqual({
      where: { userId_courseId: { userId: "u1", courseId: "c1" } },
      select: { items: true },
    });
    expect((await fakeDb().repo.get("c1"))?.every((item) => !item.done)).toBe(true);
    expect(await fakeDb({ one: { items: [] } }).repo.get("c2")).toEqual([]);
    const missing = fakeDb();
    expect(await missing.repo.get("w99-none")).toBeNull();
    expect(missing.project.findUnique).not.toHaveBeenCalled();
  });

  it("reads a link only for an item that is build or ship now, and only one that parses to itself", async () => {
    const stored = {
      [learn]: { done: true, href: link },
      [build]: { done: true, href: "https://Example.test/x y" },
      [ship]: { done: true, href: link },
      [watch]: { done: true, href: "javascript:alert(1)" },
    };
    const read = await fakeDb({ one: { items: stored } }).repo.get("c1");
    expect(read?.map((item) => item.href)).toEqual([null, null, link, null, null]);
    expect(read?.map((item) => item.done)).toEqual([true, true, true, false, true]);
  });

  it("saves in one statement that merges into this learner's row and keeps only the content's keys", async () => {
    const { repo, $queryRaw } = fakeDb({
      raw: [{ items: { [ship]: { done: true, href: link } } }],
    });
    const saved = await repo.save("c1", [
      { key: ship, done: true, href: link },
      { key: learn, done: false },
    ]);
    expect(saved[2]).toEqual({ key: ship, done: true, href: link });
    const [strings, ...values] = $queryRaw.mock.calls[0]!;
    const text = strings.join("?");
    expect(text).toMatch(/INSERT INTO "projects"/);
    expect(text).toMatch(/ON CONFLICT \("user_id", "course_id"\) DO UPDATE/);
    // Field by field: each changed item is the stored one with the change over it.
    expect(text).toMatch(/VALUES \(\?, \?, \?, jsonb_strip_nulls\(\?::jsonb\)/);
    expect(text).toMatch(
      /jsonb_each\(p\."items" \|\| \(SELECT jsonb_object_agg\(c\."key", jsonb_strip_nulls\(/,
    );
    expect(text).toMatch(/THEN p\."items" -> c\."key" ELSE '\{\}'::jsonb END \|\| c\."value"\)\)/);
    expect(text).toMatch(/FROM jsonb_each\(\?::jsonb\) AS c/);
    expect(text).toMatch(/WHERE e\."key" = ANY\(\?::text\[\]\)/);
    expect(text).toMatch(/WHERE p\."user_id" = \?/);
    for (const part of ["u1", "c1", "github", "d01", "ship-2"]) expect(text).not.toContain(part);
    expect(values.slice(1, 3)).toEqual(["u1", "c1"]);
    expect(JSON.parse(values[3] as string)).toEqual({
      [ship]: { done: true, href: link },
      [learn]: { done: false },
    });
    // The same change twice: inserted as it is, merged over the stored items.
    expect(values[4]).toBe(values[3]);
    expect(values.slice(5)).toEqual([c1.map((item) => item.key), "u1"]);
    await expect(fakeDb().repo.save("c1", [{ key: learn, done: true }])).rejects.toThrow(
      /not returned/,
    );
  });

  it("stores the parsed, trimmed link and only the fields a change names (decision 0027, P3)", async () => {
    const { repo, $queryRaw } = fakeDb({ raw: [{ items: {} }] });
    const sent = (call: number) => JSON.parse($queryRaw.mock.calls[call]![4] as string) as Row;
    await repo.save("c1", [{ key: build, href: " https://Example.test/x y\n" }]);
    // A link alone ticks the item.
    expect(sent(0)).toEqual({ [build]: { done: true, href: "https://example.test/x%20y" } });
    await repo.save("c1", [
      { key: build, done: false },
      { key: ship, href: null },
      { key: learn, done: true },
    ]);
    // Unticking names no link, so the stored link is kept; a null link clears it alone.
    expect(sent(1)).toEqual({
      [build]: { done: false },
      [ship]: { href: null },
      [learn]: { done: true },
    });
    await repo.save("c1", [
      { key: build, done: true, href: link },
      { key: ship, done: false, href: null },
    ]);
    expect(sent(2)).toEqual({
      [build]: { done: true, href: link },
      [ship]: { done: false, href: null },
    });
    // 500 code points typed are accepted, however many UTF-16 units.
    const longest = `https://example.test/${"😀".repeat(10)}${"a".repeat(469)}`;
    await repo.save("c1", [{ key: build, href: longest }]);
    expect(sent(3)[build]).toEqual({ done: true, href: new URL(longest).href });
  });

  it("refuses what is not the course's own or not the validated shape, before asking the database", async () => {
    const { repo, $queryRaw } = fakeDb({ raw: [{ items: {} }] });
    const marker = "https://marker.example.test/";
    const refused: [string, unknown, string][] = [
      ["w99-none", [{ key: learn, done: true }], "not_found"],
      ["c1", [], "invalid"],
      ["c1", "learn", "invalid"],
      ["c1", { [learn]: { done: true } }, "invalid"],
      ["c3", many.map((item) => ({ key: item.key, done: true })), "invalid"],
      ["c1", [null], "invalid"],
      ["c1", ["learn"], "invalid"],
      ["c1", [{ key: "learn-ffffffffffff", done: true }], "invalid"],
      // Shaped like an id, but not one of this course's: refused.
      ["c1", [{ key: "d06", done: true }], "invalid"],
      ["c1", [{ key: "d99", done: true }], "invalid"],
      ["c1", [{ key: "D01", done: true }], "invalid"],
      ["c1", [{ key: " d01", done: true }], "invalid"],
      ["c1", [{ key: "__proto__", done: true }], "invalid"],
      ["c1", [{ key: "constructor", done: true }], "invalid"],
      ["c1", [{ key: "prototype", done: true }], "invalid"],
      ["c1", [{ key: "toString", done: true }], "invalid"],
      ["c1", [{ key: ["d01"], done: true }], "invalid"],
      [
        "c1",
        [
          { key: learn, done: true },
          { key: learn, done: false },
        ],
        "invalid",
      ],
      ["c1", [{ key: learn, done: "true" }], "invalid"],
      ["c1", [{ key: learn }], "invalid"],
      ["c1", [{ key: learn, done: true, note: "x" }], "invalid"],
      ["c1", [{ key: build, done: true, href: { href: marker } }], "invalid"],
      ["c1", [{ key: learn, done: true, href: marker }], "invalid"],
      ["c1", [{ key: read, done: true, href: marker }], "invalid"],
      ["c1", [{ key: watch, done: true, href: marker }], "invalid"],
      // A link with an untick in one change: the link would tick it.
      ["c1", [{ key: build, done: false, href: marker }], "invalid"],
      ["c1", [{ key: build, done: true, href: "http://marker.example.test/" }], "invalid"],
      ["c1", [{ key: build, href: "http://marker.example.test/" }], "invalid"],
      ["c1", [{ key: build, href: "" }], "invalid"],
      ["c1", [{ key: build, href: 42 }], "invalid"],
      // Over 500 code points typed; within 500, over 2,000 units once percent-encoded.
      ["c1", [{ key: build, href: `${marker}${"a".repeat(501 - marker.length)}` }], "invalid"],
      ["c1", [{ key: build, href: `${marker}${"é".repeat(400)}` }], "invalid"],
      // Clearing a link where an item has none to clear, and a change that names nothing.
      ["c1", [{ key: learn, href: null }], "invalid"],
      ["c1", [{ key: watch, done: true, href: null }], "invalid"],
      ["c1", [{ key: build }], "invalid"],
      ["c1", [{ key: build, done: null }], "invalid"],
      ["c1", [{ key: build, done: undefined, href: undefined }], "invalid"],
    ];
    for (const [course, changes, outcome] of refused) {
      const error = await repo
        .save(course, changes as Parameters<typeof repo.save>[1])
        .catch((e: unknown) => e);
      expect(error, JSON.stringify(changes).slice(0, 80)).toBeInstanceOf(ProgressRefusal);
      expect((error as ProgressRefusal).outcome).toBe(outcome);
      expect(String(error)).not.toContain("marker");
    }
    expect($queryRaw).not.toHaveBeenCalled();
    // Forty, the most a save may carry.
    await repo.save(
      "c3",
      many.slice(0, 40).map((item) => ({ key: item.key, done: true })),
    );
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });
});

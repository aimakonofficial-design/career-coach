import { describe, expect, it } from "vitest";
import { LOCK_KINDS, lockOf, type LockFacts } from "./progress";

// Plan for Phase 2, section 7.5 and 11.1: the lessons, the project and the practice of a
// course are closed until the previous course in the track is done, or the course itself
// is done; "done" is a passed quiz (decision 0011 Q17). Behind the `course-locks` flag.
const track = ["w01-a", "w02-b", "w03-c", "w04-d"];

const facts = (over: Partial<LockFacts> = {}): LockFacts => ({
  admin: false,
  planLocked: false,
  locksOn: true,
  tracks: [track],
  done: new Set<string>(),
  ...over,
});

const previous = (courseId: string) => ({ kind: "previous-course", courseId });

describe("lockOf: the previous-course lock", () => {
  it("the first course of a track is never locked", () => {
    expect(lockOf("w01-a", facts())).toBeNull();
  });

  it("a middle and the last course are locked by the course before them, which the reason names", () => {
    expect(lockOf("w02-b", facts())).toEqual(previous("w01-a"));
    expect(lockOf("w03-c", facts())).toEqual(previous("w02-b"));
    expect(lockOf("w04-d", facts())).toEqual(previous("w03-c"));
  });

  it("a chain: each pass opens the next course and only that one", () => {
    const done = new Set<string>();
    expect(lockOf("w02-b", facts({ done }))).toEqual(previous("w01-a"));
    done.add("w01-a");
    expect(lockOf("w02-b", facts({ done }))).toBeNull();
    expect(lockOf("w03-c", facts({ done }))).toEqual(previous("w02-b"));
    done.add("w02-b");
    expect(lockOf("w03-c", facts({ done }))).toBeNull();
    expect(lockOf("w04-d", facts({ done }))).toEqual(previous("w03-c"));
  });

  it("test-out out of order: a course done by its own quiz is open, and opens the next one, with nothing before it done", () => {
    const done = new Set(["w03-c"]);
    expect(lockOf("w03-c", facts({ done }))).toBeNull();
    expect(lockOf("w04-d", facts({ done }))).toBeNull();
    // What came before stays locked: a later pass does not open earlier courses.
    expect(lockOf("w02-b", facts({ done }))).toEqual(previous("w01-a"));
  });

  it("phases are one order: the first course of a later phase follows the last of the one before", () => {
    // The access layer flattens a track's phases in order before asking.
    const tracks = [["w01-a", "w02-b", /* phase 2 */ "w03-c"]];
    expect(lockOf("w03-c", facts({ tracks }))).toEqual(previous("w02-b"));
    expect(lockOf("w03-c", facts({ tracks, done: new Set(["w02-b"]) }))).toBeNull();
  });

  it("a course in two tracks is open when it is open in either; the reason names the first track's", () => {
    const other = ["w09-x", "w03-c"];
    expect(lockOf("w03-c", facts({ tracks: [track, other] }))).toEqual(previous("w02-b"));
    expect(lockOf("w03-c", facts({ tracks: [other, track] }))).toEqual(previous("w09-x"));
    expect(lockOf("w03-c", facts({ tracks: [track, other], done: new Set(["w09-x"]) }))).toBeNull();
    expect(lockOf("w03-c", facts({ tracks: [track, other], done: new Set(["w02-b"]) }))).toBeNull();
    // First in one of them: open whatever the other says.
    expect(lockOf("w03-c", facts({ tracks: [track, ["w03-c", "w01-a"]] }))).toBeNull();
  });

  it("only the learner's own tracks count: a track they are not enrolled in neither locks nor opens", () => {
    // In a track the learner is not enrolled in, w03-c follows w09-x, which is done. The
    // access layer passes only enrolled tracks, so that order is not asked about.
    const enrolled = [track];
    expect(lockOf("w03-c", facts({ tracks: enrolled, done: new Set(["w09-x"]) }))).toEqual(
      previous("w02-b"),
    );
  });

  it("a course in none of the learner's tracks has no lock: whether it may be opened at all is the access layer's question", () => {
    expect(lockOf("w99-z", facts())).toBeNull();
    expect(lockOf("w02-b", facts({ tracks: [] }))).toBeNull();
  });

  it("a track that names a course twice, or itself in a loop, is read once over and never hangs", () => {
    const looped = ["w02-b", "w01-a", "w02-b", "w01-a"];
    expect(lockOf("w02-b", facts({ tracks: [looped] }))).toBeNull();
    expect(lockOf("w01-a", facts({ tracks: [looped] }))).toEqual(previous("w02-b"));
    const many = Array.from({ length: 100_000 }, (_, i) => `w${i}`);
    expect(lockOf("w99999", facts({ tracks: [many] }))).toEqual(previous("w99998"));
  });

  it("an admin is never locked", () => {
    for (const id of track) expect(lockOf(id, facts({ admin: true }))).toBeNull();
  });
});

describe("lockOf: the flag", () => {
  it("off means no lock of the previous-course kind for anyone, whatever is done", () => {
    for (const id of [...track, "w99-z"]) {
      expect(lockOf(id, facts({ locksOn: false }))).toBeNull();
      expect(lockOf(id, facts({ locksOn: false, done: new Set(["w01-a"]) }))).toBeNull();
    }
  });
});

describe("lockOf: the plan reason (reserved for Phases 3 and 4; never set in Phase 2)", () => {
  it("is checked before anything that is done, and a passed quiz leaves it standing", () => {
    const done = new Set(track);
    expect(lockOf("w02-b", facts({ planLocked: true, done }))).toEqual({ kind: "plan" });
    expect(lockOf("w01-a", facts({ planLocked: true, done }))).toEqual({ kind: "plan" });
  });

  it("does not depend on the course-locks flag", () => {
    expect(lockOf("w01-a", facts({ planLocked: true, locksOn: false }))).toEqual({ kind: "plan" });
  });

  it("an admin is not plan-locked either", () => {
    expect(lockOf("w02-b", facts({ planLocked: true, admin: true }))).toBeNull();
  });
});

describe("lockOf: the reasons", () => {
  it("come from a fixed list, and each carries only a kind and, for the previous course, its id", () => {
    expect(LOCK_KINDS).toEqual(["plan", "previous-course"]);
    const reasons = [lockOf("w02-b", facts()), lockOf("w02-b", facts({ planLocked: true }))];
    expect(reasons.map((reason) => reason && Object.keys(reason).sort())).toEqual([
      ["courseId", "kind"],
      ["kind"],
    ]);
    for (const reason of reasons) expect(LOCK_KINDS).toContain(reason?.kind);
  });
});

import type { DeliverableKind } from "@/content/types";
import type { PrismaClient } from "@/generated/prisma/client";
import { linkProblem, parseLink } from "@/lib/project-link";
import { ProgressRefusal } from "./lesson-progress";

type Db = Pick<PrismaClient, "$queryRaw" | "project">;

/**
 * Where a course's checklist comes from: the compiled content (`contentFingerprints()` in
 * src/server/fingerprints.ts), one entry per English deliverable, in order, keyed by the
 * deliverable's id (plan item DK1). Undefined when the content has no such course, or its
 * ids break the rules.
 */
export type ProjectItemSource = {
  projectItems(courseId: string): readonly { key: string; kind: DeliverableKind }[] | undefined;
};
/**
 * One item a learner changes (decision 0027, P3): `done`, `href`, or both; a field not named
 * is kept. A typed link ticks the item unless `done` is given; null clears the link.
 */
export type ProjectChange = { key: string; done?: boolean; href?: string | null };
export type ProjectItem = { key: string; done: boolean; href: string | null };

const MAX_ITEMS = 40;
const LINKABLE: ReadonlySet<DeliverableKind> = new Set(["build", "ship"]);
const FIELDS: ReadonlySet<string> = new Set(["key", "done", "href"]);

const refuse = () => new ProgressRefusal("invalid", "projectsRepo: not a valid checklist change");

/**
 * A learner's project checklists, scoped to one user id: every statement names it, and
 * there is deliberately nothing here that reads or writes another user's rows. An item is
 * named by its deliverable's id in the content, and only the content's ids are ever written
 * or returned: a stored key the content no longer has (its deliverable was removed, or the
 * key is an old title-hash key such as `build-0123456789ab`) is not read, and is dropped at
 * the next save (plan section 5.1, item DK1). A caller's key is accepted only if it is one
 * of the course's own ids, never because it looks like one. Self-reported: a tick or a link is
 * never proof that anything was done or exists (section 4.5). Whether the learner may open
 * the course is the caller's question (`courseAccess`).
 */
export function projectsRepo(db: Db, userId: string, source: ProjectItemSource) {
  if (!userId) throw new Error("projectsRepo requires a user id");

  /**
   * Every item of the course, in the content's order, as stored or not yet done. A link is
   * read only for an item whose kind is build or ship now (the key no longer holds the kind,
   * so an item may have changed kind since), and only if it parses to itself.
   */
  const list = (
    items: readonly { key: string; kind: DeliverableKind }[],
    stored: unknown,
  ): ProjectItem[] => {
    const map =
      stored !== null && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    return items.map(({ key, kind }) => {
      const value: unknown = Object.hasOwn(map, key) ? (map as Record<string, unknown>)[key] : null;
      const item = (value !== null && typeof value === "object" ? value : {}) as Record<
        string,
        unknown
      >;
      const href = parseLink(item.href);
      return {
        key,
        done: item.done === true,
        href: LINKABLE.has(kind) && href === item.href ? href : null,
      };
    });
  };

  return {
    /** This learner's checklist for a course: every item, or null for a course not in the content. */
    async get(courseId: string): Promise<ProjectItem[] | null> {
      const items = source.projectItems(courseId);
      if (!items) return null;
      const row = await db.project.findUnique({
        where: { userId_courseId: { userId, courseId } },
        select: { items: true },
      });
      return list(items, row?.items);
    },

    /**
     * Changes up to forty items and answers the whole checklist. A change sets only the
     * fields it names: unticking keeps the link, clearing the link keeps the tick (P3). A
     * link is allowed only on a build or ship item, checked by `linkProblem` and stored as
     * `parseLink` writes it; with `done: false` it is refused. One statement merges each
     * item field by field into the stored object, so parallel saves all keep their change.
     */
    async save(courseId: string, changes: readonly ProjectChange[]): Promise<ProjectItem[]> {
      const items = source.projectItems(courseId);
      if (!items) throw new ProgressRefusal("not_found", "projectsRepo: no such course");
      const kinds = new Map(items.map((item) => [item.key, item.kind]));
      if (!Array.isArray(changes) || changes.length < 1 || changes.length > MAX_ITEMS)
        throw refuse();
      // Keys are written only after the Map has them, into an object with no prototype. A
      // null link stays in the change, so that the merge removes the stored one.
      const value: Record<string, { done?: boolean; href?: string | null }> = Object.create(null);
      for (const change of changes as unknown[]) {
        if (change === null || typeof change !== "object") throw refuse();
        const { key, done, href } = change as Record<string, unknown>;
        const kind = typeof key === "string" ? kinds.get(key) : undefined;
        const shaped = Object.keys(change).every((field) => FIELDS.has(field));
        if (!kind || !shaped || Object.hasOwn(value, key as string)) throw refuse();
        if (done !== undefined && typeof done !== "boolean") throw refuse();
        if (href === undefined) {
          if (done === undefined) throw refuse();
          value[key as string] = { done };
          continue;
        }
        if (!LINKABLE.has(kind)) throw refuse();
        if (href === null) {
          value[key as string] = done === undefined ? { href } : { done, href };
          continue;
        }
        const parsed =
          typeof href === "string" && linkProblem(href) === null ? parseLink(href.trim()) : null;
        if (!parsed || done === false) throw refuse();
        value[key as string] = { done: true, href: parsed };
      }
      const json = JSON.stringify(value);
      // Raw SQL because the merge must be one statement; every value is a bound parameter.
      // Each changed item is its stored object, if any, with the change's fields over it and
      // its null fields removed.
      const rows = await db.$queryRaw<{ items: unknown }[]>`
        INSERT INTO "projects" AS p
          ("id", "user_id", "course_id", "items", "created_at", "updated_at")
        VALUES (${crypto.randomUUID()}, ${userId}, ${courseId}, jsonb_strip_nulls(${json}::jsonb),
          timezone('UTC', now()), timezone('UTC', now()))
        ON CONFLICT ("user_id", "course_id") DO UPDATE SET
          "items" = (SELECT COALESCE(jsonb_object_agg(e."key", e."value"), '{}'::jsonb)
            FROM jsonb_each(p."items" || (SELECT jsonb_object_agg(c."key", jsonb_strip_nulls(
                CASE WHEN jsonb_typeof(p."items" -> c."key") = 'object'
                  THEN p."items" -> c."key" ELSE '{}'::jsonb END || c."value"))
              FROM jsonb_each(${json}::jsonb) AS c)) AS e
            WHERE e."key" = ANY(${[...kinds.keys()]}::text[])),
          "updated_at" = EXCLUDED."updated_at"
        WHERE p."user_id" = ${userId}
        RETURNING "items"`;
      const row = rows[0];
      if (!row) throw new Error("projectsRepo: the checklist was not returned");
      return list(items, row.items);
    },
  };
}

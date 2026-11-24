import type { CourseSource, Deliverable, DeliverableKind } from "./types";

/** As `maxItems` in course.schema.json: a save carries at most 40 changes. */
const MAX_DELIVERABLES = 40;
const SHAPE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/**
 * The schema's `$defs/deliverableId`, again, for the server (plan item DK1, rule 6): 2 to
 * 24 characters, lowercase words of letters and digits joined by single hyphens, starting
 * with a letter, holding a digit. tests/deliverable-id.test.ts holds the two equal.
 */
export const isDeliverableId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length >= 2 &&
  value.length <= 24 &&
  SHAPE.test(value) &&
  /[0-9]/.test(value);

/**
 * A course's checklist from its English deliverables: each item's key is its id, nothing
 * else, so a changed title or a new order keeps every learner's ticks. Undefined, so no
 * checklist at all, when the list is missing or breaks a rule the validator enforces (an id
 * malformed or repeated, more than 40 items): the server never passes such ids through.
 */
export function checklistOf(
  deliverables: readonly Pick<Deliverable, "id" | "kind">[] | undefined,
): { key: string; kind: DeliverableKind }[] | undefined {
  if (!deliverables || deliverables.length > MAX_DELIVERABLES) return undefined;
  const seen = new Set<string>();
  for (const { id } of deliverables) {
    if (!isDeliverableId(id) || seen.has(id)) return undefined;
    seen.add(id);
  }
  return deliverables.map(({ id, kind }) => ({ key: id, kind }));
}

/**
 * Every course and locale whose deliverables give no checklist, for `pnpm content:build` to
 * stop on: the validator should already have refused them, so one here means the schema and
 * `isDeliverableId` disagree, and the build must not ship a course without its checklist.
 */
export function checklistProblems(
  courses: readonly { id: string; course: CourseSource | null }[],
): string[] {
  return courses.flatMap(({ id, course }) =>
    Object.entries(course?.deliverables ?? {})
      .filter(([, list]) => !checklistOf(list))
      .map(([locale]) => `${id} · deliverables.${locale}: the ids give no checklist`),
  );
}

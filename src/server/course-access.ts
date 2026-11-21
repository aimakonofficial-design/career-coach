import "server-only";
import { cache } from "react";
import type { ContentLocale } from "@/content/types";
import type { ContentStore } from "./content";
import { content } from "./content";
import { db } from "./db";
import { enrollmentsRepo } from "./repositories/enrollments";
import { usersRepo } from "./repositories/users";

/** The part of the content store a page may use, for one signed-in user. */
export type CourseAccess = Pick<ContentStore, "getCourse" | "getScreens" | "getScreen">;

type Deps = {
  /** The signed-in user's role, or null when there is no such user. */
  role(): Promise<"learner" | "mentor" | "admin" | null>;
  /** Ids of the tracks the user is enrolled in. */
  trackIds(): Promise<string[]>;
  store: Pick<ContentStore, "getCourse" | "getScreens" | "getScreen" | "getTrack">;
};

/**
 * Which courses a user may open (owner decision, docs/decisions/0010): the courses of
 * the tracks they are enrolled in, or every course for an admin. A course the user may
 * not open is answered exactly like one that does not exist (null, which pages turn into
 * "not found"), so nothing reveals that a course or an internal track is there.
 */
export async function buildCourseAccess(deps: Deps): Promise<CourseAccess> {
  const { store } = deps;
  const role = await deps.role();
  let may: (courseId: string) => boolean = () => false;
  if (role === "admin") {
    may = () => true;
  } else if (role !== null) {
    const open = new Set<string>();
    for (const trackId of await deps.trackIds()) {
      // An enrolment is the permission, so internal tracks count here.
      const track = store.getTrack(trackId, { internal: true });
      for (const phase of track?.phases ?? []) for (const id of phase.courses) open.add(id);
    }
    may = (courseId) => open.has(courseId);
  }
  return {
    getCourse: (locale: ContentLocale, id) => (may(id) ? store.getCourse(locale, id) : null),
    getScreens: (locale: ContentLocale, id) => (may(id) ? store.getScreens(locale, id) : null),
    getScreen: (locale: ContentLocale, id, n) => (may(id) ? store.getScreen(locale, id, n) : null),
  };
}

/**
 * The content a signed-in user may read. Pages use this and never the content store
 * itself. Looked up once per request, however many times a page and its metadata ask.
 */
export const courseAccess = cache((userId: string): Promise<CourseAccess> => {
  return buildCourseAccess({
    role: async () => (await usersRepo(db, userId).getSelf())?.role ?? null,
    trackIds: () => enrollmentsRepo(db, userId).trackIds(),
    store: content(),
  });
});

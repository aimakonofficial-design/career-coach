import { createHash } from "node:crypto";
import type { Deliverable } from "./types";

/**
 * The key of a project checklist item (plan for Phase 2, sections 5.1 and 7.4): the
 * deliverable's kind and the first 12 hex characters of the SHA-256 of its English title.
 * Made only from the content, never taken from a request. Not secret: a page may hold it.
 * A changed English title or kind gives a new key, and the learner's tick on the old one is
 * no longer shown (plan section 5.1: dropped at the next save).
 */
export const deliverableKey = (english: Pick<Deliverable, "kind" | "title">): string =>
  `${english.kind}-${createHash("sha256").update(english.title, "utf8").digest("hex").slice(0, 12)}`;

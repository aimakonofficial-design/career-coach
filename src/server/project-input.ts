import { z } from "zod";
import { LINK_MAX_UNITS, linkProblem } from "@/lib/project-link";
import { courseId, user } from "./lesson-input";

// What saveProject accepts (plan item J1a): one checklist item, named by its deliverable's id,
// and the fields that change (decision 0027, P3). Strict. The key is checked for its form
// only: the repository accepts the course's own ids and nothing else. A link is the shared
// check's (`linkProblem`): more than 1,000 UTF-16 units, too long or bad is `invalid`.
export const projectInput = z.strictObject({
  courseId,
  key: z.string().min(1).max(24),
  done: z.boolean().optional(),
  href: z
    .string()
    .max(LINK_MAX_UNITS)
    .refine((text) => linkProblem(text) === null)
    .nullable()
    .optional(),
  user,
});

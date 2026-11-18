import type { Finding } from "../findings";
import type { ContentTree } from "../tree";
import { courseRules } from "./course";
import { practiceRules } from "./practice";
import { quizRules } from "./quiz";

/** Cross-file rules that need no file access and run no code (plan section 5.1: C, Q, P). */
export function structureRules(tree: ContentTree): Finding[] {
  return [
    ...courseRules(tree),
    ...tree.courses.flatMap((entry) => [...quizRules(entry), ...practiceRules(entry)]),
  ];
}

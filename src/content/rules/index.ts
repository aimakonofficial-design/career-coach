import type { Finding } from "../findings";
import type { HostList } from "../host-list";
import type { ContentTree } from "../tree";
import { courseRules } from "./course";
import { htmlRules } from "./html";
import { landingRules } from "./landing";
import { linkRules } from "./links";
import { practiceRules } from "./practice";
import { quizRules } from "./quiz";
import { screenRules } from "./screens";

export type StructureOptions = {
  /** Hosts a link may point to, and http exceptions (validation/hosts.json). */
  hostList: HostList;
};

/**
 * Rules that need no file access and run no code (plan section 5.1: C, Q, P, S, H, U).
 * The live "is this link alive" check is a separate command; nothing here uses the network.
 */
export function structureRules(tree: ContentTree, options: StructureOptions): Finding[] {
  return [
    ...courseRules(tree),
    ...tree.courses.flatMap((entry) => [
      ...quizRules(entry),
      ...practiceRules(entry),
      ...screenRules(entry),
      ...htmlRules(entry),
      ...linkRules(entry, options.hostList),
    ]),
    ...landingRules(tree.landing, options.hostList),
  ];
}

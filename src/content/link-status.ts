/**
 * Rule U4 (plan phase 2, section 6.3): a link the weekly link check found dead is a
 * warning. The results file (`.content/link-status.json`, written by
 * `pnpm content:check-urls`) reaches a pull request's job from the Actions cache, so it
 * is untrusted input: it is parsed strictly, it can only add or remove U4 warnings, and
 * what is printed is the content's own URL and a validated date, never its strings.
 */
import type { Finding } from "./findings";
import type { HostList } from "./host-list";
import { collectLinks } from "./link-check";
import type { ContentTree } from "./tree";

/** Some 330 links make about 100 kB today; a file over this is not read. */
export const maxLinkStatusBytes = 1024 * 1024;
const maxResults = 20_000;
const maxUrlLength = 2048;
const day = 24 * 60 * 60 * 1000;
/** Older than this, the results say nothing about the content as it is now. */
const maxAgeMs = 14 * day;

/** The day of the check (YYYY-MM-DD) and the links it found dead. */
export type LinkStatus = { checkedAt: string; dead: Set<string> };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const states = new Set(["alive", "dead", "unverified"]);

/** The file's dead links, or null when it is not a recent, well-formed report. */
export function parseLinkStatus(text: string, now: Date): LinkStatus | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(data) || typeof data.checkedAt !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(data.checkedAt)) return null;
  const checked = new Date(data.checkedAt);
  // Rejects dates that do not exist, such as 31 February.
  if (Number.isNaN(checked.getTime()) || checked.toISOString() !== data.checkedAt) return null;
  const age = now.getTime() - checked.getTime();
  if (age > maxAgeMs || age < -day) return null;
  const { results } = data;
  if (!Array.isArray(results) || results.length > maxResults) return null;
  const dead = new Set<string>();
  for (const result of results) {
    if (!isObject(result) || typeof result.url !== "string") return null;
    if (result.url.length > maxUrlLength || typeof result.state !== "string") return null;
    if (!states.has(result.state)) return null;
    if (result.state === "dead") dead.add(result.url);
  }
  return { checkedAt: data.checkedAt.slice(0, 10), dead };
}

/** One warning for each file that uses a link the last check found dead. */
export function linkStatusRule(
  tree: ContentTree,
  hostList: HostList,
  status: LinkStatus | null,
): Finding[] {
  if (status === null) return [];
  return collectLinks(tree, hostList)
    .filter((use) => status.dead.has(use.url))
    .flatMap((use) =>
      use.files.map((file): Finding => ({
        level: "warning",
        rule: "U4",
        course: /^courses\/([^/]+)\//.exec(file)?.[1] ?? null,
        file,
        message: `${JSON.stringify(use.url)} was dead at the last link check (${status.checkedAt}). Replace it, or wait for the next check.`,
      })),
    );
}

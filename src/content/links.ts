import { scanHtml } from "./html-scan";
import { decodeEntities } from "./words";

/**
 * The targets of the real `<a href>` links in an HTML fragment, as a browser
 * would follow them: quoted or unquoted, entities decoded, edge spaces
 * removed. Text that only looks like a link, comments, and `data-href` are
 * not links.
 */
export function extractHrefs(html: string): string[] {
  const hrefs: string[] = [];
  for (const token of scanHtml(html)) {
    if (token.type !== "tag" || token.closing || token.name !== "a") continue;
    const href = token.attributes.get("href");
    if (href !== undefined) hrefs.push(decodeEntities(href).trim());
  }
  return hrefs;
}

export type LinkProblem = { level: "error" | "warning"; rule: "U1" | "U2" | "U3"; message: string };

/**
 * U1 a link is an absolute http(s) URL without credentials (or a #fragment inside a page)
 * U2 http:// instead of https:// (warning)
 * U3 the host is on the reviewed list of free hosts
 */
export function checkLink(href: string, freeHosts: ReadonlySet<string>): LinkProblem[] {
  if (href.startsWith("#") && href.length > 1) return [];
  const problem = (level: LinkProblem["level"], rule: LinkProblem["rule"], message: string) => ({
    level,
    rule,
    message,
  });
  // The URL parser also accepts "https:host/x", which a browser treats as a relative link.
  if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) {
    const message = `"${href}" is not an absolute web address; it must start with https:// (or http://)`;
    return [problem("error", "U1", message)];
  }
  const url = new URL(href);
  const problems: LinkProblem[] = [];
  if (url.username || url.password) {
    problems.push(problem("error", "U1", `"${href}" must not contain a user name or password`));
  }
  if (url.protocol === "http:") {
    const message = `"${href}" uses http://; use https:// if the site supports it`;
    problems.push(problem("warning", "U2", message));
  }
  if (!freeHosts.has(url.hostname)) {
    const message =
      `"${href}": host "${url.hostname}" is not on the list of free hosts. ` +
      "Confirm the resource is free, then add the host to validation/hosts.json";
    problems.push(problem("error", "U3", message));
  }
  return problems;
}

/** A host-list entry must be a bare lower-case host name, or it would never match a link. */
export const isHostName = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(value);

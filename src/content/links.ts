import type { HostList } from "./host-list";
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

export type LinkProblem = {
  level: "error" | "warning" | "info";
  rule: "U1" | "U2" | "U3";
  message: string;
};

/**
 * U1 a link is an absolute http(s) URL without credentials (or a #fragment inside a page)
 * U2 plain http:// is an error unless the host is a listed http exception (then info)
 * U3 the host is on the reviewed host list
 */
export function checkLink(href: string, list: HostList): LinkProblem[] {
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
  const listed = list.hosts.get(url.hostname);
  if (!listed) {
    const message =
      `"${href}": host "${url.hostname}" is not on the host list. ` +
      "Confirm the resource is free, then add the host to validation/hosts.json";
    problems.push(problem("error", "U3", message));
  } else if (listed.kind === "code-example") {
    const message =
      `"${href}": host "${url.hostname}" is listed as a placeholder for example code only; ` +
      "content must not link to it";
    problems.push(problem("error", "U3", message));
  }
  if (url.protocol === "http:") {
    if (list.httpExceptions.has(url.hostname)) {
      problems.push(problem("info", "U2", `"${href}" uses http:// (listed exception)`));
    } else {
      const message =
        `"${href}" uses http://. Use https://, or if the site has none, ` +
        'add the host to "http_exceptions" in validation/hosts.json with the reason';
      problems.push(problem("error", "U2", message));
    }
  }
  return problems;
}

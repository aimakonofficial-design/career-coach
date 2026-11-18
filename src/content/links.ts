/** Where the content links to. Only real `<a href>` links count, not text that looks like one. */
const anchorHref = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

export function extractHrefs(html: string): string[] {
  return [...html.matchAll(anchorHref)].map((match) =>
    (match[1] ?? match[2] ?? "").replace(/&amp;/g, "&"),
  );
}

export type LinkProblem = { level: "error" | "warning"; rule: "U1" | "U2" | "U3"; message: string };

/**
 * U1 a link is an absolute http(s) URL without credentials (or a #fragment inside a page)
 * U2 http:// instead of https:// (warning)
 * U3 the host is on the reviewed list of free hosts
 */
export function checkLink(href: string, freeHosts: ReadonlySet<string>): LinkProblem[] {
  if (href.startsWith("#") && href.length > 1) return [];
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return [{ level: "error", rule: "U1", message: `"${href}" is not an absolute web address` }];
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    const message = `"${href}" must start with https:// (or http://)`;
    return [{ level: "error", rule: "U1", message }];
  }
  const problems: LinkProblem[] = [];
  if (url.username || url.password) {
    problems.push({
      level: "error",
      rule: "U1",
      message: `"${href}" must not contain a user name or password`,
    });
  }
  if (url.protocol === "http:") {
    problems.push({
      level: "warning",
      rule: "U2",
      message: `"${href}" uses http://; use https:// if the site supports it`,
    });
  }
  if (!freeHosts.has(url.hostname)) {
    problems.push({
      level: "error",
      rule: "U3",
      message: `new host "${url.hostname}": confirm the resource is free, then add the host to content/validation/hosts.json`,
    });
  }
  return problems;
}

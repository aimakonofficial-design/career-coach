/**
 * The live link check: is each linked page still there? It needs the network,
 * so it is not part of `content:validate` and never runs on an ordinary pull
 * request. It runs weekly and when content changes (owner decision), and keeps
 * its results in `.content/link-status.json`.
 */
import type { HostList } from "./host-list";
import { checkLink, extractHrefs } from "./links";
import type { ContentTree } from "./tree";

export type LinkUse = { url: string; files: string[] };

/** Every distinct external link that passes the offline rules, with the files that use it. */
export function collectLinks(tree: ContentTree, hostList: HostList): LinkUse[] {
  const uses = new Map<string, Set<string>>();
  const add = (url: string, file: string) => {
    if (url.startsWith("#")) return;
    // Only request what the offline rules accept: absolute http(s), no credentials, listed host.
    if (checkLink(url, hostList).some((problem) => problem.level === "error")) return;
    if (!uses.has(url)) uses.set(url, new Set());
    uses.get(url)!.add(file);
  };
  for (const entry of tree.courses) {
    const dir = `courses/${entry.id}`;
    for (const deliverables of Object.values(entry.course?.deliverables ?? {})) {
      for (const d of deliverables)
        for (const [, url] of d.resources) add(url, `${dir}/course.json`);
    }
    for (const [locale, html] of Object.entries(entry.lessonHtml)) {
      for (const href of extractHrefs(html)) add(href, `${dir}/lesson.${locale}.html`);
    }
    for (const [locale, screens] of Object.entries(entry.screens)) {
      for (const screen of screens) {
        const fields = [
          screen.concept,
          ...(screen.example?.explain ?? []),
          ...(screen.exercise?.instructions ?? []),
        ];
        for (const html of fields) {
          for (const href of extractHrefs(html)) add(href, `${dir}/screens.${locale}.json`);
        }
      }
    }
  }
  for (const [locale, landing] of Object.entries(tree.landing ?? {})) {
    for (const html of landing.instructions) {
      for (const href of extractHrefs(html)) add(href, `landing/exercise.${locale}.json`);
    }
  }
  return [...uses]
    .map(([url, files]) => ({ url, files: [...files].sort() }))
    .sort((a, b) => (a.url < b.url ? -1 : 1));
}

/**
 * alive: the page answered. dead: it is gone (404, 410) or its host does not
 * exist. unverified: the site refused or failed (403, 429, 5xx, timeout),
 * which many sites do to automated requests, so it is not proof of anything.
 */
export type LinkState = "alive" | "dead" | "unverified";
export type LinkResult = {
  url: string;
  state: LinkState;
  /** HTTP status, or a short reason such as "timeout" or "host not found". */
  detail: string;
  /** For a link on a listed http exception host: does the same address answer over https? */
  httpsWorks?: boolean;
};

export type Fetcher = (
  url: string,
  init: {
    method: "HEAD" | "GET";
    redirect: "manual";
    signal: AbortSignal;
    headers: Record<string, string>;
  },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  /** Only the status is used; the body is cancelled unread. */
  body?: { cancel(): Promise<void> } | null;
}>;

export type CheckOptions = {
  fetcher: Fetcher;
  timeoutMs?: number;
  /** Extra attempts after a failure that might be temporary. */
  retries?: number;
  perHost?: number;
  overall?: number;
  /** Waits between retries; injectable so tests do not sleep. */
  sleep?: (ms: number) => Promise<void>;
};

// A generic name: it says what the request is for and nothing about who sends it.
const userAgent = "course-link-checker/1.0 (checks that links in course material still work)";
const maxRedirects = 5;

type Probe = { state: LinkState; detail: string; temporary: boolean; finalUrl?: string };

/**
 * A redirect may lead to another site (a CDN, a new domain) but never to this machine or
 * its network: an address given as numbers, `localhost`, or a name without a dot.
 */
function isLocalTarget(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".") ||
    /^[0-9.]+$/.test(host) ||
    host.includes(":")
  );
}

function classify(status: number): Probe {
  if (status >= 200 && status < 300)
    return { state: "alive", detail: String(status), temporary: false };
  if (status === 404 || status === 410)
    return { state: "dead", detail: String(status), temporary: false };
  const temporary = status === 429 || status >= 500;
  return { state: "unverified", detail: String(status), temporary };
}

async function probe(
  url: string,
  method: "HEAD" | "GET",
  options: Required<CheckOptions>,
): Promise<Probe> {
  let current = url;
  const origin = new URL(url).hostname;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await options.fetcher(current, {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": userAgent, accept: "*/*" },
      });
      void response.body?.cancel().catch(() => undefined);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        const next = new URL(location, current);
        if (next.protocol !== "https:" && next.protocol !== "http:") {
          return { state: "unverified", detail: `redirects to ${next.protocol}`, temporary: false };
        }
        if (next.hostname !== origin && isLocalTarget(next.hostname)) {
          return { state: "unverified", detail: "redirects to a local address", temporary: false };
        }
        current = next.href;
        continue;
      }
      return { ...classify(response.status), finalUrl: current };
    } catch (error) {
      // Node's fetch wraps the network error; with several addresses tried it is an AggregateError.
      const cause = (error as { cause?: { code?: string; errors?: { code?: string }[] } }).cause;
      const code = cause?.code ?? cause?.errors?.[0]?.code;
      if (controller.signal.aborted)
        return { state: "unverified", detail: "timeout", temporary: true };
      if (code === "ENOTFOUND") return { state: "dead", detail: "host not found", temporary: true };
      return { state: "unverified", detail: code ?? "connection failed", temporary: true };
    } finally {
      clearTimeout(timer);
      // The status is all that is needed: stop the transfer, so a large or endless body
      // is never downloaded and the process is not kept alive by it.
      controller.abort();
    }
  }
  return { state: "unverified", detail: "too many redirects", temporary: false };
}

async function checkOne(url: string, options: Required<CheckOptions>): Promise<Probe> {
  let last: Probe = { state: "unverified", detail: "not checked", temporary: true };
  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    if (attempt > 0) await options.sleep(1000 * 2 ** (attempt - 1));
    last = await probe(url, "HEAD", options);
    // Some servers reject HEAD or answer it differently; a GET settles it.
    if (last.state !== "alive") last = await probe(url, "GET", options);
    if (!last.temporary) break;
  }
  return last;
}

/** Runs tasks with at most `overall` at once and at most `perHost` per host. */
async function runLimited<T>(
  items: readonly string[],
  limits: { perHost: number; overall: number },
  task: (url: string) => Promise<T>,
): Promise<T[]> {
  const results = new Array<T>(items.length);
  const busy = new Map<string, number>();
  const waiting = items.map((url, index) => ({ url, index, host: new URL(url).host }));
  let active = 0;
  await new Promise<void>((resolve) => {
    const pump = () => {
      if (waiting.length === 0 && active === 0) return resolve();
      for (let i = 0; i < waiting.length && active < limits.overall;) {
        const next = waiting[i]!;
        if ((busy.get(next.host) ?? 0) >= limits.perHost) {
          i += 1;
          continue;
        }
        waiting.splice(i, 1);
        active += 1;
        busy.set(next.host, (busy.get(next.host) ?? 0) + 1);
        void task(next.url).then((value) => {
          results[next.index] = value;
          active -= 1;
          busy.set(next.host, busy.get(next.host)! - 1);
          pump();
        });
      }
    };
    pump();
  });
  return results;
}

export async function checkLinks(
  urls: readonly string[],
  hostList: HostList,
  given: CheckOptions,
): Promise<LinkResult[]> {
  const options: Required<CheckOptions> = {
    timeoutMs: 10_000,
    retries: 2,
    perHost: 2,
    overall: 8,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...given,
  };
  return runLimited(urls, options, async (url): Promise<LinkResult> => {
    const { state, detail } = await checkOne(url, options);
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" || !hostList.httpExceptions.has(parsed.hostname)) {
      return { url, state, detail };
    }
    // An http exception: report when the https address works, so the link can be upgraded.
    parsed.protocol = "https:";
    const secure = await checkOne(parsed.href, options);
    // "Works" means it answers and stays on https: a site that bounces https back to http
    // cannot be upgraded.
    const stays = secure.finalUrl !== undefined && new URL(secure.finalUrl).protocol === "https:";
    return { url, state, detail, httpsWorks: secure.state === "alive" && stays };
  });
}

/**
 * validation/hosts.json: which hosts content may link to, and which of them
 * may be linked over plain http. Reviewed by people; the validator only reads it.
 */
export const hostKinds = ["free-resource", "career-resource", "provider", "code-example"] as const;
export type HostKind = (typeof hostKinds)[number];

export type HostList = {
  hosts: ReadonlyMap<string, { kind: HostKind; note: string }>;
  /** host -> the reason plain http is accepted for it */
  httpExceptions: ReadonlyMap<string, string>;
};

const topLevelKeys = [
  "description",
  "review",
  "reviewed_by",
  "reviewed_on",
  "policy",
  "hosts",
  "http_exceptions",
];
/**
 * A host as it appears in example code may be a single label or carry a port
 * (localhost:8000). Such hosts are recorded so reviewers know they are
 * placeholders; a link to a code-example host is an error (rule U3).
 */
const codeExampleHost =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?$/;
const hostName = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function requireHostName(host: string, kind?: HostKind): void {
  if (hostName.test(host)) return;
  const port = /:([0-9]+)$/.exec(host)?.[1];
  const validPort = port === undefined || (Number(port) >= 1 && Number(port) <= 65535);
  if (codeExampleHost.test(host) && validPort) {
    if (kind === "code-example") return;
    throw new Error(
      `${JSON.stringify(host)}: a host without a dot, or with a port, is allowed only for kind ` +
        '"code-example" (a host that appears in example code, never as a link)',
    );
  }
  throw new Error(
    `${JSON.stringify(host)} is not a host name. Write it bare and in lower case, ` +
      'like "docs.python.org" (no https://, no path, no spaces)',
  );
}

/** Throws an Error with a one-line, author-readable message when the file is malformed. */
export function parseHostList(data: unknown): HostList {
  if (!isRecord(data) || !isRecord(data.hosts)) {
    throw new Error('must contain "hosts": an object with one entry per host name');
  }
  for (const key of ["description", "review", "reviewed_by", "policy"]) {
    if (key in data && typeof data[key] !== "string") throw new Error(`"${key}" must be text`);
  }
  if ("reviewed_on" in data && !/^\d{4}-\d{2}-\d{2}$/.test(String(data.reviewed_on))) {
    throw new Error('"reviewed_on" must be a date written as YYYY-MM-DD');
  }
  const unknown = Object.keys(data).find((key) => !topLevelKeys.includes(key));
  if (unknown !== undefined) {
    throw new Error(`unknown key "${unknown}"; the keys are ${topLevelKeys.join(", ")}`);
  }
  const hosts = new Map<string, { kind: HostKind; note: string }>();
  for (const [host, entry] of Object.entries(data.hosts)) {
    const kind = isRecord(entry) ? entry.kind : undefined;
    if (!hostKinds.includes(kind as HostKind)) {
      throw new Error(`host "${host}" needs "kind": one of ${hostKinds.join(", ")}`);
    }
    requireHostName(host, kind as HostKind);
    const note = (entry as Record<string, unknown>).note ?? "";
    if (typeof note !== "string") throw new Error(`host "${host}": "note" must be text`);
    hosts.set(host, { kind: kind as HostKind, note });
  }

  const exceptions = data.http_exceptions ?? {};
  if (!isRecord(exceptions)) {
    throw new Error('"http_exceptions" must be an object: host name -> reason');
  }
  const httpExceptions = new Map<string, string>();
  for (const [host, reason] of Object.entries(exceptions)) {
    requireHostName(host);
    if (typeof reason !== "string" || reason.trim() === "") {
      throw new Error(`http exception "${host}" needs a reason`);
    }
    const listed = hosts.get(host);
    if (!listed) {
      throw new Error(`http exception "${host}" is not in "hosts"; add the host there first`);
    }
    if (listed.kind === "code-example") {
      throw new Error(
        `http exception "${host}" is a code-example host, which content never links to`,
      );
    }
    httpExceptions.set(host, reason);
  }
  return { hosts, httpExceptions };
}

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
/** A host as it appears in example code may be a single label or carry a port (localhost:8000). */
const codeExampleHost =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:[0-9]{1,5})?$/;
const hostName = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function requireHostName(host: string, allowCodeExampleForm = false): void {
  if (hostName.test(host) || (allowCodeExampleForm && codeExampleHost.test(host))) return;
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
  const unknown = Object.keys(data).find((key) => !topLevelKeys.includes(key));
  if (unknown !== undefined) {
    throw new Error(`unknown key "${unknown}"; the keys are ${topLevelKeys.join(", ")}`);
  }
  const hosts = new Map<string, { kind: HostKind; note: string }>();
  for (const [host, entry] of Object.entries(data.hosts)) {
    const kind = isRecord(entry) ? entry.kind : undefined;
    // Only a host that appears in example code may be "localhost" or carry a port:
    // links are matched by host name alone, so such an entry could never match a link.
    requireHostName(host, kind === "code-example");
    if (!hostKinds.includes(kind as HostKind)) {
      throw new Error(`host "${host}" needs "kind": one of ${hostKinds.join(", ")}`);
    }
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
    if (!hosts.has(host)) {
      throw new Error(`http exception "${host}" is not in "hosts"; add the host there first`);
    }
    httpExceptions.set(host, reason);
  }
  return { hosts, httpExceptions };
}

import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import * as Sentry from "@sentry/nextjs";
import { AuthError } from "next-auth";
import { now } from "./clock";
import { getEnv, isLocalStage, type SignInLimits } from "./env";
import { signInAttemptsRepo } from "./repositories/sign-in-attempts";

// The sign-in limit (plan for Phase 2, section 6.1), checked where the email is sent
// (auth.ts), so Auth.js's own endpoint is limited too. An email address over its limit is
// dropped silently, so nobody learns that someone asked for it; a lock-out is hidden, not
// prevented.

const HOUR = 3600;

/** A visible refusal. An Auth.js error, so signIn() in a server action rethrows it. */
export class SignInLimited extends AuthError {
  static kind = "signIn";
  constructor(
    readonly scope: "ip" | "global",
    readonly retryAt: Date,
  ) {
    // Never the address or the client's IP: Auth.js logs this message.
    super(`Too many sign-in emails were asked for (${scope})`);
    this.name = "SignInLimited";
  }
}

export const isSignInLimited = (error: unknown): error is SignInLimited =>
  error instanceof SignInLimited;

export type SignInLimitDeps = {
  hit: ReturnType<typeof signInAttemptsRepo>["hit"];
  sweep: ReturnType<typeof signInAttemptsRepo>["sweep"];
  key: string;
  limits: SignInLimits;
  ipHeader: string | undefined;
  /** Tell Sentry, once a window, of requests in the shared bucket (staging and production). */
  reportShared: boolean;
  now: () => Date;
  report: (message: string) => void;
};

/**
 * What the client-address header says, as the key to count: exactly one IPv4 or IPv6
 * address (an IPv6 one by its /64, an IPv4-mapped one as IPv4). Anything else, a list, a
 * port or brackets included, is "" (the shared bucket): a list is never split.
 */
export function clientAddress(value: string | null): string {
  const text = (value ?? "").trim();
  const version = isIP(text);
  if (version === 4) return text;
  if (version !== 6) return "";
  const address = text.replace(/%.*$/, "");
  let hex = address.toLowerCase();
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(hex);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    hex = `${hex.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = hex.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  const words = groups.map((group) => parseInt(group, 16).toString(16));
  // IPv4-mapped, dotted or in hex (::ffff:c000:201): the IPv4 address it carries.
  if (words.slice(0, 6).join(":") === "0:0:0:0:0:ffff") {
    return words
      .slice(6)
      .flatMap((word) => [parseInt(word, 16) >> 8, parseInt(word, 16) & 255])
      .join(".");
  }
  return `${words.slice(0, 4).join(":")}::/64`;
}

/**
 * Counts one sign-in email asked for, and answers "send" or "drop" (an address over its
 * limit), or throws SignInLimited (the client address or the whole site over its limit).
 * The address comes last, so a refusal is the same answer for every address and counts
 * nothing further. Anything the counting throws reaches the caller; no email is sent.
 */
export async function limitSignIn(
  identifier: string,
  headers: Headers,
  deps: SignInLimitDeps,
): Promise<"send" | "drop"> {
  const at = deps.now();
  await deps.sweep(at);
  const hash = (purpose: string, text: string) =>
    createHmac("sha256", deps.key).update(`${purpose}\u0000${text}`).digest("hex");

  const ip = clientAddress(deps.ipHeader ? headers.get(deps.ipHeader) : null);
  const byIp = await deps.hit("ip", hash("ip", ip), deps.limits["ip-hour"], HOUR, at);
  if (ip === "" && deps.reportShared && byIp.count === 1) {
    deps.report(
      "Sign-in emails: a request without one client address was counted in the shared bucket",
    );
  }
  if (!byIp.allowed) throw new SignInLimited("ip", byIp.retryAt);

  const limit = deps.limits["global-hour"];
  const all = await deps.hit("global", hash("global", ""), limit, HOUR, at);
  if (!all.allowed) {
    if (all.count === limit + 1) deps.report("Sign-in emails: the site's hourly limit was reached");
    throw new SignInLimited("global", all.retryAt);
  }

  const address = (window: "address-15m" | "address-day", seconds: number) =>
    deps.hit("address", hash(window, identifier), deps.limits[window], seconds, at);
  const short = await address("address-15m", 900);
  const day = await address("address-day", 86_400);
  return short.allowed && day.allowed ? "send" : "drop";
}

/** The page's alert for a refusal in the address (`query`), if it is one the action wrote. */
export function refusalOf(query: Record<string, string | string[] | undefined>, at: Date) {
  const { error, scope, until } = query;
  if (error !== "limited" || (scope !== "ip" && scope !== "global")) return null;
  const kind: "ip" | "global" = scope;
  const time = typeof until === "string" ? Date.parse(until) : NaN;
  if (Number.isNaN(time) || new Date(time).toISOString() !== until) return null;
  if (time < at.getTime() || time > at.getTime() + HOUR * 1000) return null;
  return { scope: kind, until };
}

/** signIn() answered without throwing: its address carries `error` when nothing was sent. */
export const signInFailed = (to: unknown): boolean =>
  typeof to !== "string" || new URL(to, "http://site.invalid").searchParams.has("error");

/** Used only on development and test, where SIGN_IN_LIMIT_KEY may be unset (env.ts). */
let localKey: string | undefined;

/** limitSignIn with the server's clock, configuration and Sentry; `db` comes from auth.ts. */
export function signInLimit(
  db: Parameters<typeof signInAttemptsRepo>[0],
  identifier: string,
  headers: Headers,
): Promise<"send" | "drop"> {
  const env = getEnv();
  const repo = signInAttemptsRepo(db);
  return limitSignIn(identifier, headers, {
    hit: repo.hit,
    sweep: repo.sweep,
    key: env.SIGN_IN_LIMIT_KEY ?? (localKey ??= randomBytes(32).toString("hex")),
    limits: env.SIGN_IN_LIMITS,
    ipHeader: env.CLIENT_IP_HEADER,
    reportShared: !isLocalStage(env),
    now,
    report: (message) => void Sentry.captureMessage(message, "warning"),
  });
}

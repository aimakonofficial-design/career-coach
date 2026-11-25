import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import * as Sentry from "@sentry/nextjs";
import { AuthError } from "next-auth";
import { now } from "./clock";
import { getEnv, type SignInLimits } from "./env";
import { signInAttemptsRepo } from "./repositories/sign-in-attempts";

/**
 * The sign-in limit (plan for Phase 2, section 6.1), checked where the email is sent
 * (auth.ts, sendVerificationRequest), so a request straight to Auth.js's endpoint is
 * limited too. Per client address: refused visibly. For the whole site: refused visibly,
 * and Sentry hears of it. Per email address: dropped silently, so that nobody can learn
 * whether someone asked for an address, or see that a victim's address is locked out.
 */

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
  key: string;
  limits: SignInLimits;
  ipHeader: string | undefined;
  now: () => Date;
  report: (message: string) => void;
};

/**
 * What the client-address header says, as the key to count: an IPv6 address by its /64,
 * an IPv4-mapped one as IPv4, anything else as it is. Empty means the shared bucket.
 */
export function clientAddress(value: string | null): string {
  const text = (value ?? "").trim();
  const address = text.replace(/%.*$/, "");
  if (isIP(address) !== 6) return text;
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
  if (words.slice(0, 6).join(":") === "0:0:0:0:0:ffff" && v4) return v4.slice(1).join(".");
  return `${words.slice(0, 4).join(":")}::/64`;
}

/**
 * Counts one sign-in email asked for, and answers "send" or "drop" (an address over its
 * limit), or throws SignInLimited (a client address or the whole site over its limit).
 * Order: the client address first, so its refusal costs no address or site allowance; then
 * the address, so a dropped email never counts against the site. Anything the counting
 * throws reaches the caller, and no email is sent.
 */
export async function limitSignIn(
  identifier: string,
  headers: Headers,
  deps: SignInLimitDeps,
): Promise<"send" | "drop"> {
  const at = deps.now();
  const hash = (purpose: string, text: string) =>
    createHmac("sha256", deps.key).update(`${purpose}\u0000${text}`).digest("hex");

  const ip = clientAddress(deps.ipHeader ? headers.get(deps.ipHeader) : null);
  const byIp = await deps.hit("ip", hash("ip", ip), deps.limits["ip-hour"], HOUR, at);
  if (!byIp.allowed) throw new SignInLimited("ip", byIp.retryAt);

  const short = await deps.hit(
    "address",
    hash("address-15m", identifier),
    deps.limits["address-15m"],
    900,
    at,
  );
  const day = await deps.hit(
    "address",
    hash("address-day", identifier),
    deps.limits["address-day"],
    86_400,
    at,
  );
  if (!short.allowed || !day.allowed) return "drop";

  const limit = deps.limits["global-hour"];
  const all = await deps.hit("global", hash("global", ""), limit, HOUR, at);
  if (!all.allowed) {
    if (all.count === limit + 1) deps.report("Sign-in emails: the site's hourly limit was reached");
    throw new SignInLimited("global", all.retryAt);
  }
  return "send";
}

/** Used only on development and test, where SIGN_IN_LIMIT_KEY may be unset (env.ts). */
let localKey: string | undefined;

/**
 * limitSignIn with the server's clock, configuration and Sentry, counting in `db` (auth.ts
 * hands over its client, so the list of the database client's importers stays as it is).
 */
export function signInLimit(
  db: Parameters<typeof signInAttemptsRepo>[0],
  identifier: string,
  headers: Headers,
): Promise<"send" | "drop"> {
  const env = getEnv();
  return limitSignIn(identifier, headers, {
    hit: signInAttemptsRepo(db).hit,
    key: env.SIGN_IN_LIMIT_KEY ?? (localKey ??= randomBytes(32).toString("hex")),
    limits: env.SIGN_IN_LIMITS,
    ipHeader: env.CLIENT_IP_HEADER,
    now,
    report: (message) => void Sentry.captureMessage(message, "warning"),
  });
}

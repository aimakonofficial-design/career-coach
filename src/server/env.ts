import { z } from "zod";

/** Treat empty strings (the .env.example defaults) as unset. */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

/** Every feature flag there is. A name that is not here stops the server at start. */
export const FLAGS = ["landing-exercise", "course-locks"] as const;
export type Flag = (typeof FLAGS)[number];

/** The sign-in limit's counts (plan 6.1); never raised on staging and production. */
export const SIGN_IN_LIMIT_DEFAULTS = {
  "address-15m": 3,
  "address-day": 10,
  "ip-hour": 10,
  "global-hour": 200,
} as const;
export type SignInLimits = Record<keyof typeof SIGN_IN_LIMIT_DEFAULTS, number>;

/** The placeholder key the unit tests commit: refused off development and test. */
export const TEST_SIGN_IN_LIMIT_KEY = "placeholder-sign-in-limit-key-for-tests-only";

/** Lists a client can write into: refused on development and test, where nothing overwrites them. */
const LIST_HEADERS = ["x-forwarded-for", "forwarded"];

/**
 * The headers the host overwrites with the client's address: the only names staging and
 * production accept. Vercel documents exactly one (decision 0018; plan 6.1). Valid only for
 * an app Vercel serves directly, with no proxy or CDN in front and no trusted proxy enabled.
 */
export const TRUSTED_CLIENT_IP_HEADERS: readonly string[] = ["x-forwarded-for"];

const stage = z.enum(["development", "test", "staging", "production"]);

const raw = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Deployment stage. Unset is treated as production so that developer
  // conveniences (console/file magic links) are never on by accident.
  APP_ENV: stage.default("production"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_GOOGLE_ID: optional,
  AUTH_GOOGLE_SECRET: optional,
  AUTH_RESEND_KEY: optional,
  EMAIL_FROM: optional,
  MAGIC_LINK_DIR: optional,
  // The site's own origin: what a request's Origin header must equal (guard.ts) and, later,
  // what the runner's content security policy names. Never taken from a request.
  APP_ORIGIN: optional,
  // Auth.js reads AUTH_URL itself; it is here so the two can never name different sites.
  AUTH_URL: optional,
  FEATURE_FLAGS: optional,
  // Test only: a fixed time for clock.ts, and another compiled-content folder (the fixture
  // server's, read by content.ts).
  TEST_NOW: optional.pipe(
    z.iso.datetime({ offset: true, error: "must be an ISO instant with a time zone" }).optional(),
  ),
  CONTENT_DIR: optional,
  // The sign-in limit (sign-in-limit.ts).
  SIGN_IN_LIMIT_KEY: optional,
  CLIENT_IP_HEADER: optional,
  SIGN_IN_LIMITS: optional,
  PORT: optional.refine(
    (v) => v === undefined || (/^\d{1,5}$/.test(v) && Number(v) >= 1 && Number(v) <= 65535),
    "must be a whole number from 1 to 65535",
  ),
});

/**
 * Exactly an origin: http or https, a host of letters, digits, dots and hyphens (or an IPv6
 * address in brackets) and an optional port. The value is written into a content security
 * policy, where ";" or "," would end the directive or the policy, "'" could open a keyword
 * and "*" is a wildcard: a URL parser lets all four through as part of a host.
 */
export const isBareOrigin = (value: string): boolean =>
  /^https?:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/.test(value) &&
  httpOrigin(value) === value;

/** The origin of an http(s) URL, or null when the value is not one. */
function httpOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

const envSchema = (trusted: readonly string[]) =>
  raw.transform((env, ctx) => refine(env, ctx, trusted));

function refine(env: z.output<typeof raw>, ctx: z.RefinementCtx, trusted: readonly string[]) {
  const issue = (name: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [name], message });
  const local = isLocalStage(env);

  for (const name of ["TEST_NOW", "CONTENT_DIR"] as const) {
    if (env[name] && !local) issue(name, "is allowed only when APP_ENV is development or test");
  }
  // A folder name, never a path: it cannot lead outside the project or to the real .content,
  // and the build's file trace excludes the folders of this form (next.config.ts).
  if (env.CONTENT_DIR && !/^\.content(?:-[a-z0-9]+)+$/.test(env.CONTENT_DIR)) {
    issue(
      "CONTENT_DIR",
      "must name a folder in the project's root: .content- followed by lower-case letters, digits and single hyphens (like .content-fixture)",
    );
  }

  // Required with APP_ORIGIN: without it Auth.js builds sign-in links from the request's
  // Host header (trustHost), which the site does not control everywhere.
  const authOrigin = env.AUTH_URL ? httpOrigin(env.AUTH_URL) : undefined;
  if (authOrigin === null) issue("AUTH_URL", "must be an http(s) URL");
  else if (!authOrigin && !local) issue("AUTH_URL", "is required on staging and production");

  // Locally an unset APP_ORIGIN follows AUTH_URL, then PORT. The plan says only
  // "http://localhost:<port>"; following AUTH_URL first keeps a local .env whose AUTH_URL
  // names another port from stopping the server (coordinator's refinement, S1).
  let origin = env.APP_ORIGIN;
  if (!origin && local) {
    origin = authOrigin ?? httpOrigin(`http://localhost:${env.PORT ?? 3000}`) ?? undefined;
  }
  if (!origin) {
    // On a local stage this is reached only with a bad AUTH_URL or PORT, reported above.
    if (!local) issue("APP_ORIGIN", "is required on staging and production");
  } else if (!isBareOrigin(origin)) {
    // Exactly an origin: it is compared with a header and, later, written into a content
    // security policy, so no path, slash or other character may ride along.
    issue("APP_ORIGIN", "must be an http(s) origin and nothing more, like https://example.com");
  } else if (!local && !origin.startsWith("https://")) {
    issue("APP_ORIGIN", "must be https on staging and production");
  } else if (authOrigin && authOrigin !== origin) {
    issue("AUTH_URL", `its origin must equal APP_ORIGIN (${origin})`);
  }

  const names = (env.FEATURE_FLAGS ?? "").split(",").map((part) => part.trim());
  const flags = FLAGS.filter((flag) => names.includes(flag));
  // The unknown text is not repeated: a secret pasted here must not reach the log.
  if (names.some((name) => name !== "" && !FLAGS.some((flag) => flag === name))) {
    issue("FEATURE_FLAGS", `has an unknown flag; the flags are ${FLAGS.join(", ")}`);
  }

  if (!env.SIGN_IN_LIMIT_KEY && !local) {
    issue("SIGN_IN_LIMIT_KEY", "is required on staging and production");
  } else if (env.SIGN_IN_LIMIT_KEY && env.SIGN_IN_LIMIT_KEY.length < 32) {
    issue("SIGN_IN_LIMIT_KEY", "must be at least 32 characters");
  } else if (!local && env.SIGN_IN_LIMIT_KEY === TEST_SIGN_IN_LIMIT_KEY) {
    issue("SIGN_IN_LIMIT_KEY", "is the tests' placeholder; generate a key for this stage");
  }

  const ipHeader = env.CLIENT_IP_HEADER?.trim().toLowerCase();
  if (
    ipHeader &&
    (!/^[a-z0-9-]{1,64}$/.test(ipHeader) || (local && LIST_HEADERS.includes(ipHeader)))
  ) {
    issue(
      "CLIENT_IP_HEADER",
      "must be the name of one header that the host overwrites with the client's address (letters, digits and hyphens; on development and test never X-Forwarded-For or Forwarded)",
    );
  } else if (!ipHeader && !local) {
    issue("CLIENT_IP_HEADER", "is required on staging and production");
  } else if (ipHeader && !local && !trusted.includes(ipHeader)) {
    issue(
      "CLIENT_IP_HEADER",
      `must be one of the headers this host overwrites: ${trusted.join(", ")}`,
    );
  }

  const limits = signInLimits(env.SIGN_IN_LIMITS);
  if (!limits) {
    issue(
      "SIGN_IN_LIMITS",
      `must be name=count pairs, separated by commas, each name once (${Object.keys(SIGN_IN_LIMIT_DEFAULTS).join(", ")}), each count a whole number of at least 1`,
    );
  } else if (
    !local &&
    Object.entries(SIGN_IN_LIMIT_DEFAULTS).some(
      ([name, max]) => limits[name as keyof SignInLimits] > max,
    )
  ) {
    issue("SIGN_IN_LIMITS", "may not raise a count above its default on staging and production");
  }

  return {
    ...env,
    CLIENT_IP_HEADER: ipHeader,
    SIGN_IN_LIMITS: limits ?? { ...SIGN_IN_LIMIT_DEFAULTS },
    APP_ORIGIN: origin ?? "",
    FEATURE_FLAGS: flags as readonly Flag[],
    TEST_NOW: env.TEST_NOW ? new Date(env.TEST_NOW) : undefined,
  };
}

/** The counts named in `value` over the defaults, or null when `value` is not valid. */
function signInLimits(value: string | undefined): SignInLimits | null {
  const limits: SignInLimits = { ...SIGN_IN_LIMIT_DEFAULTS };
  if (value === undefined) return limits;
  const seen = new Set<string>();
  for (const pair of value.split(",")) {
    const match = /^\s*([a-z0-9-]+)=([1-9]\d{0,8})\s*$/.exec(pair);
    const name = match?.[1] ?? "";
    if (!match || !Object.hasOwn(SIGN_IN_LIMIT_DEFAULTS, name) || seen.has(name)) return null;
    seen.add(name);
    limits[name as keyof SignInLimits] = Number(match[2]);
  }
  return limits;
}

export type Env = z.output<ReturnType<typeof envSchema>>;

/** `trusted` is TRUSTED_CLIENT_IP_HEADERS; tests pass another list to try the rule. */
export function parseEnv(
  source: Record<string, string | undefined>,
  trusted: readonly string[] = TRUSTED_CLIENT_IP_HEADERS,
): Env {
  const result = envSchema(trusted).safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  return result.data;
}

/** True only when APP_ENV is explicitly development or test. */
export function isLocalStage(env: Pick<Env, "APP_ENV">): boolean {
  return env.APP_ENV === "development" || env.APP_ENV === "test";
}

let cached: Env | undefined;

/**
 * Lazy: parsed at first use, not when this module is imported. `register()` in
 * src/instrumentation.ts calls it when the server starts, so an invalid environment stops
 * the server there and not at the first request. `next build` does not call register(),
 * but it does import src/server/db.ts, which parses the environment: a build needs a
 * valid environment for its stage (no real secret; see docs/runbook.md).
 */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

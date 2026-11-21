import { z } from "zod";

/** Treat empty strings (the .env.example defaults) as unset. */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

/** Every feature flag there is. A name that is not here stops the server at start. */
export const FLAGS = ["landing-exercise", "course-locks"] as const;
export type Flag = (typeof FLAGS)[number];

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
  AUTH_URL: optional.pipe(z.url("must be a URL").optional()),
  FEATURE_FLAGS: optional,
  // Test only: a fixed time for clock.ts, and another compiled-content folder.
  TEST_NOW: optional.pipe(
    z.iso.datetime({ offset: true, error: "must be an ISO instant with a time zone" }).optional(),
  ),
  CONTENT_DIR: optional,
  PORT: optional.pipe(
    z
      .string()
      .regex(/^\d{1,5}$/, "must be a port number")
      .optional(),
  ),
});

/** The value when it is exactly an origin (scheme, host, port and nothing else), or null. */
function bareOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && url.origin === value ? value : null;
  } catch {
    return null;
  }
}

const schema = raw.transform((env, ctx) => {
  const issue = (name: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [name], message });
  const local = isLocalStage(env);

  for (const name of ["TEST_NOW", "CONTENT_DIR"] as const) {
    if (env[name] && !local) issue(name, "is allowed only when APP_ENV is development or test");
  }

  // Locally an unset APP_ORIGIN follows AUTH_URL, then PORT. The plan says only
  // "http://localhost:<port>"; following AUTH_URL first keeps a local .env whose AUTH_URL
  // names another port from stopping the server (coordinator's refinement, S1).
  let origin = env.APP_ORIGIN;
  if (!origin && local) {
    origin = new URL(env.AUTH_URL ?? `http://localhost:${env.PORT ?? 3000}`).origin;
  }
  if (!origin) {
    issue("APP_ORIGIN", "is required on staging and production");
  } else if (bareOrigin(origin) === null) {
    issue("APP_ORIGIN", "must be an http(s) origin and nothing more, like https://example.com");
  } else if (!local && !origin.startsWith("https://")) {
    issue("APP_ORIGIN", "must be https on staging and production");
  } else if (env.AUTH_URL && new URL(env.AUTH_URL).origin !== origin) {
    issue("AUTH_URL", `its origin must equal APP_ORIGIN (${origin})`);
  }

  const flags: Flag[] = [];
  for (const name of (env.FEATURE_FLAGS ?? "").split(",").map((part) => part.trim())) {
    const flag = FLAGS.find((known) => known === name);
    if (flag && !flags.includes(flag)) flags.push(flag);
    else if (!flag && name !== "") issue("FEATURE_FLAGS", `unknown flag "${name}"`);
  }

  return {
    ...env,
    APP_ORIGIN: origin ?? "",
    FEATURE_FLAGS: flags as readonly Flag[],
    TEST_NOW: env.TEST_NOW ? new Date(env.TEST_NOW) : undefined,
  };
});

export type Env = z.output<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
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

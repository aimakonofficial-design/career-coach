import { z } from "zod";

/** Treat empty strings (the .env.example defaults) as unset. */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Deployment stage. Unset is treated as production so that developer
  // conveniences (console/file magic links) are never on by accident.
  APP_ENV: z.enum(["development", "test", "staging", "production"]).default("production"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_GOOGLE_ID: optional,
  AUTH_GOOGLE_SECRET: optional,
  AUTH_RESEND_KEY: optional,
  EMAIL_FROM: optional,
  MAGIC_LINK_DIR: optional,
});

export type Env = z.infer<typeof schema>;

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

/** Lazy so that `next build` does not need runtime secrets. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

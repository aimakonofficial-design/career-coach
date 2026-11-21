import { getEnv, type Flag } from "./env";

export type { Flag };

/** Whether a feature flag is listed in FEATURE_FLAGS. Unknown names never get this far. */
export function isEnabled(flag: Flag): boolean {
  return getEnv().FEATURE_FLAGS.includes(flag);
}

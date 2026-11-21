import { getEnv } from "./env";

/**
 * The current time, for every server decision that depends on it (rate-limit windows,
 * due dates). It is the real time, except when TEST_NOW fixes it, which env.ts allows
 * only on development and test. It is never taken from a request.
 */
export function now(): Date {
  const fixed = getEnv().TEST_NOW;
  return fixed ? new Date(fixed.getTime()) : new Date();
}

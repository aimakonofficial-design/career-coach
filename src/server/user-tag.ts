import { createHash } from "node:crypto";

/**
 * A user's tag (plan phase 2, 4.4; issue #166): names their keys on a device, and goes with
 * every write from their lesson page, so that a tab left open while someone else signs in
 * writes nothing into the other account. Not the account's id, and not a secret.
 */
export const userTag = (userId: string) =>
  createHash("sha256").update(userId).digest("base64url").slice(0, 16);

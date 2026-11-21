import { cleanUp } from "./global-setup";

/** A run removes its own users when it ends, so the database does not fill with them. */
export default async function globalTeardown() {
  await cleanUp();
}

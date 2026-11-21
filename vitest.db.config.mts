import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests against a real Postgres (files named *.db.test.ts): what a mocked client cannot
// prove, such as atomic statements under parallel writes, CHECK constraints and cascades.
// Kept out of `pnpm test`; run with `pnpm test:db` against a migrated database whose name
// ends in `_test` or `_ci`. Any other database is refused before a test is loaded.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.db.test.ts", "tests/**/*.db.test.ts"],
    globalSetup: ["tests/helpers/test-database.ts"],
    // One file at a time: the files share one database.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

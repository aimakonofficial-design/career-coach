import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    // next-auth imports "next/server" without an extension, which Node's own resolver
    // refuses; through Vite's resolver it loads (sign-in-limit.test.ts needs its AuthError).
    server: { deps: { inline: ["next-auth"] } },
    // Tests that start real Pyodide interpreters run with `pnpm test:content`; tests that
    // need a real database run with `pnpm test:db` (vitest.db.config.mts). One exception: the
    // validator's real-process test starts Python, which rule X10 uses to parse tests.
    exclude: ["**/node_modules/**", "tests/**/*.pyodide.test.ts", "**/*.db.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/server/**/*.ts", "src/content/**/*.ts", "src/runner/**/*.ts"],
      // db.ts and auth.ts are wiring with no branches of our own; they are
      // exercised by the Playwright sign-in journey instead.
      exclude: [
        "src/**/*.test.ts",
        "src/server/db.ts",
        "src/server/auth.ts",
        // Types only: nothing to execute.
        "src/content/types.ts",
      ],
      // SPEC section 14 gate.
      thresholds: { lines: 85, functions: 85, branches: 85, statements: 85 },
    },
  },
});

import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests that start real Pyodide interpreters (about a second each). Kept out of
// `pnpm test` so the ordinary unit run stays fast; run with `pnpm test:content`.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.pyodide.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";
import prettier from "eslint-config-prettier";

const __dirname = dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "src/generated/**",
      "content/**",
      ".content/**",
      ".content.*/**",
      ".content-fixture/**",
      ".content-fixture.*/**",
      "public/pyodide/**",
      "next-env.d.ts",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // SPEC section 14: no `any` outside declared boundaries.
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    // Outside src/server, by any spelling of the path (alias, relative, with an extension):
    // - "State is tables": no Prisma client; query through a user-scoped repository.
    // - Course content only through the access layer, which checks enrolment
    //   (docs/decisions/0010); never the content store itself.
    // - Never the operator-only repository, nor the sign-in limit's (plan phase 2, 5.2).
    // - Never the content's fingerprints (plan for Phase 2, section 12.2).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/generated/prisma/*", "@prisma/client", "**/generated/prisma/**"],
              message: "Query through a repository in src/server/repositories.",
            },
            {
              group: ["**/server/content", "**/server/content.*", "**/server/content/**"],
              message: "Use courseAccess() from @/server/course-access: it checks enrolment.",
            },
            {
              group: ["**/server/fingerprints", "**/server/fingerprints.*"],
              message: "Fingerprints never leave src/server; a repository answers with a boolean.",
            },
            {
              group: ["**/server/repositories/admin", "**/server/repositories/admin.*"],
              message: "Operator actions run from the command line only.",
            },
            {
              group: [
                "**/server/repositories/sign-in-attempts",
                "**/server/repositories/sign-in-attempts.*",
              ],
              message: "The sign-in limit's counts are read only by src/server/sign-in-limit.ts.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          // The import rules above see `import … from`; this sees `await import("…")`.
          selector:
            "ImportExpression[source.value=/server\\/(content|fingerprints|repositories\\/(admin|sign-in-attempts))([.\\/]|$)|generated\\/prisma|^@prisma\\/client/]",
          message: "Use courseAccess() or a repository; see the import rules in eslint.config.mjs.",
        },
      ],
    },
  },
  {
    // Content HTML reaches the page through ContentHtml only (plan section 8.3, decision
    // 0009). This catches the attribute on components as well as on plain elements. The
    // dynamic-import rule is repeated because this block replaces the one above for .tsx.
    files: ["src/**/*.tsx"],
    ignores: ["src/components/content/content-html.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          // The import rules above see `import … from`; this sees `await import("…")`.
          selector:
            "ImportExpression[source.value=/server\\/(content|fingerprints|repositories\\/(admin|sign-in-attempts))([.\\/]|$)|generated\\/prisma|^@prisma\\/client/]",
          message: "Use courseAccess() or a repository; see the import rules in eslint.config.mjs.",
        },
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "Render content HTML with <ContentHtml>, which accepts only sanitised HTML.",
        },
      ],
    },
  },
  prettier,
];

export default eslintConfig;

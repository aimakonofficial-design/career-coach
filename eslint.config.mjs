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
    // "State is tables": only repositories and the auth wiring may touch the
    // Prisma client directly; everything else goes through a user-scoped repository.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/generated/prisma/*", "@prisma/client"],
              message: "Query through a repository in src/server/repositories.",
            },
          ],
        },
      ],
    },
  },
  {
    // Content HTML reaches the page through ContentHtml only (plan section 8.3, decision
    // 0009). This catches the attribute on components as well as on plain elements.
    files: ["src/**/*.tsx"],
    ignores: ["src/components/content/content-html.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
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

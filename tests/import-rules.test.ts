import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

async function lint(file: string, code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId ?? "");
}

describe("what code outside src/server may import", () => {
  const page = "src/app/[locale]/probe/page.tsx";
  const forbidden = [
    'import { content } from "@/server/content";',
    'import type { ContentStore } from "@/server/content";',
    'export * from "@/server/content";',
    'import { content } from "@/server/content.ts";',
    'import { content } from "../../../server/content";',
    'import { content } from "@/server/../server/content";',
    'import { adminRepo } from "@/server/repositories/admin";',
    'import { adminRepo } from "../../../server/repositories/admin";',
    'import { PrismaClient } from "@/generated/prisma/client";',
    'import { PrismaClient } from "../../../generated/prisma/client";',
    'import { PrismaClient } from "@prisma/client";',
    'export const x = async () => (await import("@/server/content")).content();',
    'export const x = async () => import("../../../server/repositories/admin");',
    'export const x = async () => import("@/generated/prisma/client");',
    'export const x = async () => import("@prisma/client");',
  ];

  it("forbids the content store, the operator repository and the Prisma client, by any spelling", async () => {
    for (const code of forbidden) {
      for (const file of [
        page,
        "src/components/probe.tsx",
        "src/lib/probe.ts",
        "src/middleware.ts",
      ]) {
        const rules = await lint(file, `${code}\n`);
        expect(
          rules.some((r) => r === "no-restricted-imports" || r === "no-restricted-syntax"),
          `${file}: ${code}`,
        ).toBe(true);
      }
    }
  }, 60_000);

  it("allows the access layer, and everything inside src/server", async () => {
    const restricted = (rules: string[]) =>
      rules.filter((r) => r === "no-restricted-imports" || r === "no-restricted-syntax");
    expect(
      restricted(await lint(page, 'import { courseAccess } from "@/server/course-access";\n')),
    ).toEqual([]);
    expect(
      restricted(await lint(page, 'import type { CompiledCourse } from "@/content/compiled";\n')),
    ).toEqual([]);
    for (const code of forbidden.slice(0, 1).concat(forbidden[8]!)) {
      expect(restricted(await lint("src/server/probe.ts", `${code}\n`)), code).toEqual([]);
    }
  }, 60_000);

  it("in src, only the access layer imports the content store and nothing imports the operator repository", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    expect(files.length).toBeGreaterThan(20);
    const importing = (pattern: RegExp) =>
      files.filter((name) => pattern.test(readFileSync(path.join(root, "src", name), "utf8")));
    expect(importing(/from "(\.\/|\.\.\/|@\/server\/)content"/).sort()).toEqual([
      "server/course-access.ts",
    ]);
    expect(importing(/repositories\/admin|from "\.\/admin"/)).toEqual([]);
  });

  it("the record of grants is written by the operator repository only, and only ever added to", () => {
    const files = (readdirSync(path.join(root, "src"), { recursive: true }) as string[]).filter(
      (name) => /\.(ts|tsx)$/.test(name) && !name.startsWith("generated"),
    );
    const source = (name: string) => readFileSync(path.join(root, "src", name), "utf8");
    // No other module reaches the table, by the client or by SQL.
    expect(files.filter((name) => /accessGrant|access_grants/i.test(source(name)))).toEqual([
      "server/repositories/admin.ts",
    ]);
    const admin = source("server/repositories/admin.ts");
    expect(admin.match(/accessGrant\.\w+/g)).toEqual(["accessGrant.create"]);
    // Nothing but the repository itself (and a type) is exported: the record cannot be
    // written without its grant.
    expect(admin.match(/^export (?!type )[^\n]*/gm)).toEqual([
      "export function adminRepo(db: Db) {",
    ]);
  });
});

describe("pnpm course-access, as the owner types it", () => {
  const run = (...args: string[]) =>
    spawnSync("pnpm", ["course-access", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "" },
    });

  it("reaches this project's script (the name is not one of pnpm's own commands)", () => {
    const none = run();
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("course-access: usage: pnpm course-access admin <email>");
  }, 60_000);

  it("reports wrong arguments and unknown tracks without needing a database", () => {
    const track = run("enroll", "someone@example.test", "no-such-track");
    expect(track.status).toBe(1);
    expect(track.stderr).toContain('course-access: there is no track "no-such-track"');
    expect(track.stdout).not.toContain("Database:");
  }, 60_000);

  it("refuses --by without a name, or with an address, without needing a database", () => {
    const none = run("admin", "someone@example.test", "--by");
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("course-access: usage: pnpm course-access admin <email> [--by");
    const address = run("admin", "someone@example.test", "--by", "someone@example.test");
    expect(address.status).toBe(1);
    expect(address.stderr).toContain("course-access: --by takes a name, not an email address");
    for (const result of [none, address]) expect(result.stdout).not.toContain("Database:");
  }, 60_000);
});

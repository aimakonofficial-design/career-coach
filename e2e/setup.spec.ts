import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { removeTestUsers } from "./global-setup";
import { testDatabaseUrl } from "./helpers";

// The clean-up that runs before and after every run of the suite, tried on rows made
// for this test only. It uses run ids of its own, never the id of the run it is part of.
test("a run's clean-up removes its own users, day-old leftovers and day-old sign-in counts, and nobody else's", async ({}, testInfo) => {
  const tag = `${testInfo.project.name}${Date.now()}`;
  const mine = `selfa${tag}`;
  const theirs = `selfb${tag}`;
  // A run id made of LIKE wildcards or a backslash must match only itself.
  const wild = `self%_\\${tag}`;
  const rows = [
    { email: `e2e-${mine}-one@example.test`, age: "0 days", stays: false },
    { email: `e2e-${theirs}-one@example.test`, age: "0 days", stays: true },
    { email: `e2e-${theirs}-old@example.test`, age: "2 days", stays: false },
    { email: `e2e-${theirs}-recent@example.test`, age: "23 hours", stays: true },
    { email: `e2e-${wild}-one@example.test`, age: "0 days", stays: false },
    { email: `e2e-selfXY\\${tag}-one@example.test`, age: "0 days", stays: true },
    { email: `someone-${tag}@example.test`, age: "30 days", stays: true },
  ];
  const attempts: string[] = [];
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    // The ages are counted in UTC, as `created_at` is written. A session five hours ahead
    // of UTC makes this fail if the clean-up ever compares with the session's own clock
    // again: the row that is 23 hours old would then look 28 hours old and be removed.
    await client.query("SET TIME ZONE 'Asia/Tashkent'");
    for (const row of rows) {
      await client.query(
        `INSERT INTO users (id, email, created_at, updated_at)
         VALUES ('self-' || md5(random()::text), $1, (now() AT TIME ZONE 'utc') - $2::interval, now())`,
        [row.email, row.age],
      );
      await client.query(
        `INSERT INTO verification_tokens (identifier, token, expires, created_at, updated_at)
         VALUES ($1, md5(random()::text), now() + interval '1 hour',
                 (now() AT TIME ZONE 'utc') - $2::interval, now())`,
        [row.email, row.age],
      );
    }
    // Sign-in limit rows, by age only (they name no run); their keys are this test's own.
    const keys = { old: "", recent: "" };
    for (const [name, age] of [
      ["old", "25 hours"],
      ["recent", "23 hours"],
    ] as const) {
      const made = await client.query(
        `INSERT INTO sign_in_attempts (id, key_hash, kind, window_start, count, created_at, updated_at)
         VALUES ('self-' || md5(random()::text), md5(random()::text) || md5(random()::text), 'ip',
                 now(), 1, (now() AT TIME ZONE 'utc') - $1::interval, now())
         RETURNING key_hash`,
        [age],
      );
      keys[name] = String((made.rows[0] as { key_hash: string }).key_hash);
    }
    attempts.push(keys.old, keys.recent);

    await removeTestUsers(client, wild);
    await removeTestUsers(client, mine);

    const attemptsLeft = await client.query(
      "SELECT key_hash FROM sign_in_attempts WHERE key_hash = ANY($1)",
      [[keys.old, keys.recent]],
    );
    expect(attemptsLeft.rows.map((row: { key_hash: string }) => row.key_hash)).toEqual([
      keys.recent,
    ]);

    const left = async (table: string, column: string) =>
      (
        await client.query(`SELECT ${column} AS address FROM ${table} WHERE ${column} = ANY($1)`, [
          rows.map((row) => row.email),
        ])
      ).rows
        .map((row: { address: string }) => row.address)
        .sort();
    const expected = rows
      .filter((row) => row.stays)
      .map((row) => row.email)
      .sort();
    expect(await left("users", "email")).toEqual(expected);
    expect(await left("verification_tokens", "identifier")).toEqual(expected);
  } finally {
    try {
      const all = rows.map((row) => row.email);
      await client.query("DELETE FROM users WHERE email = ANY($1)", [all]);
      await client.query("DELETE FROM verification_tokens WHERE identifier = ANY($1)", [all]);
      await client.query("DELETE FROM sign_in_attempts WHERE key_hash = ANY($1)", [attempts]);
    } finally {
      await client.end();
    }
  }
});

test("the clean-up refuses a database that is not a test one, whoever calls it", async () => {
  const asked: string[] = [];
  const production = {
    query: async (text: string) => {
      asked.push(text);
      return { rows: [{ name: "career_coach" }] };
    },
  } as unknown as Parameters<typeof removeTestUsers>[0];
  await expect(removeTestUsers(production, "abcdef")).rejects.toThrow(/_dev, _test or _ci/);
  // It asked which database it is on, and nothing else.
  expect(asked).toEqual(["SELECT current_database() AS name"]);
});

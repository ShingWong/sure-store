// SPDX-License-Identifier: MIT
// Live probe — portable atomic lease-lock upsert across SQLite, Turso and
// PostgreSQL:
//
//   INSERT ... ON CONFLICT (resource_key) DO UPDATE SET ...
//   WHERE table.expires_at <= <now>
//   RETURNING ...
//
// The conflict update is conditional on the existing lease having expired, so
// acquisition is one atomic statement: a concurrent winner leaves the loser
// with zero returned rows and no overwrite.
//
//   node --experimental-strip-types verification/live/lease-lock-upsert.mjs
//   node --experimental-strip-types verification/live/lease-lock-upsert.mjs --require-all

import assert from "node:assert/strict";

import { placeholder, runEngines } from "./probe-engines.mjs";

const TABLE = `sure_store_probe_lease_lock_${process.pid}`;

function acquireSql(name) {
  const p = (n) => placeholder(name, n);
  return `INSERT INTO ${TABLE} (resource_key, owner, fence_token, acquired_at, expires_at)
VALUES (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)})
ON CONFLICT (resource_key) DO UPDATE SET
  owner = EXCLUDED.owner,
  fence_token = EXCLUDED.fence_token,
  acquired_at = EXCLUDED.acquired_at,
  expires_at = EXCLUDED.expires_at
WHERE ${TABLE}.expires_at <= ${p(6)}
RETURNING resource_key, owner, fence_token, expires_at`;
}

async function probe(conn) {
  const sql = acquireSql(conn.name);
  await conn.exec(`DROP TABLE IF EXISTS ${TABLE}`);
  await conn.exec(
    `CREATE TABLE ${TABLE} (
      resource_key TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      fence_token BIGINT NOT NULL,
      acquired_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    )`,
  );
  const attempt = (key, owner, fence, acquiredAt, expiresAt, now) =>
    conn.allExact(sql, [key, owner, fence, acquiredAt, expiresAt, now]);
  const state = async (key) =>
    (await conn.allExact(
      `SELECT owner, fence_token, expires_at FROM ${TABLE} WHERE resource_key = ${placeholder(conn.name, 1)}`,
      [key],
    ))[0];

  try {
    // Acquire when no lock row exists.
    let rows = await attempt("account:1", "owner-a", 1, 10, 100, 50);
    assert.equal(rows.length, 1, "initial acquire should insert a row");
    assert.equal(rows[0].owner, "owner-a");
    assert.equal(String(rows[0].fence_token), "1");

    // A live lease is not overwritten: WHERE expires_at <= 50 is false.
    rows = await attempt("account:1", "owner-b", 2, 60, 200, 50);
    assert.equal(rows.length, 0, "unexpired lease must not be overwritten");
    let current = await state("account:1");
    assert.equal(current.owner, "owner-a");
    assert.equal(String(current.fence_token), "1");
    assert.equal(String(current.expires_at), "100");

    // Expiry is inclusive: expires_at <= now acquires at the exact boundary and
    // bumps the fence token.
    rows = await attempt("account:1", "owner-c", 3, 100, 300, 100);
    assert.equal(rows.length, 1, "expired lease (inclusive boundary) should be acquired");
    assert.equal(rows[0].owner, "owner-c");
    assert.equal(String(rows[0].fence_token), "3");

    // One tick before expiry is still held.
    rows = await attempt("account:1", "owner-d", 4, 250, 400, 299);
    assert.equal(rows.length, 0, "lease is still held before expires_at");
    current = await state("account:1");
    assert.equal(current.owner, "owner-c");

    // After expiry the next owner wins and the fence increases.
    rows = await attempt("account:1", "owner-e", 5, 300, 500, 300);
    assert.equal(rows.length, 1, "lease after expiry should be acquired");
    assert.equal(rows[0].owner, "owner-e");
    assert.equal(String(rows[0].fence_token), "5");

    // A separate key acquires independently.
    rows = await attempt("account:2", "owner-z", 1, 10, 100, 50);
    assert.equal(rows.length, 1, "a different resource key is independent");
    assert.equal(rows[0].owner, "owner-z");

    return "insert/refuse/boundary/reacquire/independent-key all atomic";
  } finally {
    await conn.exec(`DROP TABLE IF EXISTS ${TABLE}`);
  }
}

await runEngines("lease-lock-upsert", probe);

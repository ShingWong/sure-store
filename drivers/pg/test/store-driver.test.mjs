// SPDX-License-Identifier: MIT
// Runtime StoreDriver conformance for the pg driver. Skips when unreachable.

import assert from "node:assert/strict";
import { test } from "node:test";

import { Client } from "pg";

import { openDriver } from "../dist/index.js";

function pgConfig() {
  const url = process.env.PGURL ?? process.env.DATABASE_URL;
  if (url) return { connectionString: url };
  return {
    host: process.env.PGHOST ?? "127.0.0.1",
    port: Number(process.env.PGPORT ?? "5432"),
    database: process.env.PGDATABASE ?? "postgres",
    user: process.env.PGUSER ?? undefined,
    password: process.env.PGPASSWORD ?? undefined,
  };
}

async function reachable() {
  const client = new Client(pgConfig());
  try {
    await client.connect();
    await client.end();
    return null;
  } catch (err) {
    return String(err && err.message).split("\n")[0];
  }
}

test("StoreDriver exposes exact BIGINT, transactions and schemaVersion", async (t) => {
  const why = await reachable();
  if (why) {
    t.skip(`postgres unreachable (${why})`);
    return;
  }
  const schema = "sure_store_driver_test";
  const admin = new Client(pgConfig());
  await admin.connect();
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin.query(`CREATE SCHEMA ${schema}`);
  const db = await openDriver({ ...pgConfig(), options: `-c search_path=${schema}` });
  try {
    assert.equal(db.engineName, "postgres");
    assert.equal(db.bindingName, "pg");

    await db.execute("CREATE TABLE item (id BIGINT PRIMARY KEY, amount BIGINT, name TEXT)");
    const max = 9223372036854775807n;
    const min = -9223372036854775808n;
    const ins = await db.execute("INSERT INTO item (id, amount, name) VALUES ($1, $2, $3)", [
      1n,
      max,
      "max",
    ]);
    assert.equal(ins.affectedRows, 1);
    assert.equal(ins.insertId, null);
    await db.execute("INSERT INTO item (id, amount, name) VALUES ($1, $2, $3)", [2n, min, "min"]);
    await db.execute("INSERT INTO item (id, amount, name) VALUES ($1, $2, $3)", [
      3n,
      "9007199254740993",
      "string-bound",
    ]);
    const rows = await db.query("SELECT id, amount, name FROM item ORDER BY id");
    assert.equal(rows[0].amount, max);
    assert.equal(typeof rows[0].amount, "bigint");
    assert.equal(rows[1].amount, min);
    assert.equal(rows[2].amount, 9007199254740993n);

    // schemaVersion uses the table strategy; the consumer owns _sure_store_meta.
    await db.execute("CREATE TABLE _sure_store_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    assert.equal(await db.schemaVersion(), 0);
    assert.equal(await db.schemaVersion(7), 7);
    assert.equal(await db.schemaVersion(), 7);

    // The transaction callback's handle is bound to ONE backend connection.
    const committed = await db.withTransaction(async (tx) => {
      const p1 = await tx.query("SELECT pg_backend_pid() AS pid");
      const p2 = await tx.query("SELECT pg_backend_pid() AS pid");
      assert.equal(p1[0].pid, p2[0].pid);
      await tx.execute("INSERT INTO item (id, amount, name) VALUES ($1, $2, $3)", [
        4n,
        4n,
        "tx",
      ]);
      const count = await tx.query("SELECT COUNT(*) AS n FROM item");
      return count[0].n;
    });
    assert.equal(Number(committed), 4);

    await assert.rejects(async () => {
      await db.withTransaction(async (tx) => {
        await tx.execute("INSERT INTO item (id, amount, name) VALUES ($1, $2, $3)", [
          5n,
          5n,
          "rollback",
        ]);
        const inside = await tx.query("SELECT COUNT(*) AS n FROM item WHERE id = $1", [5n]);
        assert.equal(Number(inside[0].n), 1);
        throw new Error("abort");
      });
    }, /abort/);
    const after = await db.query("SELECT COUNT(*) AS n FROM item WHERE id = $1", [5n]);
    assert.equal(Number(after[0].n), 0);
  } finally {
    await db.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
});

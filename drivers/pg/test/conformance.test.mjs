// SPDX-License-Identifier: MIT
// Conformance for the pg driver. Skips with a stated reason when no PostgreSQL
// server is reachable; a reachable server that fails a fixture is a failure.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "pg";

import { assertBindingSupported, binding, open } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const DRIVER = join(here, "..", "dist", "index.js");
const ROOT = join(here, "..", "..", "..");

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

test("the driver believes the contract about itself, and refuses otherwise", () => {
  assert.equal(binding, "pg");
  assertBindingSupported();
  assert.throws(
    () =>
      assertBindingSupported({
        bindings: {
          pg: {
            engine: "postgres",
            params: "positional-q",
            result: { affectedField: "rowCount", insertIdField: null, rowsField: "rows" },
          },
        },
      }),
    /declares params "positional-q"/,
  );
  assert.throws(
    () => assertBindingSupported({ bindings: {} }),
    /does not describe the "pg" binding/,
  );
});

test("the raw async Queryable shape works against a live server", async (t) => {
  const why = await reachable();
  if (why) {
    t.skip(`postgres unreachable (${why})`);
    return;
  }
  const db = await open();
  try {
    await db.exec("DROP TABLE IF EXISTS sure_store_driver_probe");
    await db.exec("CREATE TABLE sure_store_driver_probe (id BIGINT PRIMARY KEY, name TEXT)");
    const info = await db.run("INSERT INTO sure_store_driver_probe (id, name) VALUES ($1, $2)", [
      1,
      "a",
    ]);
    assert.equal(info.rowCount, 1);
    const rows = await db.all("SELECT id, name FROM sure_store_driver_probe");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, "a");
  } finally {
    try {
      await db.exec("DROP TABLE IF EXISTS sure_store_driver_probe");
    } catch {}
    await db.close();
  }
});

test("the behavioural fixtures pass through this driver", async (t) => {
  const why = await reachable();
  if (why) {
    t.skip(`postgres unreachable (${why})`);
    return;
  }
  const out = execFileSync(
    process.execPath,
    [
      "--experimental-strip-types",
      join(ROOT, "verification", "run-behaviour.mjs"),
      "--driver",
      `pg=${DRIVER}`,
      "--verbose",
    ],
    { cwd: ROOT, encoding: "utf8", env: process.env },
  );
  assert.match(out, /pg via .*dist\/index\.js/);
  assert.match(out, /0 failed/);
  const passed = Number(/(\d+) passed/.exec(out)?.[1] ?? "0");
  assert.ok(passed > 20, `expected the binding-scoped suite to run, got ${passed} passed`);
});

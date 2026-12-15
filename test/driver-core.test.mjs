// SPDX-License-Identifier: MIT
// Contract-derived helpers behind the runtime StoreDriver adapters.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertBindingFacts,
  normalizeExecuteResult,
  parseSchemaVersionRow,
  readBinding,
  renderSchemaVersionRead,
  renderSchemaVersionWrite,
  transactionStatements,
} from "../impl/ts/index.ts";

test("binding facts fail closed on unknown bindings and drift", () => {
  assert.equal(readBinding("pg").engine, "postgres");
  assert.throws(() => readBinding("no-such-binding"), /does not describe the "no-such-binding" binding/);
  assert.throws(
    () => assertBindingFacts("node:sqlite", { params: "positional-dollar" }),
    /declares params "positional-q"/,
  );
});

test("execute envelope is normalised from contract result fields", () => {
  const sqlite = readBinding("node:sqlite");
  assert.deepEqual(normalizeExecuteResult({ changes: 1, lastInsertRowid: 9 }, sqlite), {
    affectedRows: 1,
    insertId: 9n,
  });
  const pg = readBinding("pg");
  assert.deepEqual(normalizeExecuteResult({ rowCount: 2 }, pg), {
    affectedRows: 2,
    insertId: null,
  });
});

test("schemaVersion read/write SQL is derived from the contract", () => {
  assert.equal(renderSchemaVersionRead("sqlite"), "PRAGMA user_version");
  assert.equal(renderSchemaVersionRead("postgres"), "SELECT v FROM _sure_store_meta WHERE k = 'schema_version'");

  assert.deepEqual(renderSchemaVersionWrite("sqlite", "node:sqlite", 4), {
    sql: "PRAGMA user_version = 4",
    params: [],
  });
  assert.deepEqual(renderSchemaVersionWrite("turso", "@tursodatabase/database/compat", 5), {
    sql: "PRAGMA user_version = 5",
    params: [],
  });
  assert.deepEqual(renderSchemaVersionWrite("postgres", "pg", 6), {
    sql: "INSERT INTO _sure_store_meta (k, v) VALUES ('schema_version', $1) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v",
    params: [6],
  });
  assert.throws(() => renderSchemaVersionWrite("sqlite", "node:sqlite", -1), /non-negative/);
});

test("schemaVersion rows parse single-column values and reject surprises", () => {
  assert.equal(parseSchemaVersionRow([{ v: "7" }]), 7);
  assert.equal(parseSchemaVersionRow([]), 0);
  assert.throws(() => parseSchemaVersionRow([{ a: 1, b: 2 }]), /one column/);
  assert.throws(() => parseSchemaVersionRow([{ v: "nope" }]), /non-integer/);
});

test("transaction statements come from the contract and prefer immediate start", () => {
  assert.deepEqual(transactionStatements("sqlite"), {
    start: "BEGIN IMMEDIATE",
    commit: "COMMIT",
    abort: "ROLLBACK",
  });
  assert.deepEqual(transactionStatements("postgres"), {
    start: "BEGIN",
    commit: "COMMIT",
    abort: "ROLLBACK",
  });
});

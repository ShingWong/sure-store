// SPDX-License-Identifier: MIT
// Runtime StoreDriver conformance for the node:sqlite driver.

import assert from "node:assert/strict";
import { test } from "node:test";

import { openDriver } from "../dist/index.js";

test("StoreDriver exposes the uniform surface, exact BIGINT and transactions", async () => {
  const db = await openDriver();
  try {
    assert.equal(db.engineName, "sqlite");
    assert.equal(db.bindingName, "node:sqlite");

    db.execute("CREATE TABLE item (id INTEGER PRIMARY KEY, amount BIGINT, name TEXT)");
    const max = 9223372036854775807n;
    const min = -9223372036854775808n;
    const ins = await db.execute("INSERT INTO item (id, amount, name) VALUES (?, ?, ?)", [
      1,
      max,
      "max",
    ]);
    assert.equal(ins.affectedRows, 1);
    assert.equal(ins.insertId, 1n);
    await db.execute("INSERT INTO item (id, amount, name) VALUES (?, ?, ?)", [2, min, "min"]);
    await db.execute("INSERT INTO item (id, amount, name) VALUES (?, ?, ?)", [
      3,
      "9007199254740993",
      "string-bound",
    ]);
    const rows = await db.query("SELECT id, amount, name FROM item ORDER BY id");
    assert.equal(rows[0].amount, max);
    assert.equal(typeof rows[0].amount, "bigint");
    assert.equal(rows[1].amount, min);
    assert.equal(rows[2].amount, 9007199254740993n);

    assert.equal(await db.schemaVersion(), 0);
    assert.equal(await db.schemaVersion(7), 7);
    assert.equal(await db.schemaVersion(), 7);

    const committed = await db.withTransaction(async (tx) => {
      await tx.execute("INSERT INTO item (id, amount, name) VALUES (?, ?, ?)", [4, 4n, "tx"]);
      const count = await tx.query("SELECT COUNT(*) AS n FROM item");
      return count[0].n;
    });
    assert.equal(Number(committed), 4);

    await assert.rejects(async () => {
      await db.withTransaction(async (tx) => {
        await tx.execute("INSERT INTO item (id, amount, name) VALUES (?, ?, ?)", [5, 5n, "rollback"]);
        throw new Error("abort");
      });
    }, /abort/);
    const after = await db.query("SELECT COUNT(*) AS n FROM item WHERE id = ?", [5]);
    assert.equal(Number(after[0].n), 0);
  } finally {
    await db.close();
  }
});

test("StoreDriver accepts a file path and refuses a broken contract", async () => {
  const db = await openDriver({ path: ":memory:" });
  await db.close();
  await assert.rejects(
    async () => {
      const bad = await import("../dist/index.js");
      bad.assertBindingSupported({
        bindings: {
          "node:sqlite": {
            engine: "sqlite",
            params: "positional-dollar",
            result: { affectedField: "changes", insertIdField: "lastInsertRowid", rowsField: "rows" },
          },
        },
      });
    },
    /declares params "positional-dollar"/,
  );
});

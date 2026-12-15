// SPDX-License-Identifier: MIT
// Live probe — exact 64-bit signed integer (BIGINT) round-trips and the
// BigInt / string serialization boundary across SQLite, Turso and PostgreSQL.
//
// Measures both the binding's default read shape (the hazard) and its exact
// read shape, then round-trips BigInt and decimal-string binds.
//
//   node --experimental-strip-types verification/live/bigint-roundtrip.mjs
//   node --experimental-strip-types verification/live/bigint-roundtrip.mjs --require-all

import assert from "node:assert/strict";

import { placeholder, runEngines } from "./probe-engines.mjs";

const TABLE = `sure_store_probe_bigint_${process.pid}`;

const VALUES = [
  { id: 1, expected: "9223372036854775807", bind: 9223372036854775807n, kind: "BigInt max" },
  { id: 2, expected: "-9223372036854775808", bind: -9223372036854775808n, kind: "BigInt min" },
  { id: 3, expected: "9007199254740993", bind: 9007199254740993n, kind: "BigInt above MAX_SAFE" },
  { id: 4, expected: "9223372036854775807", bind: "9223372036854775807", kind: "string max" },
  { id: 5, expected: "-9223372036854775808", bind: "-9223372036854775808", kind: "string min" },
];

async function probe(conn) {
  const p = (n) => placeholder(conn.name, n);
  await conn.exec(`DROP TABLE IF EXISTS ${TABLE}`);
  await conn.exec(
    `CREATE TABLE ${TABLE} (id BIGINT PRIMARY KEY, v BIGINT NOT NULL)`,
  );
  try {
    for (const item of VALUES) {
      await conn.exec(
        `INSERT INTO ${TABLE} (id, v) VALUES (${p(1)}, ${p(2)})`,
        [item.id, item.bind],
      );
    }

    // 1. Default read boundary — recorded and asserted so documentation drift
    //    fails the probe instead of becoming folklore.
    let defaultNote;
    if (conn.name === "sqlite") {
      // node:sqlite default: positive int64 above MAX_SAFE throws; a negative
      // out-of-range int64 silently rounds through Number.
      await assert.rejects(
        () => conn.allDefault(`SELECT v FROM ${TABLE} WHERE id = ${p(1)}`, [1]),
        /too large|out of range/i,
        "node:sqlite default read should refuse an unrepresentable int64",
      );
      const negDefault = await conn.allDefault(`SELECT v FROM ${TABLE} WHERE id = ${p(1)}`, [2]);
      assert.equal(typeof negDefault[0].v, "number");
      assert.notEqual(String(negDefault[0].v), VALUES[1].expected);
      defaultNote = "default read throws on max, silently rounds min; setReadBigInts(true) is exact";
    } else if (conn.name === "turso") {
      // Turso default: silently rounds through JS Number.
      const row = await conn.allDefault(`SELECT v FROM ${TABLE} WHERE id = ${p(1)}`, [1]);
      assert.equal(typeof row[0].v, "number");
      assert.equal(Number.isSafeInteger(row[0].v), false);
      assert.notEqual(String(row[0].v), VALUES[0].expected);
      defaultNote = "default read is a lossy Number; safeIntegers(true) is exact";
    } else {
      // pg default: int8 is returned as exact text.
      const row = await conn.allDefault(`SELECT v FROM ${TABLE} WHERE id = ${p(1)}`, [1]);
      assert.equal(typeof row[0].v, "string");
      assert.equal(row[0].v, VALUES[0].expected);
      defaultNote = "default read is exact text string; BigInt/string binds round-trip";
    }

    // 2. Exact round-trip for both BigInt and decimal-string binds.
    for (const item of VALUES) {
      const row = await conn.allExact(`SELECT v FROM ${TABLE} WHERE id = ${p(1)}`, [item.id]);
      const value = row[0].v;
      assert.equal(String(value), item.expected, `${conn.name} ${item.kind}`);
      if (conn.name === "sqlite" || conn.name === "turso") {
        assert.equal(typeof value, "bigint", `${conn.name} exact read should be bigint`);
      } else {
        assert.equal(typeof value, "string", "pg raw int8 read is text");
      }
    }

    // 3. Binding an unsafe JS Number is not a lossless operation: pg rejects an
    //    out-of-range literal; the SQLite family cannot know the caller already
    //    rounded it. Callers pass BigInt or decimal strings at this boundary.
    return `${VALUES.length} exact round-trips (BigInt + string); ${defaultNote}`;
  } finally {
    await conn.exec(`DROP TABLE IF EXISTS ${TABLE}`);
  }
}

await runEngines("bigint-roundtrip", probe);

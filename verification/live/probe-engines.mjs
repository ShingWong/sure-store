// SPDX-License-Identifier: MIT
// Shared live-probe engine connections for SQLite, Turso and PostgreSQL.
//
// Absent drivers or unreachable servers raise SkipProbe with a reason; an
// engine that connects and then produces a wrong value is a failure.

import { DatabaseSync } from "node:sqlite";

import { loadDocument, renderPlaceholder } from "../../impl/ts/index.ts";

const DOC = loadDocument();

export const BINDING_FOR = {
  sqlite: "node:sqlite",
  turso: "@tursodatabase/database/compat",
  postgres: "pg",
};

export class SkipProbe extends Error {}

/** Placeholder for engine `name`'s binding, composed from the contract. */
export function placeholder(name, index) {
  const bindingName = BINDING_FOR[name];
  const binding = DOC.bindings?.[bindingName];
  if (!binding || typeof binding === "string") {
    throw new Error(`contract does not describe binding ${bindingName}`);
  }
  return renderPlaceholder(binding.params, index);
}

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

async function openSqlite() {
  const db = new DatabaseSync(":memory:");
  const version = db.prepare("SELECT sqlite_version() AS v").get().v;
  return {
    name: "sqlite",
    label: `node:sqlite / SQLite ${version}`,
    async exec(sql, params = []) {
      if (params.length > 0) db.prepare(sql).run(...params);
      else db.exec(sql);
    },
    async allDefault(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async allExact(sql, params = []) {
      const stmt = db.prepare(sql);
      stmt.setReadBigInts(true);
      return stmt.all(...params);
    },
    async close() {
      db.close();
    },
  };
}

async function openTurso() {
  let mod;
  try {
    mod = await import("@tursodatabase/database/compat");
  } catch {
    throw new SkipProbe("install @tursodatabase/database to run the Turso probe");
  }
  const db = new mod.Database(":memory:");
  const version = db.prepare("SELECT sqlite_version() AS v").get().v;
  return {
    name: "turso",
    label: `@tursodatabase/database/compat / Turso SQLite ${version}`,
    async exec(sql, params = []) {
      if (params.length > 0) db.prepare(sql).run(...params);
      else db.exec(sql);
    },
    async allDefault(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async allExact(sql, params = []) {
      const stmt = db.prepare(sql);
      stmt.safeIntegers(true);
      return stmt.all(...params);
    },
    async close() {
      db.close();
    },
  };
}

async function openPostgres() {
  let mod;
  try {
    mod = await import("pg");
  } catch {
    throw new SkipProbe("install pg to run the PostgreSQL probe");
  }
  const { Client } = mod.default ?? mod;
  const client = new Client({ ...pgConfig(), connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
  } catch (err) {
    throw new SkipProbe(`postgres unreachable (${String(err && err.message).split("\n")[0]})`);
  }
  const version = (await client.query("SELECT version() AS v")).rows[0].v;
  const run = async (sql, params = []) =>
    params.length > 0 ? client.query(sql, params) : client.query(sql);
  return {
    name: "postgres",
    label: `pg / ${String(version).split(" on ")[0]}`,
    async exec(sql, params = []) {
      await run(sql, params);
    },
    async allDefault(sql, params = []) {
      return (await run(sql, params)).rows;
    },
    async allExact(sql, params = []) {
      return (await run(sql, params)).rows;
    },
    async close() {
      await client.end();
    },
  };
}

export async function openEngine(name) {
  if (name === "sqlite") return openSqlite();
  if (name === "turso") return openTurso();
  if (name === "postgres") return openPostgres();
  throw new Error(`unknown probe engine ${name}`);
}

export const ENGINE_NAMES = ["sqlite", "turso", "postgres"];

/** Run a probe body across all three engines with honest skip/fail reporting. */
export async function runEngines(label, body) {
  const requireAll = process.argv.includes("--require-all");
  const counts = { pass: 0, skip: 0, fail: 0 };
  const skipped = [];
  for (const name of ENGINE_NAMES) {
    let conn;
    try {
      conn = await openEngine(name);
    } catch (err) {
      if (err instanceof SkipProbe) {
        counts.skip += 1;
        skipped.push(name);
        console.log(`${label} [${name}]: SKIP — ${err.message}`);
        continue;
      }
      counts.fail += 1;
      console.log(`${label} [${name}]: FAIL — ${String(err && err.message).split("\n")[0]}`);
      continue;
    }
    try {
      const detail = await body(conn);
      counts.pass += 1;
      console.log(`${label} [${name}]: OK — ${conn.label}${detail ? `; ${detail}` : ""}`);
    } catch (err) {
      counts.fail += 1;
      console.log(`${label} [${name}]: FAIL — ${String(err && err.message).split("\n")[0]}`);
    } finally {
      try {
        await conn.close();
      } catch {}
    }
  }
  console.log(
    `${label}: ${counts.pass} passed, ${counts.skip} skipped, ${counts.fail} failed` +
      (skipped.length ? ` (skipped: ${skipped.join(", ")})` : ""),
  );
  if (counts.fail > 0) process.exit(1);
  if (requireAll && counts.skip > 0) {
    console.log(`--require-all: ${counts.skip} engine(s) skipped`);
    process.exit(1);
  }
}

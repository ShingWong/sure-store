// SPDX-License-Identifier: MIT
// @shing.wong/sure-store-driver-pg
//
// The `pg` binding, as a driver.
//
// `open()` is the raw asynchronous binding surface used by the behavioural
// fixtures; `openDriver()` exposes the uniform runtime StoreDriver shared with
// the SQLite-family drivers.
//
// The measured trap in contracts/engines.json is enforced here by construction:
// a PostgreSQL transaction belongs to a CONNECTION, not a pool. `withTransaction`
// checks out ONE client, runs BEGIN/COMMIT/ROLLBACK on that client, and passes
// the callback a transaction handle bound to that client. A query issued on the
// pool handle during the transaction would run autocommit on another connection.

import { Client, Pool } from "pg";
import type { QueryResult } from "pg";

import {
  assertBindingFacts,
  loadDocument,
  normalizeExecuteResult,
  readSchemaVersion,
  transactionStatements,
  writeSchemaVersion,
  type BindingFacts,
  type ContractDocument,
  type StoreDriver,
  type StoreExecuteResult,
  type StoreTransaction,
  type StoreValue,
} from "@shing.wong/sure-store";

/** The binding this driver implements. Named per binding, never per engine. */
export const binding = "pg";

/** pg's OID for 8-byte integers; returned as text by default, normalized to bigint. */
const INT8_OID = 20;

export interface PgConnectionOptions {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  options?: string;
  ssl?: unknown;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  [key: string]: unknown;
}

export interface DriverEnvelope {
  rowCount: number | null;
  command?: string;
  rows?: Record<string, unknown>[];
}

export interface Queryable {
  all(sql: string, params?: readonly unknown[]): Promise<Record<string, unknown>[]>;
  run(sql: string, params?: readonly unknown[]): Promise<DriverEnvelope>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

/** Fail closed when the contract no longer describes this binding. */
export function assertBindingSupported(
  doc: ContractDocument = loadDocument(),
): BindingFacts {
  return assertBindingFacts(
    binding,
    { params: "positional-dollar", affectedField: "rowCount", insertIdField: null },
    doc,
  );
}

/**
 * Resolve connection options without baking in consumer defaults.
 *
 * Explicit options win; otherwise a standard connection URL env var is used if
 * present; otherwise pg reads its own standard PG* environment variables.
 */
function resolveConfig(options: PgConnectionOptions = {}): Record<string, unknown> {
  if (Object.keys(options).length > 0) return { ...options };
  const url = process.env.PGURL ?? process.env.DATABASE_URL;
  if (url) return { connectionString: url };
  return {};
}

type QueryExecutor = {
  query(sql: string, params?: unknown[]): Promise<QueryResult | QueryResult[]>;
};

async function runQuery(
  executor: QueryExecutor,
  sql: string,
  params: readonly unknown[] = [],
): Promise<QueryResult> {
  const result = params.length > 0 ? await executor.query(sql, [...params]) : await executor.query(sql);
  const last = Array.isArray(result) ? result[result.length - 1] : result;
  if (!last) throw new Error("sure-store: pg returned no result for statement");
  return last;
}

/** Convert pg's default text int8 values into exact bigint values. */
function normalizeRows(result: QueryResult): Record<string, unknown>[] {
  const rows = (result.rows ?? []) as Record<string, unknown>[];
  const int8Names = new Set(
    (result.fields ?? []).filter((field) => field.dataTypeID === INT8_OID).map((field) => field.name),
  );
  if (int8Names.size === 0) return rows;
  return rows.map((row) => {
    const copy = { ...row };
    for (const name of int8Names) {
      const value = copy[name];
      if (typeof value === "string") copy[name] = BigInt(value);
    }
    return copy;
  });
}

/**
 * Open a raw asynchronous connection. Useful for the conformance fixtures and
 * one-shot scratch work; production callers use `openDriver()`.
 */
export async function open(options: PgConnectionOptions = {}): Promise<Queryable> {
  assertBindingSupported();
  const client = new Client(resolveConfig(options));
  await client.connect();
  return {
    async all(sql, params = []) {
      const result = await runQuery(client, sql, params);
      return normalizeRows(result);
    },
    async run(sql, params = []) {
      const result = await runQuery(client, sql, params);
      return {
        rowCount: result.rowCount,
        command: result.command,
        rows: normalizeRows(result),
      };
    },
    async exec(sql) {
      await client.query(sql);
    },
    async close() {
      await client.end();
    },
  };
}

/**
 * Open a runtime StoreDriver backed by a pg Pool.
 *
 * `query`/`execute` on the returned driver use the pool for independent
 * statements. `withTransaction(fn)` checks out a single client, runs the
 * declared transaction statements on it, and hands `fn` a transaction handle
 * bound to that client — enforcing single-connection transaction binding.
 */
export async function openDriver(options: PgConnectionOptions = {}): Promise<StoreDriver> {
  const facts = assertBindingSupported();
  const engineName = facts.engine;
  const pool = new Pool(resolveConfig(options));
  transactionStatements(engineName); // fail closed now if the contract loses tx facts

  const queryOn = async <T extends Record<string, unknown> = Record<string, unknown>>(
    executor: QueryExecutor,
    sql: string,
    params: readonly StoreValue[] = [],
  ): Promise<T[]> => normalizeRows(await runQuery(executor, sql, params)) as T[];

  const executeOn = async (
    executor: QueryExecutor,
    sql: string,
    params: readonly StoreValue[] = [],
  ): Promise<StoreExecuteResult> =>
    normalizeExecuteResult(await runQuery(executor, sql, params), facts);

  const base: StoreTransaction = {
    engineName,
    bindingName: binding,
    query: (sql, params = []) => queryOn(pool, sql, params),
    execute: (sql, params = []) => executeOn(pool, sql, params),
  };

  return {
    ...base,
    async withTransaction<T>(fn: (tx: StoreTransaction) => Promise<T> | T): Promise<T> {
      const client = await pool.connect();
      const txStatementsForThisConnection = transactionStatements(engineName);
      const tx: StoreTransaction = {
        engineName,
        bindingName: binding,
        query: (sql, params = []) => queryOn(client, sql, params),
        execute: (sql, params = []) => executeOn(client, sql, params),
      };
      try {
        await client.query(txStatementsForThisConnection.start);
        const result = await fn(tx);
        await client.query(txStatementsForThisConnection.commit);
        return result;
      } catch (err) {
        try {
          await client.query(txStatementsForThisConnection.abort);
        } catch {
          // Preserve the original failure; the connection is released below.
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async schemaVersion(version?: number): Promise<number> {
      if (version === undefined) return readSchemaVersion(base, engineName);
      return writeSchemaVersion(base, engineName, binding, version);
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

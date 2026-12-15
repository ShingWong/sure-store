// SPDX-License-Identifier: MIT
// @shing.wong/sure-store-driver-node-sqlite
//
// The `node:sqlite` binding, as a driver.
//
// Two surfaces live here:
//   - `open()` — the raw binding surface (`all`/`run`/`exec`/`close`) used by
//     the behavioural fixtures, preserving node:sqlite's own result envelope;
//   - `openDriver()` — the uniform runtime `StoreDriver` surface shared with
//     the Turso and PostgreSQL drivers.
//
// Dependency direction: consumer -> this -> @shing.wong/sure-store. The driver
// carries its binding library's API (DatabaseSync) and nothing about the
// dialect: the facts it depends on are read out of `bindings["node:sqlite"]`,
// and it refuses to run when the contract stops describing what it does.

import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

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
export const binding = "node:sqlite";

/**
 * What `run` returns: node:sqlite's own envelope, unrenamed.
 *
 * Renaming here would hide the very fact binding-scoped fixtures assert — a
 * consumer reads `bindings["node:sqlite"].result.affectedField` from the
 * contract and finds `changes`. The driver reports what the driver reports.
 */
export interface DriverEnvelope {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface Queryable {
  /** Rows for a statement that returns them. */
  all(sql: string, params?: readonly SQLInputValue[]): Record<string, unknown>[];
  /** The raw envelope for one statement. */
  run(sql: string, params?: readonly SQLInputValue[]): DriverEnvelope;
  /** A multi-statement script. sqlite binds no parameters through exec(). */
  exec(sql: string): void;
  close(): void;
}

export interface OpenOptions {
  /** Open the database read-only instead of creating it. */
  readOnly?: boolean;
}

export interface OpenDriverOptions extends OpenOptions {
  /** Database path; defaults to an in-memory database for tests/scratch use. */
  path?: string;
}

/**
 * Fail closed when the contract no longer describes this binding.
 *
 * The driver binds positionally and reports `changes` / `lastInsertRowid`
 * because that is what node:sqlite does. If the tables say otherwise, one of the
 * two is wrong and the driver does not get to guess which. This is also the
 * entry criterion for the slot made checkable: every fact the driver relies on
 * is one the contract carries, and the driver refuses when that stops being so.
 */
export function assertBindingSupported(
  doc: ContractDocument = loadDocument(),
): BindingFacts {
  return assertBindingFacts(
    binding,
    { params: "positional-q", affectedField: "changes", insertIdField: "lastInsertRowid" },
    doc,
  );
}

/**
 * Open a raw connection. `path` defaults to an in-memory database, which is what
 * a test or a scratch check wants; a real consumer passes its store's path.
 */
export function open(path = ":memory:", options: OpenOptions = {}): Queryable {
  assertBindingSupported();
  // options must be an object even when empty: DatabaseSync(path, undefined) throws.
  const db = new DatabaseSync(path, { readOnly: Boolean(options.readOnly) });
  return {
    all(sql, params = []) {
      return db.prepare(sql).all(...(params as SQLInputValue[])) as Record<string, unknown>[];
    },
    run(sql, params = []) {
      return db.prepare(sql).run(...(params as SQLInputValue[])) as unknown as DriverEnvelope;
    },
    exec(sql) {
      db.exec(sql);
    },
    close() {
      db.close();
    },
  };
}

/**
 * Open a runtime StoreDriver.
 *
 * Reads return exact INTEGER values as JavaScript `bigint` (`setReadBigInts`),
 * so 64-bit ids and amounts do not cross the Number precision boundary.
 * `schemaVersion()` uses the contract's `PRAGMA user_version` read/write form,
 * and `withTransaction()` uses the declared transaction statements on this
 * connection.
 */
export async function openDriver(options: OpenDriverOptions = {}): Promise<StoreDriver> {
  const facts = assertBindingSupported();
  const engineName = facts.engine;
  const db = new DatabaseSync(options.path ?? ":memory:", {
    readOnly: Boolean(options.readOnly),
  });
  const txStatements = transactionStatements(engineName);
  let closed = false;

  const query = async <T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly StoreValue[] = [],
  ): Promise<T[]> => {
    const stmt = db.prepare(sql);
    stmt.setReadBigInts(true);
    return stmt.all(...(params as SQLInputValue[])) as T[];
  };

  const execute = async (
    sql: string,
    params: readonly StoreValue[] = [],
  ): Promise<StoreExecuteResult> => {
    const stmt = db.prepare(sql);
    stmt.setReadBigInts(true);
    const raw = stmt.run(...(params as SQLInputValue[]));
    return normalizeExecuteResult(raw, facts);
  };

  const base: StoreTransaction = {
    engineName,
    bindingName: binding,
    query,
    execute,
  };

  return {
    ...base,
    async withTransaction<T>(fn: (tx: StoreTransaction) => Promise<T> | T): Promise<T> {
      db.exec(txStatements.start);
      try {
        const result = await fn(base);
        db.exec(txStatements.commit);
        return result;
      } catch (err) {
        try {
          db.exec(txStatements.abort);
        } catch {
          // Preserve the original failure; the caller can close/reopen.
        }
        throw err;
      }
    },
    async schemaVersion(version?: number): Promise<number> {
      if (version === undefined) return readSchemaVersion(base, engineName);
      return writeSchemaVersion(base, engineName, binding, version);
    },
    async close(): Promise<void> {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}

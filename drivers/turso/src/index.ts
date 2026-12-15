// SPDX-License-Identifier: MIT
// @shing.wong/sure-store-driver-turso
//
// The @tursodatabase/database/compat binding, as a driver.
//
// `open()` preserves the binding's own envelope for the behavioural fixtures;
// `openDriver()` exposes the uniform runtime StoreDriver shared with the
// node:sqlite and PostgreSQL drivers. Every dialect fact (binding params,
// result fields, schema-version SQL, transaction statements) is read from
// contracts/engines.json; the driver carries only the binding library API.

import { Database } from "@tursodatabase/database/compat";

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
export const binding = "@tursodatabase/database/compat";

export interface DriverEnvelope {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

export interface Queryable {
  all(sql: string, params?: readonly unknown[]): Record<string, unknown>[];
  run(sql: string, params?: readonly unknown[]): DriverEnvelope;
  exec(sql: string): void;
  close(): void;
}

export type TursoExperimentalFeature =
  | "views"
  | "strict"
  | "encryption"
  | "index_method"
  | "custom_types"
  | "autovacuum"
  | "vacuum"
  | "triggers"
  | "attach"
  | "generated_columns"
  | "multiprocess_wal"
  | "without_rowid";

export interface OpenOptions {
  /** Engine experimental features, e.g. ["index_method", "triggers"]. */
  experimental?: TursoExperimentalFeature[];
}

export interface OpenDriverOptions extends OpenOptions {
  /** Database path; defaults to an in-memory database for tests/scratch use. */
  path?: string;
}

/** Fail closed when the contract no longer describes this binding. */
export function assertBindingSupported(
  doc: ContractDocument = loadDocument(),
): BindingFacts {
  return assertBindingFacts(
    binding,
    { params: "mixed", affectedField: "changes", insertIdField: "lastInsertRowid" },
    doc,
  );
}

/** Open a raw connection, preserving the binding's result envelope. */
export function open(path = ":memory:", options: OpenOptions = {}): Queryable {
  assertBindingSupported();
  const db = new Database(path, options.experimental ? { experimental: options.experimental } : undefined);
  return {
    all(sql, params = []) {
      return db.prepare(sql).all(...params) as Record<string, unknown>[];
    },
    run(sql, params = []) {
      return db.prepare(sql).run(...params) as unknown as DriverEnvelope;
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
 * `defaultSafeIntegers(true)` makes INTEGER reads exact JavaScript `bigint`
 * values instead of lossy Numbers (measured: the binding's default read loses
 * precision beyond Number.MAX_SAFE_INTEGER). SQLite-family transactions use the
 * declared BEGIN IMMEDIATE form when present.
 */
export async function openDriver(options: OpenDriverOptions = {}): Promise<StoreDriver> {
  const facts = assertBindingSupported();
  const engineName = facts.engine;
  const db = new Database(
    options.path ?? ":memory:",
    options.experimental ? { experimental: options.experimental } : undefined,
  );
  db.defaultSafeIntegers(true);
  const txStatements = transactionStatements(engineName);
  let closed = false;

  const query = async <T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly StoreValue[] = [],
  ): Promise<T[]> => db.prepare(sql).all(...params) as T[];

  const execute = async (
    sql: string,
    params: readonly StoreValue[] = [],
  ): Promise<StoreExecuteResult> => {
    const raw = db.prepare(sql).run(...params);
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

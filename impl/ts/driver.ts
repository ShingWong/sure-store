// SPDX-License-Identifier: MIT
// sure-store — shared runtime StoreDriver contract and contract-derived helpers.
//
// Pure types plus helpers over contracts/engines.json. No binding library is
// imported here: drivers live in sibling packages and carry their binding's API,
// while every dialect fact they use (result envelope fields, placeholder style,
// schema-version SQL, transaction statements) comes from the contract.

import { loadDocument } from "./load.ts";
import type { ContractDocument } from "./load.ts";
import { renderPlaceholder } from "./render.ts";

/** A value that can be bound to a statement by a runtime driver. */
export type StoreValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | Uint8Array
  | Date;

/** The uniform envelope returned by `StoreDriver.execute`. */
export interface StoreExecuteResult {
  /** Rows changed/returned by the statement, read from the binding's contract field. */
  affectedRows: number;
  /** Inserted id when the binding reports one; null when it does not (pg). */
  insertId: bigint | null;
}

/** The statement surface shared by a driver and a transaction-scoped handle. */
export interface StoreExecutor {
  /** Run a statement that returns rows. Integer values preserve exactness. */
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly StoreValue[],
  ): Promise<T[]>;
  /** Run a statement that returns the binding's affected-row / insert-id envelope. */
  execute(sql: string, params?: readonly StoreValue[]): Promise<StoreExecuteResult>;
}

/** A handle bound to one connection for the lifetime of a transaction. */
export interface StoreTransaction extends StoreExecutor {
  /** The engine this driver's binding belongs to, read from the contract. */
  readonly engineName: string;
  /** The binding name declared in the contract, e.g. "pg". */
  readonly bindingName: string;
}

/**
 * The uniform runtime driver surface exported by every sibling driver package.
 *
 * Implementations bind parameters using the placeholder style declared for
 * their binding and report the result envelope declared there. Optional runtime
 * drivers are separate packages; importing @shing.wong/sure-store never imports
 * one of them.
 */
export interface StoreDriver extends StoreTransaction {
  /**
   * Run `fn` on a single bound connection inside a driver-managed transaction.
   * The callback must use the supplied handle so every statement runs on that
   * connection; this is especially load-bearing on PostgreSQL, where a pool
   * handle outside the transaction would run autocommit.
   */
  withTransaction<T>(fn: (tx: StoreTransaction) => Promise<T> | T): Promise<T>;
  /** Read the schema version using the engine's declared `schemaVersion.read`. */
  schemaVersion(): Promise<number>;
  /** Write the schema version using the engine's declared `schemaVersion.write`, and return it. */
  schemaVersion(version: number): Promise<number>;
  /** Close the connection or pool. */
  close(): Promise<void>;
}

/** Binding facts carried by contracts/engines.json under `bindings.<name>`. */
export interface BindingFacts {
  engine: string;
  params: "positional-q" | "positional-dollar" | "mixed" | "named";
  paramsNote?: string;
  result: {
    affectedField: string;
    insertIdField?: string | null;
    rowsField: string;
  };
  resultNote?: string;
}

/** Read one binding entry from the contract, failing closed when it is absent. */
export function readBinding(
  bindingName: string,
  doc: ContractDocument = loadDocument(),
): BindingFacts {
  const bindings = doc.bindings as Record<string, string | BindingFacts | undefined>;
  const facts = bindings?.[bindingName];
  if (!facts || typeof facts === "string") {
    throw new Error(`sure-store: the contract does not describe the "${bindingName}" binding`);
  }
  return facts;
}

export interface BindingExpectation {
  params?: string;
  affectedField?: string;
  insertIdField?: string | null;
}

/**
 * Fail closed when the contract stops describing a binding the way the driver
 * implements it. Carries no fallback dialect: a disagreement is an error.
 */
export function assertBindingFacts(
  bindingName: string,
  expected: BindingExpectation,
  doc: ContractDocument = loadDocument(),
): BindingFacts {
  const facts = readBinding(bindingName, doc);
  if (expected.params !== undefined && facts.params !== expected.params) {
    throw new Error(
      `sure-store: "${bindingName}" declares params "${facts.params}", but this driver ` +
        `binds "${expected.params}". Refusing to guess — see bindings in contracts/engines.json.`,
    );
  }
  if (expected.affectedField !== undefined && facts.result?.affectedField !== expected.affectedField) {
    throw new Error(
      `sure-store: "${bindingName}" declares result.affectedField ` +
        `${JSON.stringify(facts.result?.affectedField)}, but this driver reports ` +
        `${JSON.stringify(expected.affectedField)}.`,
    );
  }
  if (
    expected.insertIdField !== undefined &&
    (facts.result?.insertIdField ?? null) !== expected.insertIdField
  ) {
    throw new Error(
      `sure-store: "${bindingName}" declares result.insertIdField ` +
        `${JSON.stringify(facts.result?.insertIdField ?? null)}, but this driver reports ` +
        `${JSON.stringify(expected.insertIdField)}.`,
    );
  }
  return facts;
}

/** Convert a binding's raw result envelope into the uniform StoreExecuteResult. */
export function normalizeExecuteResult(
  raw: unknown,
  binding: BindingFacts,
): StoreExecuteResult {
  const obj = raw as Record<string, unknown> | null | undefined;
  const affectedRaw = obj?.[binding.result.affectedField];
  const affectedRows = Number(affectedRaw ?? 0);
  if (!Number.isFinite(affectedRows)) {
    throw new Error(
      `sure-store: binding "${binding.engine}" reported a non-numeric affected count ` +
        `in field "${binding.result.affectedField}"`,
    );
  }
  const insertField = binding.result.insertIdField ?? null;
  let insertId: bigint | null = null;
  if (insertField) {
    const value = obj?.[insertField];
    if (value !== null && value !== undefined) {
      insertId = typeof value === "bigint" ? value : BigInt(value as number | string);
    }
  }
  return { affectedRows, insertId };
}

/** The declared read statement for an engine's schema version. */
export function renderSchemaVersionRead(
  engineName: string,
  doc: ContractDocument = loadDocument(),
): string {
  const engine = doc.engines[engineName];
  if (!engine) {
    throw new Error(`sure-store: unknown engine '${engineName}' — refusing to guess a dialect`);
  }
  const sql = engine.schemaVersion?.read;
  if (!sql) {
    throw new Error(`sure-store: engine "${engineName}" does not declare schemaVersion.read`);
  }
  if (/\{[^}]+\}|\?|\$\d+/.test(sql)) {
    throw new Error(
      `sure-store: schemaVersion.read for "${engineName}" carries a placeholder: ${sql}`,
    );
  }
  return sql;
}

/**
 * Render the declared schema-version write statement.
 *
 * SQLite-family engines declare `PRAGMA user_version = {n}` (an identifier-free
 * numeric literal template); table-backed engines declare a bindable `?` write.
 * Both forms come from the contract, and an unrecognised template fails closed.
 */
export function renderSchemaVersionWrite(
  engineName: string,
  bindingName: string,
  version: number,
  doc: ContractDocument = loadDocument(),
): { sql: string; params: StoreValue[] } {
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new Error(`sure-store: schema version must be a non-negative safe integer, got ${version}`);
  }
  const engine = doc.engines[engineName];
  if (!engine) {
    throw new Error(`sure-store: unknown engine '${engineName}' — refusing to guess a dialect`);
  }
  const binding = readBinding(bindingName, doc);
  if (binding.engine !== engineName) {
    throw new Error(
      `sure-store: binding "${bindingName}" belongs to engine "${binding.engine}", not "${engineName}"`,
    );
  }
  const template = engine.schemaVersion?.write;
  if (!template) {
    throw new Error(`sure-store: engine "${engineName}" does not declare schemaVersion.write`);
  }
  const hasN = template.includes("{n}");
  const placeholders = template.match(/\?/g) ?? [];
  if (hasN && placeholders.length > 0) {
    throw new Error(`sure-store: schemaVersion.write mixes templates: ${template}`);
  }
  if (hasN) {
    if (/\{[^}]*\}|\$\d+/.test(template.replaceAll("{n}", ""))) {
      throw new Error(`sure-store: schemaVersion.write has an unknown token: ${template}`);
    }
    return { sql: template.replaceAll("{n}", String(version)), params: [] };
  }
  if (placeholders.length === 1) {
    const sql = template.replace("?", renderPlaceholder(binding.params, 1));
    return { sql, params: [version] };
  }
  throw new Error(
    `sure-store: schemaVersion.write for "${engineName}" has no recognised placeholder: ${template}`,
  );
}

/** Convert the single column returned by schemaVersion.read into a number. */
export function parseSchemaVersionRow(rows: Record<string, unknown>[]): number {
  if (rows.length === 0) return 0;
  const keys = Object.keys(rows[0]);
  if (keys.length !== 1) {
    throw new Error(
      `sure-store: schemaVersion.read must return one column, got ${keys.length} (${keys.join(", ")})`,
    );
  }
  const numeric = Number(rows[0][keys[0]]);
  if (!Number.isSafeInteger(numeric) || numeric < 0) {
    throw new Error(`sure-store: schemaVersion.read returned a non-integer value: ${String(rows[0][keys[0]])}`);
  }
  return numeric;
}

/** Read a schema version through any StoreExecutor using the contract's SQL. */
export async function readSchemaVersion(
  executor: StoreExecutor,
  engineName: string,
  doc: ContractDocument = loadDocument(),
): Promise<number> {
  const rows = await executor.query(renderSchemaVersionRead(engineName, doc));
  return parseSchemaVersionRow(rows);
}

/** Write a schema version through any StoreExecutor using the contract's SQL. */
export async function writeSchemaVersion(
  executor: StoreExecutor,
  engineName: string,
  bindingName: string,
  version: number,
  doc: ContractDocument = loadDocument(),
): Promise<number> {
  const { sql, params } = renderSchemaVersionWrite(engineName, bindingName, version, doc);
  await executor.execute(sql, params);
  return version;
}

/** Transaction statements declared for an engine, failing closed if absent. */
export function transactionStatements(
  engineName: string,
  doc: ContractDocument = loadDocument(),
): { start: string; commit: string; abort: string } {
  const engine = doc.engines[engineName] as
    | (typeof doc.engines[string] & {
        tx?: { start?: string; startImmediate?: string | null; commit?: string; abort?: string };
      })
    | undefined;
  const tx = engine?.tx;
  if (!engine || !tx?.start || !tx.commit || !tx.abort) {
    throw new Error(`sure-store: engine "${engineName}" does not declare a transaction block`);
  }
  // Prefer the immediate form when an engine declares one (SQLite-family): a
  // driver-managed transaction that will write should take the write lock up
  // front rather than fail on lock upgrade. Postgres declares it null.
  return {
    start: tx.startImmediate ?? tx.start,
    commit: tx.commit,
    abort: tx.abort,
  };
}

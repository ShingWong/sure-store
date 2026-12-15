// @shing.wong/sure-store — the TypeScript reference implementation.
//
// A reference, not a required dependency: the contract is the JSON tables, and
// any language can consume them. This module exists so TypeScript consumers
// (sure-factor, pai-core) get the rendering for free, and so there is a
// worked example of what the fixtures demand.

export {
  getEngine,
  renderMatchParam,
  renderFtsDdl,
  renderFtsTriggers,
  ftsSyncStatements,
  renderSearch,
  renderPlaceholder,
  ftsConfig,
} from "./render.ts";

export type {
  EngineContract,
  EngineMap,
  EngineFts,
  FtsMatch,
  FtsDdlOptions,
  FtsJoin,
  FtsFilter,
  SearchOptions,
} from "./render.ts";

export { loadContracts, specVersion } from "./load.ts";

export type {
  ColumnRecord,
  ForeignKeyRecord,
  IntrospectionSection,
  PrimaryKeyRecord,
  TableRecord,
} from "./introspect.ts";
export {
  applyNullability,
  normalizeColumns,
  normalizeForeignKeys,
  normalizePrimaryKeys,
  normalizeTables,
  renderIntrospection,
} from "./introspect.ts";

export type { AffinityRule } from "./canonical.ts";
export { canonicalType } from "./canonical.ts";
export type { ContractDocument } from "./load.ts";
export { loadDocument } from "./load.ts";

export type {
  BindingExpectation,
  BindingFacts,
  StoreDriver,
  StoreExecuteResult,
  StoreExecutor,
  StoreTransaction,
  StoreValue,
} from "./driver.ts";
export {
  assertBindingFacts,
  normalizeExecuteResult,
  parseSchemaVersionRow,
  readBinding,
  readSchemaVersion,
  renderSchemaVersionRead,
  renderSchemaVersionWrite,
  transactionStatements,
  writeSchemaVersion,
} from "./driver.ts";

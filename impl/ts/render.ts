// sure-store — reference renderer (TypeScript).
//
// Pure functions over an EngineContract. Nothing here reads a file or opens a
// database: the contract is passed in, so this module is testable and the
// loader is a separate concern (see load.ts).
//
// Every string this module produces is pinned by verification/fixtures/, and
// the values it reads come from contracts/engines.json, which was measured
// against live engines. Do not add a dialect fact here — add it to the table.

export interface FtsMatch {
  param: "quoted-phrases" | "plain-text";
  predicate: string;
  searchFrom: string;
}

export interface EngineFts {
  storage: string;
  ddl: string;
  indexDdl?: string;
  defaultConfig?: string;
  configs?: string[];
  sync: "core" | "engine" | "triggers";
  triggers?: string[];
  match: FtsMatch;
  semantics: string;
  prefixSearch?: boolean;
  ranking: string | null;
  requires?: string[];
  traps?: string[];
}

/** One introspection statement, as declared per section in the contract. */
export interface IntrospectionQuery {
  sql?: string;
  /** How a per-table statement receives its table: inlined and quoted, or bound. */
  tableRef?: "inline-quoted" | "bound";
  constraintKey?: string;
  fields?: Record<string, string | null>;
  nullability?: { field: string; nullableValue: unknown };
  primaryKeyPosition?: string | null;
}

export interface EngineIntrospection {
  scope: "per-table" | "set-based";
  params?: string[];
  tables?: IntrospectionQuery;
  columns?: IntrospectionQuery;
  primaryKeys?: IntrospectionQuery | { source: "columns" };
  foreignKeys?: IntrospectionQuery;
  traps?: string[];
}

export interface CanonicalTypes {
  by: "affinity" | "udt_name";
  map?: Record<string, string>;
  note?: string;
}

export interface AffinityAxisRule {
  match: "contains" | "contains-or-empty" | "otherwise";
  values?: string[];
  canonical: string;
}

export interface TypeAxis {
  canonical: string[];
  affinity: { rules: AffinityAxisRule[]; note?: string };
  note?: string;
}

export interface EngineContract {
  kind: string;
  fileFormat: string | null;
  conformance: string;
  network?: boolean;
  identity: { strategy: string; ddl: string; autoAssigns: boolean };
  schemaVersion: { strategy: string; table?: string; read: string; write: string };
  columnProbe: { strategy: string; sql: string };
  fts: EngineFts;
  introspection?: EngineIntrospection;
  /** Quote character for identifiers; used where a name cannot be bound. */
  identifierQuote?: string;
  /** Generation map (logical -> DDL) and the introspection map (engine -> axis). */
  types?: {
    enforced: boolean;
    map: Record<string, string>;
    canonical?: CanonicalTypes;
    note?: string;
  };
  /** Transaction statements and ownership axis; read by runtime drivers. */
  tx?: {
    start: string;
    startImmediate: string | null;
    commit: string;
    abort: string;
    savepoint?: boolean;
    isolationLevels?: string[];
    forUpdate?: boolean;
    advisoryLock?: boolean;
    txOwnership?: string[];
    traps?: string[];
  };
  /** DML capabilities. */
  dml?: {
    returning?: boolean;
    onConflictDoUpdate?: boolean;
    onConflictDoNothing?: boolean;
  };
}

export type EngineMap = Record<string, EngineContract>;

/** Fail closed: an engine the tables do not describe is an error, never a guess. */
export function getEngine(engines: EngineMap, name: string): EngineContract {
  const found = engines[name];
  if (!found) {
    throw new Error(
      `sure-store: unknown engine '${name}' — refusing to guess a dialect. ` +
        `Known: ${Object.keys(engines).sort().join(", ")}`,
    );
  }
  return found;
}

function substitute(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in vars ? vars[key] : whole,
  );
}

/**
 * The match-parameter value, built from the terms the core hands over.
 *
 * The core splits on whitespace and strips quotes, so each term is a single
 * token and quoting one cannot create a phrase. `plain-text` exists because a
 * hand-built tsquery throws on a term carrying tsquery metacharacters —
 * measured; `plainto_tsquery` takes the terms as plain text instead.
 */
export function renderMatchParam(engine: EngineContract, terms: string[]): string {
  const kind = engine.fts.match.param;
  if (kind === "quoted-phrases") {
    return terms.map((t) => `"${t.replace(/"/g, "")}"`).join(" ");
  }
  if (kind === "plain-text") {
    return terms.join(" ");
  }
  throw new Error(`sure-store: unknown match param kind '${kind}'`);
}

/**
 * The text-search config a renderer may use.
 *
 * `fts.defaultConfig` is the **parity** config — on postgres `simple`, which
 * stems nothing, the closest match to sqlite's `unicode61` (spec/03). A declared
 * non-parity config (`english`) is a real capability, not a hazard to prohibit:
 * it is asked for **by name**, never selected by default, and the trap beside it
 * in the tables records that it matches more than the other engines would.
 *
 * An undeclared config refuses. Rendering `to_tsvector('klingon', …)` would be
 * accepted by neither engine nor contract, and a silent fallback to the default
 * would hide the caller's mistake — the same failure this repository keeps
 * designing out.
 */
export function ftsConfig(engine: EngineContract, requested?: string): string {
  if (requested !== undefined) {
    const declared = engine.fts?.configs ?? [];
    if (!declared.includes(requested)) {
      throw new Error(
        `sure-store: fts config "${requested}" is not declared for this engine ` +
          `(declared: ${declared.length ? declared.join(", ") : "none"}) — refusing to render a guess`,
      );
    }
  }
  return requested ?? engine.fts?.defaultConfig ?? "";
}

export interface FtsDdlOptions {
  name: string;
  table: string;
  cols: string[];
  config?: string;
}

/** The statements that materialise the search index (1 or 2, per engine). */
export function renderFtsDdl(engine: EngineContract, opts: FtsDdlOptions): string[] {
  const vars: Record<string, string> = {
    name: opts.name,
    table: opts.table,
    cols: opts.cols.join(", "),
    config: ftsConfig(engine, opts.config),
    expr: opts.cols.map((c) => `coalesce(${c},'')`).join(" || ' ' || "),
  };
  const statements = [substitute(engine.fts.ddl, vars)];
  if (engine.fts.indexDdl) statements.push(substitute(engine.fts.indexDdl, vars));
  return statements;
}

/**
 * The statements that keep the index current — `[]` when the engine maintains
 * its own index, which is not a translation but a deletion: the core emits
 * fewer statements on those engines.
 */
export function ftsSyncStatements(
  engine: EngineContract,
  opts: { name: string; table: string; cols: string[]; idPredicate: string },
): string[] {
  if (engine.fts.sync === "engine" || engine.fts.sync === "triggers") return [];
  const vars: Record<string, string> = {
    name: opts.name,
    table: opts.table,
    cols: opts.cols.join(", "),
    idPredicate: opts.idPredicate,
  };
  return [
    substitute(
      `DELETE FROM {name} WHERE rowid IN (SELECT rowid FROM {table} WHERE {idPredicate})`,
      vars,
    ),
    substitute(
      `INSERT INTO {name}(rowid, {cols}) SELECT rowid, {cols} FROM {table} WHERE {idPredicate}`,
      vars,
    ),
  ];
}

/**
 * The trigger DDL that maintains the index when the SCHEMA owns upkeep.
 *
 * This is the correct shape for an external-content fts5 table: removal needs
 * the documented 'delete' command carrying the OLD column values, which only a
 * trigger has. Hand-maintained sync is invalid for removal — see the engine's
 * `fts.traps`.
 */
export function renderFtsTriggers(
  engine: EngineContract,
  opts: { name: string; table: string; cols: string[] },
): string[] {
  if (!engine.fts.triggers) return [];
  const vars: Record<string, string> = {
    name: opts.name,
    table: opts.table,
    cols: opts.cols.join(", "),
    newCols: ["new.rowid", ...opts.cols.map((c) => `new.${c}`)].join(", "),
    oldCols: ["old.rowid", ...opts.cols.map((c) => `old.${c}`)].join(", "),
    changedGuard: opts.cols.map((c) => `old.${c} IS NOT new.${c}`).join(" OR "),
  };
  return engine.fts.triggers.map((t) => substitute(t, vars));
}

/**
 * How the Nth bound parameter is spelled for a binding style.
 *
 * Compose this WHILE building the statement — never rewrite `?` afterwards. `?`
 * is also the jsonb existence operator and it appears inside string literals, so
 * a textual conversion turns `detail ? 'key'` into `detail $1 'key'`. That
 * distinction is syntactic, not lexical, and no regex recovers it.
 *
 * `mixed` renders `?`: the binding accepts both styles and numbering buys
 * nothing. `named` refuses — no binding uses it, and a positional index cannot
 * name a parameter, so `:p1` would be a fact the tables do not carry.
 */
export function renderPlaceholder(style: string, index: number): string {
  if (!Number.isInteger(index) || index < 1) {
    throw new Error(`placeholder index must be a positive integer, got ${index}`);
  }
  switch (style) {
    case "positional-q":
      return "?";
    case "mixed":
      return "?";
    case "positional-dollar":
      return `$${index}`;
    case "named":
      throw new Error(
        "named placeholders are declared but no binding uses them: a positional index cannot name a parameter, and inventing one would be a fact the tables do not carry",
      );
    default:
      throw new Error(`unknown parameter style "${style}" — not in the tables`);
  }
}

/**
 * Replace the single placeholder of a contract-owned template.
 *
 * The count is asserted, not assumed: `?` is valid SQL of its own (the jsonb
 * existence operator), so a template carrying more than the expected one would
 * be silently mis-bound instead of failing.
 */
function bindOne(template: string, what: string, placeholder: string): string {
  const count = (template.match(/\?/g) ?? []).length;
  if (count !== 1) {
    throw new Error(`${what} must contain exactly one placeholder, found ${count}: ${template}`);
  }
  return template.replace("?", placeholder);
}

/**
 * A relation appended to a search's FROM clause.
 *
 * The contract deliberately carries only SQL fragments: it never learns a
 * consumer's table or column names, so `renderSearch` stays domain-agnostic.
 * `on` is column-to-column SQL and carries no bound parameters; values belong
 * in a filter.
 */
export interface FtsJoin {
  /** `inner` (the default) or `left`. */
  kind?: "inner" | "left";
  /** Table or subquery to join. */
  table: string;
  /** Alias used by `select`, `filters` and `on`. */
  alias?: string;
  /** ON clause, for example `"j.owner_id = m.id"`. */
  on: string;
}

/**
 * A predicate ANDed to the match predicate.
 *
 * `sql` uses `?` for each value; `params` supplies them in order. The renderer
 * composes the binding's placeholder style, so a dollar-style binding receives
 * `$n` rather than a literal `?`.
 */
export interface FtsFilter {
  sql: string;
  params?: ReadonlyArray<string | number>;
}

export interface SearchOptions {
  table: string;
  name: string;
  cols: string[];
  select: string;
  orderBy: string;
  terms: string[];
  limit: number;
  config?: string;
  /** The binding's parameter style. When set, placeholders are composed for it. */
  params?: string;
  /**
   * Relations appended to the FROM clause, in order. The search's own
   * `searchFrom` stays first, so a caller that passes none is unchanged.
   */
  joins?: ReadonlyArray<FtsJoin>;
  /** Predicates ANDed to the match predicate, in order. */
  filters?: ReadonlyArray<FtsFilter>;
}

/** The search statement plus the parameters it binds, in order. */
export function renderSearch(
  engine: EngineContract,
  opts: SearchOptions,
): { sql: string; params: (string | number)[] } {
  const vars: Record<string, string> = {
    name: opts.name,
    table: opts.table,
    cols: opts.cols.join(", "),
    config: ftsConfig(engine, opts.config),
  };
  const ph = (n: number): string => (opts.params ? renderPlaceholder(opts.params, n) : "?");
  const predicate = bindOne(substitute(engine.fts.match.predicate, vars), "the match predicate", ph(1));

  const joins = (opts.joins ?? []).map((join) => {
    const kind = (join.kind ?? "inner").toLowerCase();
    if (kind !== "inner" && kind !== "left") {
      throw new Error(`sure-store: join kind '${join.kind}' is not declared (use inner or left)`);
    }
    if (join.table.trim() === "" || join.on.trim() === "") {
      throw new Error("sure-store: a join needs a non-empty table and ON clause");
    }
    const alias = join.alias ? ` ${join.alias}` : "";
    return `${kind.toUpperCase()} JOIN ${join.table}${alias} ON ${join.on}`;
  });

  // The match parameter is #1; filter parameters follow in order; the limit is
  // last, so adding a filter never renumbers the placeholder a caller saw.
  let nextParam = 2;
  const filters = (opts.filters ?? []).map((filter) => {
    const declared = filter.params ?? [];
    const slots = (filter.sql.match(/\?/g) ?? []).length;
    if (slots !== declared.length) {
      throw new Error(
        `sure-store: filter has ${slots} placeholder(s) but ${declared.length} parameter(s): ${filter.sql}`,
      );
    }
    const sql = filter.sql.replace(/\?/g, () => ph(nextParam++));
    return `(${sql})`;
  });

  const from = [substitute(engine.fts.match.searchFrom, vars), ...joins].filter(Boolean).join(" ");
  const where = [predicate, ...filters.map((filter) => `AND ${filter}`)].join(" ");
  const sql =
    `SELECT ${opts.select} FROM ${from} ` +
    `WHERE ${where} ` +
    `ORDER BY ${opts.orderBy} DESC LIMIT ${ph(nextParam)}`;
  return {
    sql,
    params: [
      renderMatchParam(engine, opts.terms),
      ...(opts.filters ?? []).flatMap((filter) => filter.params ?? []),
      opts.limit,
    ],
  };
}

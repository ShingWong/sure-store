# Guide — consuming, porting, and adding to the contract

This repository ships three things, and they are separable:

| | what it is | who needs it |
|---|---|---|
| `contracts/engines.json` | the facts: what each engine stores and accepts, and what each binding binds | every consumer, every language |
| `impl/ts` | a **reference** renderer: pure functions over the contract, no I/O | TypeScript consumers, and anyone who wants a worked example |
| `verification/fixtures/` | the **contract itself**: cases with inputs and machine-readable checks | every renderer and driver, in any language |

> **No engine-specific SQL without a declared capability.** If the tables do not
> say it, a renderer must error rather than guess. That rule is the whole point;
> everything below is how to keep it.

## 1. Reading the contract

```
engines.<engine>           engine facts (sqlite, turso, postgres)
bindings.<binding>         driver facts, each naming its engine
typeAxis.canonical         engine type name -> canonical type
specVersion                the contract version a consumer pins
```

**Engine facts and binding facts are different, and mixing them is a category
error.**
`params` (placeholder style) and `result` (the affected-row / insert-id
envelope) live under `bindings`, because the same engine can be driven by two
bindings that differ — SQLite accepts `?`, `?NNN`, `:name`, `$name`, but
`node:sqlite` binds **positionally**, so only `?` works through it.

Everything is a value. The only structural facts are the ones that change the
*shape* of what is emitted:

| fact | effect |
|---|---|
| `fts.sync: "triggers"` / `"engine"` | with `engine`, the sync statements are **deleted**, not translated |
| `tx.txOwnership: "driver-managed"` | the core emits **no** transaction statements; the driver owns the frame |
| `bindings.<b>.params` | decides how a bound parameter is spelled, at composition time |

A **trap** is not a capability. `traps[]` records how to get a declared capability
wrong; it never means the capability is unavailable. `caller-issued` on Postgres
is hazardous on a pool handle and measured to work on a bound connection — so it
is declared, with the hazard beside it.

## 2. What a port implements

Two independent things. Most projects need only the first.

1. **A renderer** — pure functions from contract + inputs to SQL and parameters.
   `impl/ts` is one; `verification/run-ts.mjs` checks it against
   `fixtures/render.json`, `introspect.json` and `types.json`.
2. **A runner** — executes `fixtures/tx.json` and `fixtures/stmt-shape.json`
   against a real engine. `verification/run-behaviour.mjs` is one, and
   `verification/python/run_fixtures.py` is a second, in another language.

A **driver** (opening connections, binding parameters) is neither: it is a
sibling package, one per binding. See [spec/05](../spec/05-driver-slot.md).

### Runtime drivers

Three sibling packages implement one binding each and expose the same
`StoreDriver` surface from `@shing.wong/sure-store`:

| package | binding | raw `open()` | runtime `openDriver()` |
|---|---|---|---|
| `...-driver-node-sqlite` | `node:sqlite` | sync `all`/`run`/`exec`/`close` | `StoreDriver` |
| `...-driver-turso` | `@tursodatabase/database/compat` | sync `all`/`run`/`exec`/`close` | `StoreDriver` |
| `...-driver-pg` | `pg` | async `all`/`run`/`exec`/`close` | `StoreDriver` |

`StoreDriver` has `query(sql, params)`, `execute(sql, params)` (returning
`{ affectedRows, insertId }` normalised from the binding's contract fields),
`withTransaction(fn)`, `schemaVersion()` / `schemaVersion(n)`, `close()`, and
`engineName`/`bindingName`. Binding libraries are dependencies of the driver
packages only; the core package remains dependency-free.

Two measured boundaries matter in application code:

- **Transactions are connection-bound on PostgreSQL.** `withTransaction(fn)`
  binds one client for the frame and passes the callback a transaction handle
  that uses only that client. Never call the outer pooled driver inside the
  callback: a pool query runs autocommit on another connection and the failure
  shows up as a missing lock, not an error.
- **`BIGINT` is not `Number`.** Raw `node:sqlite` default reads throw above
  `Number.MAX_SAFE_INTEGER` (and silently round the negative boundary); raw
  Turso default reads silently round both ways; raw `pg` returns exact text.
  `StoreDriver.query` returns exact `bigint` values for integers. Bind `bigint`
  or decimal strings at the boundary, never an unsafe JS number. Measured by
  `verification/live/bigint-roundtrip.mjs`.

## 3. Porting a renderer

1. Read `contracts/engines.json`. Do not transcribe it into code — read it at
   runtime, or generate from it at build time and fail the build on drift.
2. Implement the statement builders the fixtures call, in the same order.
3. Run the render fixtures. A port is correct when it matches them **exactly**,
   including parameter order.
4. Refuse what you do not implement: an engine absent from the tables, a
   placeholder style you cannot bind (`named`), a text-search config the engine
   does not declare.

Two rules that are easy to get wrong and are pinned by fixtures:

- **Compose placeholders, never rewrite finished SQL.** `?` is also the Postgres
  jsonb existence operator and it appears inside string literals, so a textual
  `?` → `$n` pass turns `detail ? 'key'` into `detail $1 'key'`.
- **Count the placeholders you substitute.** `?` is valid SQL on its own, so a
  missed slot binds the wrong parameter silently.

## 4. Porting

### The runner obligation

A runner is correct when it satisfies `verification/fixtures/`, and not before.
The obligations, from [fixtures/README.md](../verification/fixtures/README.md):

1. **Fresh database per case** — state must not leak between cases.
2. **Check `requires` first**, and report a non-run as **SKIPPED** with a reason.
3. **A skip is a result, not a failure** — "this engine cannot express it" and
   "this engine failed it" are different facts. A suite that reports a skip as a
   pass is as wrong as one that reports it as a failure.
4. **Honour `expects: "reject"`** by asserting the refusal, never by letting the
   error escape and calling the crash a pass.
5. **A path that does not resolve is a failure.** `undefined` must never be read
   as "absent": that turns a typo into a skip, and a skip into green.
6. **Declare what you can reach.** An engine with no driver is a skip with a
   reason, not a pass.

### The worked example

`verification/python/run_fixtures.py` is a full runner in Python — standard
library and `sqlite3`, written from the fixtures README rather than ported from
the JavaScript. It reports the same result for all 20 sqlite-family cases as the
JavaScript runner, which is the useful fact: the format is implementable from its
description, not only from its implementation.

What it deliberately does not do: the Python runner ships one driver (sqlite),
so turso and postgres are skipped there; and it refuses a `positional-dollar`
binding, because `{ph}` numbering is expressed by the renderer, not by the
substitution contract. The TypeScript driver packages cover all three engines.

## 5. Adding an engine

1. Run the probes in `verification/live/` against it; record the raw output in
   the commit message. **Never write a dialect fact from memory.**
2. Add the entry to `contracts/engines.json` and extend
   `contracts/engines.schema.json` if the shape needs it.
3. Add the fixtures it must satisfy — including the ones it must **refuse**.
4. Only then touch a renderer.

## 6. Adding a language

Read `contracts/engines.json`, satisfy `verification/fixtures/`, ship a runner
that proves it, and say which engines it reaches. Two runners agreeing is
evidence; one runner alone is an implementation.

## 7. Pitfalls this repository has already paid for

Measured, and recorded where they belong — this list is a shortcut to the
reasoning, not a substitute for the spec.

| pitfall | where it bites | recorded in |
|---|---|---|
| `PRAGMA table_info(?)` is a syntax error | sqlite introspection must inline a quoted identifier | [spec/02](../spec/02-engine-matrix.md) |
| `notnull: 0` on an `INTEGER PRIMARY KEY` | `nullable = rawNullable AND NOT isPrimaryKey` | [spec/02](../spec/02-engine-matrix.md) |
| joining Postgres FK catalogs by name | invents column pairs on composite keys; join via `unique_constraint_name` + `position_in_unique_constraint` | [spec/02](../spec/02-engine-matrix.md) |
| `GENERATED ALWAYS AS IDENTITY` | rejects the explicit ids every importer uses; Postgres identity is `BY DEFAULT` | [spec/02](../spec/02-engine-matrix.md) |
| sqlite's declared type is a hint | `BOOLEAN` maps by affinity to `numeric`; `citext` is not `text` | [spec/06](../spec/06-canonical-types.md) |
| `COUNT(*)` is int8 on Postgres | the driver returns a string; compare by value, not by JS type | [spec/02](../spec/02-engine-matrix.md) |
| `BIGINT` edges at `Number.MAX_SAFE_INTEGER` | raw sqlite/turso bindings return numbers unless safe-integer mode is on; pg returns exact text; `StoreDriver` returns `bigint` and refuses loss | [live README](../verification/live/README.md) |
| pooled query inside a Postgres transaction | runs autocommit on another connection; `StoreDriver.withTransaction` binds one client | [spec/05](../spec/05-driver-slot.md), `contracts/engines.json` `tx.traps` |
| a direct `DELETE` on an external-content fts5 table | raises "database disk image is malformed" for an unindexed rowid; upkeep is triggers | [spec/03](../spec/03-fts-semantics.md) |
| `from_unixtime` / `now()` | engine-specific; both are declared, neither is assumed | `contracts/engines.json` |

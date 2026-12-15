# sure-store — invariant spec

> Status: specified
> Owner: sure-store owner-agent · Version: 0.2.0 · License: MIT
> Depends on: `contracts/engines.json` (specVersion 0.3.0) and the fixture format
> (`formatVersion: 1`) · Consumers: sure-mail, sure-factor, memeng, pai-core,
> sun-portal, sure-document
> Brain: `sure-store` (`positronic_* --dir <sure-store checkout>`)

## 1. Purpose

This document states the enforceable claims behind the engine-agnostic storage
contract: what a dialect fact is, how it is proven, how renderers must agree, and
what must happen when an engine or capability is unknown. The asset is
**measurement**, not prose — `contracts/engines.json` is the machine source, the
language-neutral fixtures are the behavioural contract, and a renderer is correct
only when it satisfies them. The same discipline governs the generic
`components/` catalog: generic controls and synthetic fixtures belong here;
product domains, product data and consumer schemas do not.

### Terms

- **Dialect fact** — a value a renderer needs to emit correct SQL or a driver needs
  to bind it correctly: identity, schema version, column probe, transaction and
  DML capabilities, index kinds, clock, types, server info, identifier quote, FTS
  storage/sync/match/semantics/ranking, introspection statements, and the
  binding's parameter/result envelope.
- **Measurement** — a probe result that names the engine, its version, the setup
  and the raw output. A fact without a measurement is folklore.
- **Capability** — a declared fact a renderer may use. Absence is a refusal, not a
  default.
- **Trap** — a recorded way to get a declared capability wrong. It is a warning,
  never a prohibition on working code.
- **Binding fact** — a property of the driver (`params`, `result`), not of the
  engine. It lives under `bindings.<binding>`.
- **Consumer schema** — a consumer's tables, columns, indexes, constraints and
  migrations. It belongs in the consumer repository.
- **Fixture** — a language-neutral input plus a machine-readable expectation. A
  renderer or runner is correct only when it satisfies the fixtures applicable to
  it.

## 2. Non-goals

- Not a database library, ORM, migration engine, connection pool or transaction
  manager. The contract declares capabilities; consumers and drivers own runtime
  behaviour.
- Not a shared schema DSL. Consumer schemas stay in consumer repositories
  (spec/04 §4).
- Not a driver slot. Drivers are sibling packages named per binding; `impl/ts`
  is a pure reference renderer, not a driver (spec/05).
- Not a promise of semantic parity. Syntax can be abstracted; stemming,
  tokenisation and ranking cannot (spec/03).
- Not a product UI catalog. `components/` holds field-agnostic definitions only;
  product screens, wording, rates, pricing flows and domain data stay in product
  repositories.
- Not a store of consumer schemas, consumer migrations, private terms, secrets or
  credentials.
- Not a substitute for a consumer's own CI. A consumer may use the contract
  without adopting this repository's gates.

## 3. Owned state / forbidden state

| State | Owner | Notes |
|---|---|---|
| `contracts/engines.json` | this part | single machine source of dialect, binding and type-axis facts |
| `contracts/engines.schema.json` | this part | shape of the contract; versioned with it |
| `verification/fixtures/*.json` | this part | language-neutral behavioural contract |
| `verification/live/*` | this part | probes that produced measured facts |
| `impl/ts/*` | this part | reference renderer, pure functions over the contract |
| `spec/0*.md`, `docs/*` | this part | normative explanation; the JSON wins on any disagreement |
| `components/*.yaml`, `components/fixtures/*` | this part | generic catalog definitions and synthetic goldens |
| consumer schemas and migrations | consumer | must not be written here |
| driver/runtime objects, pools, `BEGIN` policy | consumer or driver package | `txOwnership` is an axis, not a shared runtime |
| product screens, domain fields, wording, pricing | product repository | must not be written here |
| private denylist and security tokens | CI secret | never stored in this repository |
| `.positronic/` | local operator | ignored; never published |

## 4. Public contracts

| Contract | Version | Shape | Consumers |
|---|---|---|---|
| `contracts/engines.json` | `specVersion` 0.3.0 | JSON: `specVersion`, `typeAxis`, `engines.<engine>`, `bindings.<binding>` | every consumer, every language |
| `verification/fixtures/*.json` | `formatVersion` 1, `specVersion` 0.3.0 | JSON cases with inputs and machine-readable checks | every renderer and runner |
| `@shing.wong/sure-store` | 0.6.0 | ESM entry, `.d.ts`, `./contracts`, `./spec`; runtime `StoreDriver` types/helpers; ships fixtures and docs | sure-factor, pai-core, sure-document, sure-accounting |
| `@shing.wong/sure-store-driver-node-sqlite` | 0.2.0 | raw `Queryable` + runtime `StoreDriver` over the `node:sqlite` binding | consumers using `node:sqlite` |
| `@shing.wong/sure-store-driver-turso` | 0.1.0 | raw `Queryable` + runtime `StoreDriver` over `@tursodatabase/database/compat` | consumers using Turso |
| `@shing.wong/sure-store-driver-pg` | 0.1.0 | raw async `Queryable` + runtime `StoreDriver` over `pg`, with single-connection transactions | consumers using PostgreSQL |
| `components/*.yaml` + `components/fixtures/*.golden.json` | catalog format | sure-factor catalog YAML with the 0.6 document-part extension; published sure-ui blocks only | sure-factor generator, sun-portal |
| refusal taxonomy | proposed 1.0 | stable `SURE_STORE_*` codes plus a human message | all callers |

### Error taxonomy (required)

A refusal must be **stable and machine-readable**. The proposed public codes are:

| Code | Meaning |
|---|---|
| `SURE_STORE_UNKNOWN_ENGINE` | engine is absent from `engines` |
| `SURE_STORE_UNKNOWN_BINDING` | binding is absent from `bindings` |
| `SURE_STORE_UNDECLARED_FACT` | a required path or capability is absent |
| `SURE_STORE_UNDECLARED_CONFIG` | a text-search config is not declared for the engine |
| `SURE_STORE_UNSUPPORTED_PLACEHOLDER` | a placeholder style cannot be composed |
| `SURE_STORE_UNMAPPED_TYPE` | an engine type is not on the canonical axis |
| `SURE_STORE_INVALID_IDENTIFIER` | a caller-supplied identifier cannot be safely quoted |
| `SURE_STORE_UNSUPPORTED_FIXTURE_FORMAT` | a runner does not implement the fixture `formatVersion` |
| `SURE_STORE_CONTRACT_VERSION_MISMATCH` | fixture and contract `specVersion` disagree |

The current implementation throws `Error` with `sure-store:`-prefixed messages and
matches on prose (`/refusing to guess/`); it does **not** yet expose codes. That is
recorded as `OPEN-SURE-STORE-014`, not claimed as enforced.

### Versioning rules

- `specVersion` is semver over **contract facts**:
  - **MAJOR** — remove or rename a fact path; change the meaning of a declared
    enum value; change placeholder or template semantics; any change a conforming
    renderer would misread.
  - **MINOR** — add an engine, binding, optional fact, config or backwards-
    compatible surface.
  - **PATCH** — notes, traps and prose only; no semantic change.
- A breaking fact change requires, in the same change set: a `specVersion` bump,
  a matching `engines.schema.json` update, fixture `specVersion` updates, new or
  changed fixtures, and a change-log entry. Removal requires a deprecation record
  for at least one MINOR before the MAJOR.
- `formatVersion` is an integer over the **fixture format**. A runner must refuse
  a format it does not implement. Additive optional fields may stay within 1 only
  when a v1 runner can ignore them without misreading anything.
- The npm package version is independent of `specVersion`. The package must state
  which `specVersion` it ships; `loadDocument().specVersion` is authoritative.
  The current 0.6.0 package ships spec 0.3.0; the drivers declare `^0.6.0`
  (package version). The package-to-spec mapping is still recorded as
  `OPEN-SURE-STORE-005`.

## 5. Invariants

| ID | Statement | Type | Enforcement | Evidence | Status |
|---|---|---|---|---|---|
| `SURE-STORE-001` | Every dialect fact in `contracts/engines.json` is traceable to a reproducible probe or recorded measurement that names engine, version, setup and raw output; no fact is written from memory. | process | live probe + review + spec/02 | [live probes](../verification/live/README.md), [sqlite probe](../verification/live/sqlite.mjs), [turso probe](../verification/live/turso.mjs), [postgres probe](../verification/live/postgres.sql), [engine matrix](../spec/02-engine-matrix.md) | specified |
| `SURE-STORE-002` | `contracts/engines.json` is the only normative source of dialect facts; every renderer derives from it and contains no engine-specific literal that the contract does not carry. | integrity | code review + exact render fixtures | [contract](../contracts/engines.json), [renderer](../impl/ts/render.ts), [render fixtures](../verification/fixtures/render.json), [render runner](../verification/run-ts.mjs) | specified |
| `SURE-STORE-003` | An engine absent from `engines`, or a binding absent from `bindings`, fails closed with a refusal; there is no default dialect. | safety | runtime throw + negative fixture | [render.json `failClosed`](../verification/fixtures/render.json), [run-ts fail-closed check](../verification/run-ts.mjs), [driver hook tests](../test/driver-hook.test.mjs) | hardened |
| `SURE-STORE-004` | An undeclared capability, config, type, path or `{token}` fails closed; `undefined` is never read as a falsey decision, no guessed SQL, no empty-string default. | safety | runtime throw + resolver self-check + fixture-format gate | [resolver self-check](../verification/run-behaviour.mjs), [fixture-format tests](../test/fixture-format.test.mjs), [render fixtures](../verification/fixtures/render.json), [types fixtures](../verification/fixtures/types.json) | tested |
| `SURE-STORE-005` | The language-neutral fixtures are the contract: a renderer or runner is correct only when it satisfies every fixture applicable to it exactly, and the format is proven implementable in more than one language. | compat | CI exact-match runners | [render runner](../verification/run-ts.mjs), [behaviour runner](../verification/run-behaviour.mjs), [Python runner](../verification/python/run_fixtures.py), [fixture validation](../verification/validate-fixtures.mjs), [package test](../test/package.test.mjs) | hardened |
| `SURE-STORE-006` | Identical contract plus identical inputs produces byte-identical SQL and parameter order; output does not depend on clock, randomness, environment, object key order or locale. | determinism | exact fixture strings | [render fixtures](../verification/fixtures/render.json), [render runner](../verification/run-ts.mjs), [introspection fixtures](../verification/fixtures/introspect.json) | tested |
| `SURE-STORE-007` | Values are always bound, never interpolated; identifiers that cannot be bound are quoted through `identifierQuote`; the renderer/caller boundary is explicit, and `?` is never rewritten after composition. | security | review + identifier round-trip fixture + compose-time placeholder fixtures | [identifier round-trip](../verification/fixtures/stmt-shape.json), [placeholder fixtures](../verification/fixtures/render.json), [introspection quoting](../impl/ts/introspect.ts), [capability model § Placeholders](../spec/01-capability-model.md) | specified |
| `SURE-STORE-008` | The repository contains no consumer database schema, migration, or proprietary consumer code; illustrative fixture names are not normative for any consumer. | licensing | inventory + review | [AGENTS.md](../AGENTS.md), [README](../README.md), [spec/04 §4](../spec/04-open-questions.md) | specified |
| `SURE-STORE-009` | Outbound is MIT only; inbound dependencies and contributions must be MIT-compatible; copyleft consumers may consume but may not contribute code without relicensing it. | licensing | manifest review + contribution rule | [LICENSE](../LICENSE), [`package.json`](../package.json), [driver manifest](../drivers/node-sqlite/package.json), [README § License](../README.md) | specified |
| `SURE-STORE-010` | Contract and fixture versions are explicit; a breaking fact change bumps `specVersion`, updates the schema and fixtures, and is deprecated for one MINOR before removal. | compat | schema pattern + fixture-version gate + review | [contract schema](../contracts/engines.schema.json), [fixture validator](../verification/validate-fixtures.mjs), [fixture-format tests](../test/fixture-format.test.mjs), [stability bar](../README.md) | specified |
| `SURE-STORE-011` | `components/` holds only generic, field-agnostic, MIT definitions; product screens, domain fields, wording, data and proprietary code stay in product repositories. | licensing | catalog validation + review | [components README](../components/README.md), [validator](../verification/components/validate.mjs), [component tests](../test/components.test.mjs), [coverage gate](../verification/coverage.mjs) | tested |
| `SURE-STORE-012` | Every live probe records engine name/version, setup and raw output in a tracked artifact or commit message; a probe that cannot run reports SKIP with a reason, never PASS. | process | probe + review | [live README](../verification/live/README.md), [engine matrix](../spec/02-engine-matrix.md), [behaviour runner](../verification/run-behaviour.mjs) | specified |
| `SURE-STORE-013` | `params` and `result` are binding facts under `bindings.<binding>`, never engine facts; fixtures scope them and an engine entry must not declare them. | integrity | fixture-format gate + binding-scoped fixtures | [contract bindings](../contracts/engines.json), [fixture format](../verification/fixtures/README.md), [validate-fixtures](../verification/validate-fixtures.mjs), [driver test](../drivers/node-sqlite/test/conformance.test.mjs) | hardened |
| `SURE-STORE-014` | A runner refuses a fixture `formatVersion` it does not implement; v1 is frozen, additive optional changes stay within 1, and anything a v1 runner would misread bumps the version. | compat | validator + negative tests | [validate-fixtures](../verification/validate-fixtures.mjs), [fixture-format tests](../test/fixture-format.test.mjs) | hardened |
| `SURE-STORE-015` | The published package ships `contracts/engines.json`, `verification/fixtures`, `docs` and a compiled entry, so a consumer can verify the contract from the installed artifact. | compat | package test + publish gate | [`package.json` files/exports](../package.json), [package test](../test/package.test.mjs), [publish workflow](../.github/workflows/publish.yml) | hardened |
| `SURE-STORE-016` | Every refusal carries a stable machine-readable code plus a human message; a refusal is never an uncaught `TypeError`, an empty string or a silently skipped case. | safety | runtime errors + negative tests | [render errors](../impl/ts/render.ts), [introspection errors](../impl/ts/introspect.ts), [type errors](../impl/ts/canonical.ts), [fail-closed fixtures](../verification/fixtures/render.json) | specified |
| `SURE-STORE-017` | A verification runner reports a non-run as SKIPPED with a reason; SKIP is never counted as PASS, and a required-engine CI run fails when a driver or server is absent. | process | runner counters + CI `--require-all` | [behaviour runner](../verification/run-behaviour.mjs), [CI workflow](../.github/workflows/ci.yml), [Python runner](../verification/python/run_fixtures.py) | tested |
| `SURE-STORE-018` | `components/fixtures/*.golden.json` are synthetic: seeded, labelled synthetic, invented names, round amounts, future dates, and no real identifiers or product data. | security | synthetic policy + golden replay + tests | [synthetic policy](../verification/components/synthetic.mjs), [component tests](../test/components.test.mjs), [catalog runner](../verification/run-components.mjs) | hardened |
| `SURE-STORE-019` | Every runtime `StoreDriver` adapter exposes the uniform surface (`query`, `execute`, `withTransaction`, `schemaVersion`, `close`, `engineName`/`bindingName`) derived from the contract; PostgreSQL transactions bind one connection; exact 64-bit integers round-trip without precision loss; atomic lease-lock upsert works on all three engines. | compat | driver conformance tests + live probes | [driver types/helpers](../impl/ts/driver.ts), [node-sqlite driver](../drivers/node-sqlite/README.md), [turso driver](../drivers/turso/README.md), [pg driver](../drivers/pg/README.md), [bigint probe](../verification/live/bigint-roundtrip.mjs), [lease lock probe](../verification/live/lease-lock-upsert.mjs) | tested |

### Measured surface and probe coverage

The values are not retyped here; `spec/02` and `contracts/engines.json` carry them.
This table maps each fact family to the probe that is supposed to prove it, so a
reviewer can see where the measurement chain is complete and where it is not.

| Fact family | Contract path | Probe / evidence | Coverage |
|---|---|---|---|
| identity, schema version, column probe | `engines.<e>.identity`, `.schemaVersion`, `.columnProbe` | [postgres.sql](../verification/live/postgres.sql), [sqlite.mjs](../verification/live/sqlite.mjs), [spec/02](../spec/02-engine-matrix.md) | partial — the Postgres probe is stale on identity (`ALWAYS` vs `BY DEFAULT`) |
| FTS storage, sync, match, semantics, ranking | `engines.<e>.fts` | [sqlite.mjs](../verification/live/sqlite.mjs), [turso.mjs](../verification/live/turso.mjs), [postgres.sql](../verification/live/postgres.sql), [spec/03](../spec/03-fts-semantics.md) | covered for three engines; prefix search and ranking are unused |
| transactions, DML, index kinds | `engines.<e>.tx`, `.dml`, `.indexKinds` | [tx-matrix.cjs](../verification/live/tx-matrix.cjs), [tx-matrix-pg.sh](../verification/live/tx-matrix-pg.sh), [stmt-shape.cjs](../verification/live/stmt-shape.cjs) | covered |
| clock, types, server info, identifier quote | `engines.<e>.clock`, `.types`, `.serverInfo`, `.identifierQuote` | [stmt-shape.cjs](../verification/live/stmt-shape.cjs), [stmt-shape-pg.sh](../verification/live/stmt-shape-pg.sh), [spec/02](../spec/02-engine-matrix.md) | covered |
| introspection statements | `engines.<e>.introspection` | [introspect-sqlite.mjs](../verification/live/introspect-sqlite.mjs), [introspect-postgres.sh](../verification/live/introspect-postgres.sh) | sqlite + postgres; Turso absent on purpose (`OPEN-SURE-STORE-002`) |
| canonical type axis | `typeAxis`, `engines.<e>.types.canonical` | [types.json](../verification/fixtures/types.json), [spec/06](../spec/06-canonical-types.md) | partial — the 21-type Postgres measurement has a record but no dedicated probe file |
| binding params and result envelope | `bindings.<binding>.*` | [stmt-shape.cjs](../verification/live/stmt-shape.cjs), [stmt-shape-pg-driver.cjs](../verification/live/stmt-shape-pg-driver.cjs) | covered |
| exact 64-bit integer boundary and lease-lock upsert | `typeAxis` bigint, `dml.onConflictDoUpdate` | [bigint-roundtrip.mjs](../verification/live/bigint-roundtrip.mjs), [lease-lock-upsert.mjs](../verification/live/lease-lock-upsert.mjs) | covered on sqlite 3.54.1, Turso 3.50.4 and PostgreSQL 16.16 |
| fixture format | `formatVersion`, `specVersion` | [validate-fixtures.mjs](../verification/validate-fixtures.mjs), [fixture-format tests](../test/fixture-format.test.mjs) | enforced in CI |

### Invariant detail (when needed)

```yaml
id: SURE-STORE-001
statement: >
  Every dialect fact in contracts/engines.json is traceable to a reproducible
  probe or a recorded measurement naming engine, version, setup and raw output.
  No fact is added from memory.
type: process
enforcement:
  - run verification/live/* against a live engine before changing a fact
  - record raw output in the commit message or a tracked artifact
  - review spec/02 and the contract in the same change set
evidence:
  - verification/live/README.md
  - verification/live/sqlite.mjs
  - verification/live/turso.mjs
  - verification/live/postgres.sql
  - spec/02-engine-matrix.md
status: specified
failure: >
  A fact without a probe is not mergeable; CI does not yet detect an unprobed
  fact (OPEN-SURE-STORE-001).
```

```yaml
id: SURE-STORE-003
statement: >
  An engine absent from `engines`, or a binding absent from `bindings`, fails
  closed with a refusal. There is no default dialect and no silent fallback.
type: safety
enforcement:
  - getEngine throws on an unknown engine
  - the behaviour runner rejects an undeclared --driver binding before any case
  - the driver refuses a contract that no longer describes its binding
evidence:
  - verification/fixtures/render.json (failClosed)
  - verification/run-ts.mjs (fail-closed block)
  - test/driver-hook.test.mjs
status: hardened
failure: >
  Refuses. The stable codes SURE_STORE_UNKNOWN_ENGINE /
  SURE_STORE_UNKNOWN_BINDING are specified in SURE-STORE-016 but not yet
  implemented.
```

```yaml
id: SURE-STORE-004
statement: >
  An undeclared capability, config, type, contract path or {token} fails closed.
  `undefined` is never read as a falsey decision; no guessed SQL; no empty-string
  default.
type: safety
enforcement:
  - resolver throws on an unresolved path or token
  - ftsConfig refuses a config absent from fts.configs
  - canonicalType refuses an unmapped type
  - introspection refuses an engine without the requested section
evidence:
  - verification/run-behaviour.mjs (--self-check)
  - test/fixture-format.test.mjs
  - verification/fixtures/render.json
  - verification/fixtures/types.json
status: tested
failure: >
  SURE_STORE_UNDECLARED_FACT / SURE_STORE_UNDECLARED_CONFIG /
  SURE_STORE_UNMAPPED_TYPE. Known fail-open defaults remain in
  impl/ts/render.ts (ftsConfig) and impl/ts/introspect.ts (identifierQuote);
  see OPEN-SURE-STORE-004.
```

```yaml
id: SURE-STORE-007
statement: >
  Values are always bound, never interpolated. Identifiers that cannot be bound
  are quoted through identifierQuote. The renderer/caller boundary is explicit:
  the caller supplies trusted schema identifiers; the renderer never accepts an
  untrusted value as an identifier. Placeholders are composed, never rewritten.
type: security
enforcement:
  - bound values in renderSearch; no textual ? -> $n pass
  - identifier quoting and quote doubling in renderIntrospection
  - identifier round-trip fixture
evidence:
  - verification/fixtures/stmt-shape.json (identifier-quote-round-trip)
  - verification/fixtures/render.json (placeholder, injection rationale)
  - impl/ts/introspect.ts (quoteIdent)
  - spec/02-engine-matrix.md (tableRef safety obligation)
status: specified
failure: >
  SURE_STORE_INVALID_IDENTIFIER; current renderers concatenate identifiers in
  renderFtsDdl/renderSearch and have no negative injection test
  (OPEN-SURE-STORE-006).
```

```yaml
id: SURE-STORE-010
statement: >
  Contract and fixture versions are explicit. A breaking fact change bumps
  specVersion, updates the schema and fixtures, and is deprecated for one MINOR
  before removal.
type: compat
enforcement:
  - engines.schema.json requires semver specVersion
  - fixtures must equal the contract specVersion
  - formatVersion is refused when unimplemented
evidence:
  - contracts/engines.schema.json
  - verification/validate-fixtures.mjs
  - test/fixture-format.test.mjs
  - README.md (stability bar)
status: specified
failure: >
  SURE_STORE_CONTRACT_VERSION_MISMATCH; no deprecation field or breaking-change
  detector exists yet (OPEN-SURE-STORE-005).
```

## 6. Bounds and concurrency

- The renderer is a set of pure functions over an in-memory contract. It performs
  no I/O, opens no connection and uses no clock, randomness or global mutable
  state.
- `loadDocument`/`loadContracts` are the only filesystem readers; they read and
  parse the contract per call. There is no cache to invalidate.
- SQL length is bounded only by the caller's inputs. No truncation or fixed
  maximum is claimed; a caller needing a cap must enforce it above the renderer.
- The contract declares transaction capabilities but owns no transaction. Who
  issues `BEGIN` is `tx.txOwnership`; connection binding, pooling, timeouts and
  retries belong to the driver or consumer.
- Parameter order is normative: the nth bound value corresponds to the nth
  composed placeholder. A renderer must not reorder or renumber after
  composition.
- Introspection records are ordered by the declared ordinal. Table-level sorting
  currently uses `localeCompare`; that is deterministic within one runtime but
  may vary by locale/ICU (`OPEN-SURE-STORE-012`).

## 7. Failure and degradation

| Condition | Required behaviour | Current state |
|---|---|---|
| unknown engine | refuse with `SURE_STORE_UNKNOWN_ENGINE` | thrown; negative fixture passes |
| unknown binding | refuse before use with `SURE_STORE_UNKNOWN_BINDING` | runner and driver refuse |
| undeclared path or `{token}` | throw; never skip or emit literal text | resolver self-check passes |
| undeclared text-search config | refuse with `SURE_STORE_UNDECLARED_CONFIG` | `ftsConfig` refuses |
| missing `fts.defaultConfig` | refuse; never return an empty string | **defect** — returns `""` |
| missing `identifierQuote` | refuse; never default to `"` | **defect** — defaults to `"` |
| unmapped engine type | refuse with `SURE_STORE_UNMAPPED_TYPE` | `canonicalType` refuses |
| introspection not declared | refuse, do not infer from another engine | `renderIntrospection` refuses |
| unsupported placeholder style | refuse, never fall back to `?` | `renderPlaceholder` refuses `named` |
| absent driver or server | SKIP with a reason; CI `--require-all` turns it into a failure | runner does this |
| malformed fixture | fail the gate; never ignore the file | validator fails |
| unparseable contract | fail the gate; never continue with partial facts | loader throws |
| consumer schema requested here | refuse; it belongs to the consumer | stated rule, not machine-checked |

A **trap** is not a capability. Hazards (for example caller-issued transactions
on a pooled Postgres handle) are recorded beside the declared capability; they do
not make the capability unavailable, and they must not be used to justify a
silent refusal. Conversely, a missing capability must not be replaced by a
default dialect, an empty string or a guessed value. No fallback may violate an
invariant.

## 8. Security, privacy, data classes, licensing

**Data classes.** The repository holds public dialect metadata and synthetic or
illustrative fixture data. It holds no real mailbox contents, no personal data,
no secrets, no credentials and no telemetry. Component fixtures are explicitly
synthetic (`synthetic: true`, seeded, invented names, round amounts, future
dates). Storage fixtures use small illustrative table/column names; they are not
a consumer schema and must not become one (`OPEN-SURE-STORE-008`).

**Security gate.** `scripts/security-check.mjs` scans tracked content and commit
identities for keys, credentials, PII, private IP addresses, environment-specific
paths and unapproved email identities. The shared CI gate adds a private term
list supplied as a secret. `.positronic/` is ignored and never published. The
denylist itself must never be stored in this repository.

**Licensing.** Outbound is MIT for the repository, the npm package, the driver
package and `components/`. Inbound dependencies and contributions must be
MIT-compatible. A GPL/AGPL consumer may use this repository (MIT can be consumed
by copyleft), but code contributed back must be relicensed MIT by the
contributor; do not contribute code you cannot relicense. No consumer schema,
proprietary code or product data may enter. There is no automated inbound license
scan and no third-party notices file — recorded as `OPEN-SURE-STORE-009`. The
shared CI workflow's non-MIT SPDX header was corrected to MIT during hub review
(2026-11-30).

## 9. Compatibility and migration

- Consumers pin `specVersion` and the fixtures they implement. A consumer that
  cannot move to a new MAJOR may stay on the previous `specVersion` and its
  fixtures; the contract keeps both version identities explicit.
- Additive MINOR changes are safe for a v1 fixture runner only when the new field
  is optional and ignorable. Anything a v1 runner would misread is a
  `formatVersion` bump.
- Deprecation: mark a fact with `deprecated: { since, removeIn, replacement }`
  for at least one MINOR before removal. Removal is a MAJOR. The schema does not
  yet define this field (`OPEN-SURE-STORE-005`).
- Rollback: pin the previous `specVersion`, restore the matching fixtures and
  reinstall the package version that ships it. Do not mix a new contract with old
  fixtures; `validate-fixtures.mjs` refuses a `specVersion` mismatch.
- `engines.schema.json` currently allows additional properties on an engine and
  does not require every capability block (`tx`, `types`, `identifierQuote`,
  `serverInfo`, `indexKinds`). A partial engine entry can therefore validate.
  The schema's `conformance` enum also omits the `Declared` level described in
  `spec/README.md`. This is a fail-closed/versioning gap
  (`OPEN-SURE-STORE-013`), not a promise that partial entries are safe.

## 10. Test plan

| Layer | What it proves | Command / artifact | In CI |
|---|---|---|---|
| unit | scanners, fixture format, components, packaging, driver hook | `npm test` | yes |
| render | exact SQL/params, fail-closed, introspection, types | `npm run verify:render` | yes |
| behaviour | transactions and statement shape on real engines | `npm run verify:behaviour`; CI uses `--require-all` | yes |
| second language | the fixtures are implementable from their description | `npm run verify:python` | yes |
| resolver | unresolved paths/tokens throw; real paths resolve | `npm run verify:resolver` | yes |
| fixture format | envelope, case shape, every path resolves | `npm run check:fixtures` | yes |
| components | catalog replay, synthetic policy, golden drift | `npm run verify:components` | yes |
| coverage | matrix matches catalogs and evidence resolves | `npm run verify:coverage` | yes |
| security | content and history scan | `npm run security:check` | yes |
| package | compiled entry and shipped contract/fixtures | `npm run build` + `test/package.test.mjs` | package job |
| runtime drivers | uniform `StoreDriver`, exact BIGINT, single-connection pg transactions | `npm run build && npm run test:drivers` | driver job |
| browser | document-part structure, accessibility, demo | `npm run verify:browser` | not in default `ci` |
| live | measured facts against real engines | `npm run verify:live`; `verification/live/*` | behaviour job (two 0.6.0 probes) |
| adversarial | unknown engine, undeclared config, unresolved path, bad fixture, bad driver | negative fixtures/tests above | yes |

`hardened` requires a passing automated check that runs in CI, plus a negative
case where the claim is a refusal. A manual probe or a prose sentence is not
enough. This is why `SURE-STORE-001` and `SURE-STORE-012` are `specified` even
though the probes exist.

## 11. OPEN items

| ID | Question | Owner | Due |
|---|---|---|---|
| `OPEN-SURE-STORE-001` | Live probes are not in `npm run ci` (the dependency-free gate); the CI `behaviour` job runs `npm run verify:live`, but raw output is not stored and there is no machine mapping from every fact to a probe. Add a provenance gate or probe manifest. | sure-store | next contract release |
| `OPEN-SURE-STORE-002` | Turso introspection is deliberately undeclared and unmeasured. Record the refusal and the trigger that would add it; do not infer it from sqlite. | sure-store | before any consumer needs it |
| `OPEN-SURE-STORE-003` | `verification/live/postgres.sql` still shows `GENERATED ALWAYS AS IDENTITY` and `to_tsquery`, while the contract declares `BY DEFAULT` and `plainto_tsquery`. Replace or annotate the stale probe and record raw output. | sure-store | next contract release |
| `OPEN-SURE-STORE-004` | Fail-open defaults in the reference renderer: `ftsConfig` returns `""` without a default, `quoteIdent` defaults to `"`, and `getEngine` checks only presence. Add stable codes and negative tests. | sure-store | next minor |
| `OPEN-SURE-STORE-005` | Version identities diverge: package 0.6.0 ships spec 0.3.0, the drivers declare `^0.6.0` package version, and there is no deprecation field or breaking-change detector. Define the package-to-spec mapping and the deprecation schema. | sure-store | next release |
| `OPEN-SURE-STORE-006` | Injection boundary is not enforced for identifiers: `renderFtsDdl` and `renderSearch` concatenate caller-supplied names, `select` and `orderBy`; only introspection quotes. Define and test the trusted-identifier API, or add a quoting helper. | sure-store | before 1.0 |
| `OPEN-SURE-STORE-007` | Single-source gaps: `render.ts` hard-codes the `sync: "core"` SQL and the FTS `coalesce`/`||` expression; `spec/02` duplicates the contract matrix with no drift check. Move the facts or add a drift test. | sure-store | next minor |
| `OPEN-SURE-STORE-008` | No automated check that the repository holds no consumer schema; fixture inputs use message-shaped names and `components/coverage.json` names consumer catalog entries. Decide whether illustrative names are permitted and state the rule. | sure-store | before 1.0 |
| `OPEN-SURE-STORE-009` | Licensing: there is no inbound license scan and no third-party notices file. Add both. (The shared CI SPDX header was fixed to MIT during hub review.) | sure-store | before next publish |
| `OPEN-SURE-STORE-010` | Component catalog versions drift: `components/README.md` cites sure-factor 0.6.2 / sure-ui 0.3.7, while `verification/components/validate.mjs` transcribes 0.6.0 / 0.3.6. Pin one published pair and keep the transcription in step. | sure-store | next components release |
| `OPEN-SURE-STORE-011` | Consumer defaults are not in the contract: sure-mail treats an absent engine as sqlite; component consumers assume the sure-factor catalog and sure-ui block sets. Record them in consumer docs, not in the dialect tables. | consumers | per consumer |
| `OPEN-SURE-STORE-012` | Determinism is pinned by exact fixtures but not property-tested; `localeCompare` table sorting may vary by locale/ICU. Add a repeat/property test and a locale-independent sort. | sure-store | next minor |
| `OPEN-SURE-STORE-013` | `engines.schema.json` allows partial engine entries (`additionalProperties: true`, many optional blocks) and its `conformance` enum omits the `Declared` level. Tighten or document the optional semantics. | sure-store | next contract minor |
| `OPEN-SURE-STORE-014` | Refusals have stable prose but no machine-readable codes. Add the `SURE_STORE_*` taxonomy and update negative tests to assert codes, not message substrings. | sure-store | next minor |

## 12. Change log

| Date | Change | Version |
|---|---|---|
| 2026-11-30 | Initial invariant spec: 18 invariants, 15 OPEN items, evidence map and versioning rules. | 0.1.0 |
| 2026-12-15 | 0.6.0 runtime drivers (`drivers/turso`, `drivers/pg`, `StoreDriver` in node-sqlite), `SURE-STORE-019`, live BIGINT/lease-lock probes; closed `OPEN-SURE-STORE-015` after running live probes on SQLite 3.54.1, Turso 3.50.4 and PostgreSQL 16.16. | 0.2.0 |

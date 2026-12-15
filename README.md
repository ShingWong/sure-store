# sure-store

**An engine-agnostic storage contract.** Not a library you call — a *spec*, a set
of machine-readable dialect tables, and a verification suite shared by five
projects that each own their own schema.

| consumer | language | the schema it owns |
|---|---|---|
| [sure-mail](https://github.com/ShingWong/sure-mail) | AssemblyScript (WASM core) + hosts | mailbox data — its tables stay in the `sure-mail` repository |
| [sure-factor](https://github.com/ShingWong/sure-factor) | TypeScript | introspects an app schema → UI |
| memeng (`positronic-engram`) | Python | brain: `episode`, `object`, `stream` |
| pai-core (`positronic-agent-interface`) | TypeScript | brain store (`BrainDb`) |
| [sun-portal](https://github.com/ShingWong/sun-portal) | TypeScript | premium-finance portal (`loanapps`, `agents`, …); also the instigator of `components/` |

**What is shared is not the schema.** Each project keeps its own. What is shared
is the expensive part: *what it costs to run any schema on different engines.*
…And now also the reusable UI controls (`components/`) — the same logic in the
UI dimension: generic controls belong to the stack, product domains stay home.

## `components/` — the reusable UI component store

From 2026-10-23, this repo also hosts the shared **UI component catalog**:
generic, reusable component definitions (sure-factor catalog YAML form,
see [`components/README.md`](components/README.md)) contributed by consuming
products, seeded by `sun-portal`'s rule: *"check the built-in catalog, then
extend, then contribute — never hand-roll a private copy."*

License for these components is **MIT** (inherited). They are generic —
field-agnostic forms, tables, menus, headers — and carry nothing proprietary;
each product's domain logic (rates engines, pricing flows, business wording)
stays in the product repo under its own license. This is the same
"generic parts are open" line the storage contract already draws.

## Why this exists

Three engines are in play and they are **not** interchangeable:

| dimension | sqlite | turso | postgres |
|---|---|---|---|
| FTS storage | `fts5` virtual table | `CREATE INDEX … USING fts` | generated `tsvector` + GIN |
| FTS index upkeep | the **core** emits 2 sync statements | the **engine** maintains it | the **engine** (generated column) |
| match expression | `"a" "b"` | `"a" "b"` (same) | `a & b` |
| schema version | `PRAGMA user_version` | same | a version table |
| column probe | `pragma_table_info` | same | `information_schema.columns` |
| primary-key identity | rowid alias | same | `GENERATED … AS IDENTITY` |

Every row of that table was **measured against a live engine**, not read from
documentation. Two of them are traps that cost real debugging time:

- **Turso's `fts_match` takes the columns, not the index name.** Passing the
  index name parses and returns *silently empty*.
- **Postgres parses `id INTEGER PRIMARY KEY` and does not auto-assign it.** A
  portability check that stops at "did the DDL apply?" reports success and is
  wrong — the failure only appears when an insert omits `id`.

That is the point of this repo: the measurements are the asset.

## Lineage — this is the ODBC model, not ODBC

ODBC works because it standardises the **API and the metadata** (drivers, a
driver manager, `SQLGetInfo` capability queries, `SQLGetDiagRec` diagnostics)
and leaves the SQL dialect to the application, with a small **escape vocabulary**
(`{fn …}`, `{oj …}`, `{d …}`) that the driver expands.

It has never delivered dialect portability — that is the oldest complaint about
it — and we should not expect to either. What we can do is copy the good part:

- a stable call surface (in sure-mail that already exists: the `store.*` port),
- a **declaration** of what the driver can do (this repo's contracts),
- and **fail closed** when a driver has not declared something the core needs —
  never guess a dialect.

ODBC itself is unusable here (a C API, a driver manager, no browser/WASM story).
The *model* is free.

### The limit worth stating plainly

**You can abstract syntax. You cannot abstract semantics.**

`to_tsvector('english', …)` stems and drops stop-words; FTS5's `unicode61` does
neither. Same corpus, different matches. Measured:

```
to_tsvector('simple','renews') @@ to_tsquery('simple','renewal')  -> f
to_tsvector('english','renews') @@ to_tsquery('english','renewal') -> t
```

So the default text-search config for Postgres is **`simple`**, which is the
closest parity with `unicode61`; `english` is an opt-in that *declares* the
divergence rather than hiding it. See `spec/03-fts-semantics.md`.

## Shape

```
spec/          normative documents (the model, the measured matrix, semantics)
contracts/     machine-readable dialect tables + JSON Schema  ← the shared asset
impl/          reference renderers, one per language
verification/  language-neutral fixtures, per-language runners, live probes
docs/          the programmer's guide
```

**`contracts/engines.json` is the deliverable.** Any language can consume it —
AssemblyScript and Python cannot import an npm package, so the tables are JSON
and each project writes a thin renderer against them.

## Consuming it

**TypeScript** (sure-factor, pai-core):

```ts
import { engines, renderFtsDdl, renderSearch } from "@shing.wong/sure-store";
```

**Anything else** (AssemblyScript, Python): read `contracts/engines.json`
directly and implement the renderer against the fixtures in
`verification/fixtures/`. The fixtures are the contract — if your renderer
satisfies them, it agrees with every other implementation.

## Runtime drivers (`drivers/`)

Three optional sibling packages expose the uniform runtime `StoreDriver`
interface (`query`, `execute`, `withTransaction`, `schemaVersion`, `close`,
`engineName`, `bindingName`), each implementing one declared binding:

| package | binding | binding library |
|---|---|---|
| `@shing.wong/sure-store-driver-node-sqlite` | `node:sqlite` | built-in `node:sqlite` |
| `@shing.wong/sure-store-driver-turso` | `@tursodatabase/database/compat` | `@tursodatabase/database` |
| `@shing.wong/sure-store-driver-pg` | `pg` | `pg` |

```js
import { openDriver } from "@shing.wong/sure-store-driver-node-sqlite";

const db = await openDriver();                 // in-memory; pass { path } for a file
await db.execute("CREATE TABLE t (id BIGINT PRIMARY KEY, amount BIGINT)");
await db.execute("INSERT INTO t (id, amount) VALUES (?, ?)", [1, 9223372036854775807n]);
console.log(await db.query("SELECT id, amount FROM t")); // amount is exact bigint
await db.withTransaction(async (tx) => {
  await tx.execute("UPDATE t SET amount = ? WHERE id = ?", [2n, 1]);
});
await db.close();
```

Every driver reads its binding facts, result envelope, schema-version SQL and
transaction statements from `contracts/engines.json` and refuses to open when
the contract stops describing it. The core package never imports a driver or its
binding library; install only the driver package you need.

Two measured boundaries are explicit:

- **PostgreSQL transactions are connection-bound.** `withTransaction(fn)` checks
  out one client, runs `BEGIN`/`COMMIT`/`ROLLBACK` on it, and passes `fn` a
  transaction handle bound to that client. Using a pool handle inside the
  transaction would run autocommit on another connection — the measured trap in
  `engines.json`.
- **64-bit integers are exact.** `StoreDriver` reads exact integers as `bigint`
  (SQLite family: `safeIntegers`/`setReadBigInts`; pg: int8 text converted to
  `bigint`). Bind `bigint` or decimal strings beyond `Number.MAX_SAFE_INTEGER`;
  see `verification/live/bigint-roundtrip.mjs` for the raw binding boundary.

## Verification

```bash
npm run ci        # the whole gate: security + tests + JSON + verification
```

or individually:

```bash
npm run security:check   # no keys, credentials, PII, private IPs, env paths
npm test                 # proves the scanner fires and allows look-alikes
npm run verify           # shared fixtures against the TS reference impl
npm run check:contracts  # the tables and fixtures are valid JSON
```

CI runs exactly this set (`.github/workflows/ci.yml`), with a **full-history
checkout** — the local scanner inspects commit author and committer identities,
and a shallow clone would silently skip them, which is precisely how a personal
address reaches a public repo. In addition, `.github/workflows/ci-gate.yml`
calls the shared [`sure-ci-gate`](https://github.com/ShingWong/sure-ci-gate)
with the private sure-stack denylist supplied at CI time.

The live probes under `verification/live/` re-run the measurements above against
real engines (sqlite, Turso, Postgres) so the tables cannot drift from reality.
`npm run verify:live` runs the exact `BIGINT` round-trip boundary probe and the
portable atomic lease-lock upsert probe across all three engines (skipping an
engine honestly when its driver or server is unavailable; `--require-all` turns
a skip into a failure). Driver packages also have their own conformance and
runtime tests: `npm run build && npm run test:drivers`.

## Status

**0.6.0 — uniform runtime `StoreDriver` drivers, BIGINT and lease-lock probes.**
The repository is **public** (`ShingWong/sure-store`). `0.5.0` added
`joins`/`filters` to the reference renderer; `0.6.0` adds the runtime
`StoreDriver` surface across `drivers/node-sqlite` (0.2.0), `drivers/turso`
(0.1.0) and `drivers/pg` (0.1.0), with measured exact-64-bit-integer and atomic
upsert lease-lock probes. No contract fact changed, so `specVersion` stays
0.3.0; npm's `latest` tag moves when the staged package is approved.

The tables were kept private while they were still moving: a public contract
that changes weekly teaches consumers to pin a snapshot and stop reading it.
The security gate ran from the first commit, because history is permanent and
cannot be retroactively cleaned. The stability bar below records when that bar
was met.

**Stability bar** (proposed; the last item is the one that actually protects
consumers):

- [x] the open questions in `spec/04` are resolved or deferred with a stated reason
      (Q1 capability-driven, Q2 declared stemming, Q4 no schema DSL, Q5 `kind` not
      `remote`; Q3 and Q6 deferred/non-priority with reasons)
- [x] the behavioural suites run green against **all three** engines — no engine
      permanently skipped for want of a driver or a server in CI (the `behaviour`
      job in CI: sqlite, Turso and a Postgres service, with `--require-all`)
- [x] the fixture format is final — frozen at `formatVersion: 1`, with the
      extension rule written down and enforced (`verification/validate-fixtures.mjs`):
      additive within 1, a version bump for anything a v1 runner would misread
- [x] at least one consumer depends on the published package and its own gates
      pass against it — sure-document declares `^0.4.1` and verifies against it

- ✅ the capability model and the measured engine matrix (`spec/`)
- ✅ `contracts/engines.json` + JSON Schema
- ✅ a TypeScript reference renderer + fixtures that pin it
- ✅ the live probes that produced the measurements
- ✅ a compiled package entry (`dist/`, plain-node consumable)
- ✅ parameter-style rendering driven by `bindings.<b>.params` (compose-time, not
  a textual rewrite — `?` is also the jsonb existence operator)
- ⬜ full introspection (tables / columns / PK / FK) and a canonical type axis
- ⬜ the Python and AssemblyScript renderers (the fixtures define their job)
- ⬜ the shared schema DSL (sure-factor's `SchemaInfo` is the candidate) — see
  `spec/04-open-questions.md`

## License

MIT. Deliberately: the AGPL-or-commercial projects (memeng, pai-core) can consume
MIT, and the reverse is not true — so MIT is the only license that serves all
five consumers.

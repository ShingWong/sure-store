# Live probes

These are the probes that produced every value in `contracts/engines.json`.
They exist so a claim can be **re-run**, not trusted — see AGENTS.md.

| probe | engine | run it |
|---|---|---|
| `sqlite.mjs` | sqlite (node:sqlite, built in) | `node --experimental-strip-types verification/live/sqlite.mjs` |
| `turso.mjs` | turso | `npm i -D @tursodatabase/database` then `node --experimental-strip-types verification/live/turso.mjs` |
| `postgres.sql` | postgres | `psql -v ON_ERROR_STOP=0 -f verification/live/postgres.sql` against a throwaway database |
| `tx-matrix.cjs` | sqlite + turso | `node verification/live/tx-matrix.cjs` |
| `tx-matrix-pg.sh` | postgres | `sudo bash verification/live/tx-matrix-pg.sh` (needs a local server) |
| `sqlite-fts5-sync.cjs` | sqlite | `node verification/live/sqlite-fts5-sync.cjs` — the external-content sync forms |
| `stmt-shape.cjs` | sqlite + turso | `node verification/live/stmt-shape.cjs` — FR-2's six axes |
| `stmt-shape-pg.sh` | postgres | `sudo bash verification/live/stmt-shape-pg.sh` |
| `stmt-shape-pg-driver.cjs` | postgres (driver) | needs `pg`; run as the `postgres` OS user so peer auth works — it measures the *result envelope*, which is a binding fact |
| `bigint-roundtrip.mjs` | sqlite + turso + postgres | `node --experimental-strip-types verification/live/bigint-roundtrip.mjs` — exact 64-bit integers and the BigInt/string boundary |
| `lease-lock-upsert.mjs` | sqlite + turso + postgres | `node --experimental-strip-types verification/live/lease-lock-upsert.mjs` — portable atomic `ON CONFLICT ... DO UPDATE WHERE expires_at <= ?` |

`sqlite.mjs` and `turso.mjs` are **contract-driven**: they render the SQL from
`contracts/engines.json`, so they prove the table *and* the reference renderer
against a real engine at once. If the table drifts from reality, they fail.

The other probes are deliberately plain — they report a capability matrix rather
than asserting, because their job is to *produce* a measurement a human then
writes into the table. The two 0.6.0 probes (`bigint-roundtrip.mjs` and
`lease-lock-upsert.mjs`) are assertions: they run against all three engines and
fail when a measured behaviour changes.

`npm run verify:live` runs the two 0.6.0 probes together. Each probe prints
`OK` / `SKIP` / `FAIL` per engine with the engine version; a missing driver or
unreachable server is a SKIP with a reason, and `--require-all` turns any skip
into a non-zero exit. PostgreSQL connection settings come from `PGURL` /
`DATABASE_URL` or the standard `PG*` environment variables.

## Measured 2026-12-15 — BIGINT / string boundary

| binding | raw default read | exact mode | bind BigInt / decimal string |
|---|---|---|---|
| `node:sqlite` | throws `ERR_OUT_OF_RANGE` for positive int64 above `Number.MAX_SAFE_INTEGER`; the negative boundary silently rounds through `Number` | `StatementSync.setReadBigInts(true)` → `bigint` | both exact |
| `@tursodatabase/database/compat` | silently rounds through JS `Number` | `StatementSync.safeIntegers(true)` / `defaultSafeIntegers(true)` → `bigint` | both exact (an unsafe JS number is already rounded before bind) |
| `pg` | int8 arrives as exact text `string` | driver converts int8 OID 20 to `bigint` | both exact; out-of-range JS number is rejected by Postgres |

Probe run on 2026-12-15:

```
bigint-roundtrip [sqlite]: OK — node:sqlite / SQLite 3.54.1
bigint-roundtrip [turso]: OK — @tursodatabase/database/compat / Turso SQLite 3.50.4
bigint-roundtrip [postgres]: OK — pg / PostgreSQL 16.16
bigint-roundtrip: 3 passed, 0 skipped, 0 failed
```

## Measured 2026-12-15 — atomic upsert lease lock

The portable statement

```sql
INSERT INTO <table> (resource_key, owner, fence_token, acquired_at, expires_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT (resource_key) DO UPDATE SET
  owner = EXCLUDED.owner,
  fence_token = EXCLUDED.fence_token,
  acquired_at = EXCLUDED.acquired_at,
  expires_at = EXCLUDED.expires_at
WHERE <table>.expires_at <= ?
RETURNING resource_key, owner, fence_token, expires_at
```

was measured on all three engines (with `$1..$6` composed for `pg`): absent row
inserts, a live lease returns zero rows without overwriting, `expires_at = now`
is inclusive and bumps `fence_token`, and independent keys do not interfere.

```
lease-lock-upsert [sqlite]: OK — node:sqlite / SQLite 3.54.1
lease-lock-upsert [turso]: OK — @tursodatabase/database/compat / Turso SQLite 3.50.4
lease-lock-upsert [postgres]: OK — pg / PostgreSQL 16.16
lease-lock-upsert: 3 passed, 0 skipped, 0 failed
```

## What the probes already caught

- **`sqlite-fts5-sync.cjs`**: `DELETE FROM <fts5 external-content table>` is
  **not valid** — it raises `database disk image is malformed` for a rowid not in
  the index. It happens to work when the row *is* indexed, which is why it looks
  fine in a re-store and fails on a first store. Confirmed on SQLite 3.45.1 and
  3.51.3, so this is behaviour, not version drift. The correct pattern is the
  standard trigger pair.
- **`tx-matrix.cjs`**: three claims that had been *asserted* by FR-1 turned out
  otherwise — `RETURNING` works on modern SQLite, a partial unique index **is**
  expressible on Turso, and `BEGIN IMMEDIATE` is the SQLite/Turso construct that
  Postgres rejects (not the other way round).
- **`stmt-shape.cjs`**: two of FR-2's asks turned out to be **binding** facts, not
  engine facts. SQLite's engine accepts `$1` and `:name`, but `node:sqlite` binds
  positionally so both fail through it (*column index out of range*); and the
  affected-row count is `changes` on both SQLite-family bindings against
  `rowCount` on `pg`. They now live under `bindings`, not `engines`. Also
  measured: `CURRENT_TIMESTAMP` returns **TEXT, no subsecond, no timezone** on the
  embedded engines where Postgres `now()` returns a native `timestamptz` — so the
  clock axis is a *value* difference, not a name difference.
- **`bigint-roundtrip.mjs`**: the SQLite-family raw bindings silently corrupt
  64-bit integers by default (and node:sqlite throws only on the positive side);
  `StoreDriver` therefore turns safe-integer reading on and `pg`'s int8 text is
  converted to `bigint` at the driver boundary.

## Not runnable here

`tx-matrix-pg.sh` needs a local Postgres and root to reach the `postgres` role.
`turso.mjs`, `tx-matrix.cjs`'s Turso half and the 0.6.0 probes need the installed
runtime dependencies (`@tursodatabase/database`, `pg`); the PostgreSQL probes
need a reachable server. All skip or report rather than fail when a prerequisite
is absent, so the suite stays runnable anywhere.

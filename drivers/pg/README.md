<!-- SPDX-License-Identifier: MIT -->
# @shing.wong/sure-store-driver-pg

The `pg` binding, as a driver for [`@shing.wong/sure-store`](../..).

MIT. The optional runtime dependency is `pg`; it is imported only by this driver
package, never by the core contract package.

```js
import { openDriver } from "@shing.wong/sure-store-driver-pg";

const db = await openDriver({ connectionString: process.env.PGURL });
await db.execute("CREATE TABLE t (id BIGINT, amount BIGINT)");
await db.execute("INSERT INTO t (id, amount) VALUES ($1, $2)", [1, 9223372036854775807n]);
const rows = await db.query("SELECT id, amount FROM t");
// rows[0].amount === 9223372036854775807n
await db.close();
```

No database name, user or other consumer default is baked in: explicit options
win, then `PGURL` / `DATABASE_URL` if set, otherwise pg's own standard `PG*`
environment handling.

## Single-connection transaction binding

A PostgreSQL transaction belongs to a **connection**, not to a pool. A query
issued through the pool during a transaction runs autocommit on another
connection — measured as a missing lock, not as an error.

`withTransaction(fn)` therefore checks out **one** client, begins/commits/rolls
back on that client using the contract's declared `tx` statements, and passes
`fn` a transaction handle bound to that client:

```js
await db.withTransaction(async (tx) => {
  await tx.execute("INSERT INTO audit (item_id, note) VALUES ($1, $2)", [1, "created"]);
  await tx.execute("UPDATE item SET locked = TRUE WHERE id = $1", [1]);
});
```

Use the supplied `tx` handle for every statement inside the callback; never the
outer driver, which uses the pool.

## Raw conformance surface

`open(options?)` is the low-level asynchronous binding surface (`all`/`run`/
`exec`/`close`) used by the shared fixture runner. It returns pg's own result
fields (`rowCount`, `command`, `rows`):

```bash
npm run build -w @shing.wong/sure-store-driver-pg
PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=postgres PGDATABASE=sure_store \
  node verification/run-behaviour.mjs --driver pg=drivers/pg/dist/index.js
```

## Uniform runtime `StoreDriver`

`openDriver(options?)` returns the shared `StoreDriver` interface: `query`,
`execute`, `withTransaction`, `schemaVersion`, `close`, and
`engineName`/`bindingName` read from `bindings.pg`.

- Parameters are composed for the declared `positional-dollar` style (`$n`).
- `execute` returns `{ affectedRows, insertId }`; pg reports `rowCount` and has
  no insert-id envelope field, so `insertId` is `null` (use `RETURNING` through
  `query` when an id is needed).
- The pg binding returns int8 as text by default; this driver converts int8
  result columns (`dataTypeID` 20) to exact JavaScript `bigint`. Bind `bigint` or
  a decimal string for values beyond `Number.MAX_SAFE_INTEGER`; an unsafe JS
  number is already rounded before it reaches the driver.
- `schemaVersion()` reads/writes `_sure_store_meta` per the contract's declared
  SQL; the consumer owns creating that table.

The driver refuses to open when the contract no longer describes the binding
(`assertBindingSupported`).

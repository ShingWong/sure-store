<!-- SPDX-License-Identifier: MIT -->
# @shing.wong/sure-store-driver-turso

The `@tursodatabase/database/compat` binding, as a driver for
[`@shing.wong/sure-store`](../..).

MIT. The optional runtime dependency is `@tursodatabase/database`; it is
imported only by this driver package, never by the core contract package.

```js
import { openDriver } from "@shing.wong/sure-store-driver-turso";

const db = await openDriver({ path: ":memory:" });
await db.execute("CREATE TABLE t (id INTEGER PRIMARY KEY, amount BIGINT)");
await db.execute("INSERT INTO t (id, amount) VALUES (?, ?)", [1, 9223372036854775807n]);
const rows = await db.query("SELECT id, amount FROM t");
// rows[0].amount === 9223372036854775807n
await db.close();
```

## Raw conformance surface

`open(path?, options?)` is the low-level binding surface (`all`/`run`/`exec`/
`close`) used to run the language-neutral fixtures through the shared runner.
It deliberately preserves the binding's own result envelope and default numeric
coercion so fixtures assert what the binding actually does:

```bash
npm run build -w @shing.wong/sure-store-driver-turso
node verification/run-behaviour.mjs \
  --driver '@tursodatabase/database/compat=drivers/turso/dist/index.js'
```

## Uniform runtime `StoreDriver`

`openDriver({ path?, experimental? })` returns the shared `StoreDriver`
interface: `query`, `execute`, `withTransaction`, `schemaVersion`, `close`, and
`engineName`/`bindingName` read from `bindings["@tursodatabase/database/compat"]`.

- Parameters are composed for the declared `mixed` style (`?`).
- `execute` returns `{ affectedRows, insertId }`, normalised from the contract's
  `result` fields (`changes`, `lastInsertRowid`).
- INTEGER values are read with `defaultSafeIntegers(true)` and returned as exact
  JavaScript `bigint`; the binding's default would silently round values beyond
  `Number.MAX_SAFE_INTEGER`. Convert at the presentation edge.
- `withTransaction(fn)` runs the callback on this connection with the declared
  `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` statements.
- `schemaVersion()` reads `PRAGMA user_version`; `schemaVersion(n)` writes it.

The driver refuses to open when the contract no longer describes the binding
(`assertBindingSupported`).

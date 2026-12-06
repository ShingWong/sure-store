// Is `DELETE FROM <fts>` valid on an fts5 EXTERNAL-CONTENT table? That is what
// sure-mail's core emits in emitFtsSync (imap/handlers.ts). Measure it.
const { DatabaseSync } = require("node:sqlite");

function fresh() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE documents (
    tenant INTEGER NOT NULL, category TEXT NOT NULL, seq INTEGER NOT NULL,
    title TEXT, author TEXT, body TEXT, published_at INTEGER,
    PRIMARY KEY (tenant, category, seq))`);
  db.exec(`CREATE VIRTUAL TABLE documents_fts USING fts5(
    title, author, body, content='documents', content_rowid='rowid',
    tokenize='unicode61')`);
  db.exec(`INSERT INTO documents VALUES
    (1,'general',7,'Quarterly invoice','billing@example.com','Please find the invoice attached',1700000000)`);
  return db;
}

const t = (label, fn) => {
  try {
    const r = fn();
    console.log(`  OK   ${label}${r !== undefined ? "  -> " + JSON.stringify(r) : ""}`);
  } catch (e) {
    console.log(`  FAIL ${label}  :: ${String(e.message).split("\n")[0].slice(0, 90)}`);
  }
};

console.log("=== A. what the core emits today");
{
  const db = fresh();
  t("DELETE FROM documents_fts WHERE rowid IN (...)", () =>
    db.prepare("DELETE FROM documents_fts WHERE rowid IN (SELECT rowid FROM documents WHERE tenant=? AND category=? AND seq=?)").run(1, "general", 7));
  t("INSERT INTO documents_fts(rowid, ...) SELECT ...", () =>
    db.prepare("INSERT INTO documents_fts(rowid, title, author, body) SELECT rowid, title, author, body FROM documents WHERE tenant=? AND category=? AND seq=?").run(1, "general", 7));
  t("search after that", () =>
    db.prepare("SELECT m.seq FROM documents_fts f JOIN documents m ON m.rowid=f.rowid WHERE documents_fts MATCH ?").all('"invoice"'));
}

console.log("=== B. the documented external-content sync ('delete' command)");
{
  const db = fresh();
  t("INSERT INTO documents_fts(documents_fts,rowid,...) VALUES('delete',...)", () =>
    db.prepare("INSERT INTO documents_fts(documents_fts, rowid, title, author, body) VALUES('delete', (SELECT rowid FROM documents WHERE tenant=? AND category=? AND seq=?), '', '', '')").run(1, "general", 7));
  t("INSERT INTO documents_fts(rowid, ...) SELECT ...", () =>
    db.prepare("INSERT INTO documents_fts(rowid, title, author, body) SELECT rowid, title, author, body FROM documents WHERE tenant=? AND category=? AND seq=?").run(1, "general", 7));
  t("search after that", () =>
    db.prepare("SELECT m.seq FROM documents_fts f JOIN documents m ON m.rowid=f.rowid WHERE documents_fts MATCH ?").all('"invoice"'));
}

console.log("=== C. plain insert only (no delete), then re-insert the same row");
{
  const db = fresh();
  t("INSERT ... SELECT (first)", () =>
    db.prepare("INSERT INTO documents_fts(rowid, title, author, body) SELECT rowid, title, author, body FROM documents WHERE tenant=? AND category=? AND seq=?").run(1, "general", 7));
  t("search", () =>
    db.prepare("SELECT m.seq FROM documents_fts f JOIN documents m ON m.rowid=f.rowid WHERE documents_fts MATCH ?").all('"invoice"'));
  t("INSERT ... SELECT again (duplicate)", () =>
    db.prepare("INSERT INTO documents_fts(rowid, title, author, body) SELECT rowid, title, author, body FROM documents WHERE tenant=? AND category=? AND seq=?").run(1, "general", 7));
  t("search after duplicate", () =>
    db.prepare("SELECT m.seq FROM documents_fts f JOIN documents m ON m.rowid=f.rowid WHERE documents_fts MATCH ?").all('"invoice"'));
}

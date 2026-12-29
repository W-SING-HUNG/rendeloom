import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../server/database.mjs";
import { personalCalendar } from "../src/personal-calendar.mjs";

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "rendeloom-wal-"));
  const file = join(directory, "calendar.sqlite");
  const db = openDatabase(file);
  const peer = new DatabaseSync(file);
  t.after(() => { peer.close(); db.close(); rmSync(directory, { recursive: true, force: true }); });
  return { db, peer };
}

test("a calendar read sees its committed WAL snapshot while another connection is writing", async t => {
  const { db, peer } = fixture(t);
  await db.prepare("CREATE TABLE sample (v INTEGER NOT NULL)").run();
  await db.prepare("INSERT INTO sample VALUES(1)").run();
  peer.exec("BEGIN IMMEDIATE; UPDATE sample SET v=2");
  const reads = () => db.batch([
    db.prepare(" SELECT v FROM sample"),
    db.prepare("SELECT SUM(v) AS sum FROM sample"),
  ]);
  const old = await reads();
  assert.equal(old[0].results[0].v, 1);
  assert.equal(old[1].results[0].sum, 1);
  const response = await personalCalendar(new Request(
    "https://example.invalid/api/calendar?from=2028-01-01&to=2028-01-02&timezone=UTC"
  ), { DB: db }, { user: { id: "synthetic-unbooked-owner" } });
  assert.deepEqual((await response.json()).events, []);
  peer.exec("COMMIT");
  const current = await reads();
  assert.equal(current[0].results[0].v, 2);
  assert.equal(current[1].results[0].sum, 2);
});

test("a mixed read/write batch rolls back all writes when a later statement fails", async t => {
  const { db } = fixture(t);
  await db.prepare("CREATE TABLE sample (v INTEGER PRIMARY KEY)").run();
  await assert.rejects(db.batch([
    db.prepare("SELECT v FROM sample"),
    db.prepare("INSERT INTO sample VALUES(1) RETURNING v"),
    db.prepare("INSERT INTO sample VALUES(1)"),
  ]), /UNIQUE constraint failed/);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM sample").first("n"), 0);
  const added = await db.batch([db.prepare("INSERT INTO sample VALUES(2) RETURNING v")]);
  assert.equal(added[0].results[0].v, 2);
});

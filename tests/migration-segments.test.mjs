import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

test("hosting migration segments apply in order and preserve existing rows and foreign keys", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    const dir = new URL("../drizzle/", import.meta.url),
      files = readdirSync(dir).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
    const apply = f => {
      const units = readFileSync(new URL(f, dir), "utf8")
        .split("--> statement-breakpoint")
        .map(s=>s.trim()).filter(Boolean);
      for (const sql of units) {
        // Each segment must be exactly one executable prepared SQL statement,
        // allowing compound trigger bodies, not an arbitrary concatenated script.
        db.prepare(sql).run();
      }
    };
    files.slice(0,2).forEach(apply);
    db.prepare("INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES (?,?,?,?,?,?,?,?)").run("old","old@example.test","Existing","salt","hash",100000,"recovery",1234);
    db.prepare("INSERT INTO auth_sessions(token_hash,user_id,version,expires_at) VALUES (?,?,?,?)").run("old-session","old",1,2000000000);
    db.prepare("INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at) VALUES (?,?,?,?,?,?,?)").run("old-poll","old","Existing event","UTC",30,JSON.stringify([{id:"a",start:"2028-12-26T09:00:00Z"},{id:"b",start:"2028-12-26T10:00:00Z"}]),"2026-01-01T00:00:00Z");
    db.prepare("INSERT INTO ballots(id,poll_id,editor_key,name,choices) VALUES (?,?,?,?,?)").run("old-ballot","old-poll","key","Existing voter",'{"a":"yes","b":"no"}');
    files.slice(2).forEach(apply);
    const previous=db.prepare("SELECT candidate_revision,withdrawn_slots,workspace_id,slots FROM polls WHERE id='old-poll'").get();
    assert.equal(previous.workspace_id,null);
    assert.equal(previous.candidate_revision,1);
    assert.deepEqual(JSON.parse(previous.withdrawn_slots),[]);
    assert.deepEqual(JSON.parse(previous.slots).map(x=>x.id),["a","b"]);
    assert.equal(db.prepare("SELECT choices FROM ballots WHERE id='old-ballot'").get().choices,'{"a":"yes","b":"no"}');
    assert.throws(()=>db.exec("UPDATE polls SET candidate_revision=0 WHERE id='old-poll'"),/CHECK constraint/);
    assert.throws(()=>db.exec("UPDATE polls SET withdrawn_slots='{}' WHERE id='old-poll'"),/CHECK constraint/);
    assert.equal(db.prepare("SELECT name FROM ballots WHERE id='old-ballot'").get().name,"Existing voter");
    assert.match(db.prepare("SELECT session_id FROM auth_sessions WHERE token_hash='old-session'").get().session_id,/^[a-f0-9]{32}$/);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'series_ballot_%'").get().n,3);
  } finally { db.close(); }
});

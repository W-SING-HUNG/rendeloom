import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync, backup } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { openDatabase } from "../server/database.mjs";
import { migrationFiles, migrationSource, recordedMigrations, verifyDatabaseSchema } from "../server/schema.mjs";
import { createWorker } from "../src/worker.mjs";

test("candidate revision upgrade retains stored event IDs, ballots, calendar and sessions; previous snapshot stays usable",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"rl-candidate-upgrade-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,"old.sqlite"),snapshot=join(dir,"snapshot.sqlite"),old=new DatabaseSync(path);
  old.exec("PRAGMA foreign_keys=ON;CREATE TABLE rl_migrations(name TEXT PRIMARY KEY,applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  const prior=migrationFiles().filter(f=>f<"0011_candidate_revisions.sql");
  assert.equal(prior.at(-1),"0010_calendar_subscription.sql");
  for(const file of prior){
    old.exec(migrationSource(file));
    old.prepare("INSERT INTO rl_migrations(name) VALUES (?)").run(file);
  }
  const owner="0".repeat(32),token="a".repeat(64),tokenHash=createHash("sha256").update(token).digest("hex"),
    unix=Math.floor(Date.now()/1000),now=new Date().toISOString(),poll="1".repeat(32),series="2".repeat(32);
  old.prepare("INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(owner,"upgrade@example.test","Upgrade fixture","b".repeat(32),"c".repeat(64),100000,"d".repeat(64),unix-100);
  old.prepare("INSERT INTO auth_sessions(token_hash,user_id,version,expires_at,session_id,created_at,last_seen_at) VALUES (?,?,1,?,?,?,?)")
    .run(tokenHash,owner,unix+86400,"e".repeat(32),unix-100,unix);
  const slots=Array.from({length:3},(_,i)=>({id:String(i+3).repeat(16),start:new Date(Date.now()+(i+5)*86400_000).toISOString()}));
  old.prepare("INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at,status,final_slot_id,sequence,finalized_at) VALUES (?,?,?,?,?,?,?,'final',?,2,?)")
    .run(poll,owner,"Existing poll","UTC",60,JSON.stringify(slots),now,slots[0].id,now);
  old.prepare("INSERT INTO series(id,owner_id,title,timezone,duration,session_count,slots,created_at) VALUES (?,?,?,?,?,2,?,?)")
    .run(series,owner,"Existing series","UTC",60,JSON.stringify(slots),now);
  const choices=JSON.stringify(Object.fromEntries(slots.map((s,i)=>[s.id,["yes","no","maybe"][i]])));
  old.prepare("INSERT INTO ballots(id,poll_id,editor_key,name,choices,required) VALUES (?,?,?,?,?,1)").run("poll-guest",poll,"p-key","Guest",choices);
  old.prepare("INSERT INTO series_ballots(id,series_id,editor_key,name,choices,required) VALUES (?,?,?,?,?,1)").run("series-guest",series,"s-key","Guest",choices);
  const tables=["polls","series","ballots","series_ballots","auth_sessions"];
  const shapes=Object.fromEntries(tables.map(table=>[table,old.prepare("PRAGMA table_info("+table+")").all().map(c=>c.name)]));
  const read=(db,table)=>db.prepare("SELECT "+shapes[table].join(",")+" FROM "+table).all();
  const before=Object.fromEntries(tables.map(table=>[table,read(old,table)]));
  const validated=verifyDatabaseSchema(old);
  assert.equal(validated.latest,prior.at(-1));
  await backup(old,snapshot);old.close();
  const db=openDatabase(path);
  const worker=createWorker(async()=>null);
  const get=async p=>{
    const res=await worker.fetch(new Request("https://upgrade.example"+p,{headers:{cookie:"__Host-rl_session="+token}}),{DB:db});
    assert.equal(res.status,200,p);
    return /\.ics$/.test(p)?res.text():res.json();
  };
  assert.equal((await get("/api/me")).user.id,owner);
  assert.equal((await get("/api/polls/"+poll)).poll.responseCount,1);
  const current=(await get("/api/series/"+series)).series;
  assert.equal(current.id,series);
  assert.equal(current.candidateRevision,1);
  assert.equal(current.completeResponseCount,1);
  assert.deepEqual(current.withdrawnSlots,[]);
  const ics=await get("/api/polls/"+poll+"/calendar.ics");
  assert.match(ics,/SEQUENCE:2/);
  db.close();
  const migrated=new DatabaseSync(path),saved=new DatabaseSync(snapshot,{readOnly:true});
  try{
    for(const table of tables){
      if(table==="auth_sessions"){
        // Authenticated read can refresh last_seen_at; the credentials and
        // identity remain the same, without comparing that activity update.
        const omit=rows=>rows.map(({last_seen_at,...session})=>session);
        assert.deepEqual(omit(read(migrated,table)),omit(before[table]));
      } else assert.deepEqual(read(migrated,table),before[table]);
      assert.deepEqual(read(saved,table),before[table]);
    }
    assert.equal(verifyDatabaseSchema(migrated).latest,migrationFiles().at(-1));
    assert.equal(migrated.prepare("SELECT count(*) AS n FROM poll_response_transfers").get().n,0);
    assert.equal(migrated.prepare("SELECT count(*) AS n FROM series_response_transfers").get().n,0);
    assert.throws(()=>recordedMigrations(migrated,prior),/newer, incomplete or unrecognized/);
    assert.equal(verifyDatabaseSchema(saved).latest,prior.at(-1));
    assert.equal(migrated.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    assert.equal(migrated.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{migrated.close();saved.close();}
  const second=openDatabase(path);
  try {
    assert.equal((await second.prepare("SELECT count(*) AS n FROM rl_migrations WHERE name=?").bind("0011_candidate_revisions.sql").first()).n,1);
  }finally{second.close();}
});

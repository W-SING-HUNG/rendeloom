import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../server/database.mjs";
import { migrationFiles, migrationSource, verifyDatabaseSchema } from "../server/schema.mjs";

const script = `
import { openDatabase } from "./server/database.mjs";
process.once("message", async () => {
  const start = performance.now();
  let db;
  let outcome;
  try {
    db = openDatabase(process.env.DB_TEST);
    if (process.env.DB_BUCKET) {
      await db.prepare("INSERT INTO auth_limits(bucket,count,expires_at) VALUES(?,1,0)").bind(process.env.DB_BUCKET).run();
    }
    outcome = { ok:true, elapsed:performance.now()-start,
      mode:await db.prepare("PRAGMA journal_mode").first("journal_mode"),
      timeout:await db.prepare("PRAGMA busy_timeout").first("timeout"),
      foreign:await db.prepare("PRAGMA foreign_keys").first("foreign_keys") };
  } catch (error) {
    process.exitCode = 1;
    outcome = { ok:false, elapsed:performance.now()-start, code:error.code,
      errcode:error.errcode, message:error.message };
  } finally {
    db?.close();
  }
  process.send(outcome, () => process.disconnect());
});
process.send({ ready:true });
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "rendeloom-startup-"));
  const workers = [];
  t.after(async () => {
    for (const worker of workers) {
      if (worker.child.exitCode === null && worker.child.signalCode === null) worker.child.kill();
    }
    await Promise.all(workers.map(worker => worker.done));
    rmSync(dir, {recursive:true,force:true});
  });
  return {dir,workers};
}

function opener(fixture, path, bucket = "") {
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    cwd: new URL("../", import.meta.url),
    env: {...process.env, DB_TEST:path, DB_BUCKET:bucket},
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let stderr = "", outcome, markReady, failReady;
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const ready = new Promise((resolve, reject) => { markReady = resolve; failReady = reject; });
  const done = new Promise(resolve => {
    child.on("message", value => {
      if (value.ready) markReady();
      else outcome = value;
    });
    child.once("error", error => failReady(error));
    child.once("close", (code, signal) => {
      failReady(new Error("Database process exited before starting: " + stderr));
      resolve({code,signal,outcome,stderr});
    });
  });
  const worker = {ready,done,start:()=>child.send({open:true}), child};
  fixture.workers.push(worker);
  return worker;
}

async function launch(fixture, path, count, prefix) {
  const openers = Array.from({length:count}, (_, i) => opener(fixture, path, prefix+i));
  await Promise.all(openers.map(worker => worker.ready));
  for (const worker of openers) worker.start();
  const results = await Promise.all(openers.map(worker => worker.done));
  for (const result of results) assertOpened(result);
  return results;
}
function assertOpened(result) {
  assert.equal(result.code, 0, JSON.stringify(result));
  assert.equal(result.outcome?.ok, true, JSON.stringify(result));
  assert.equal(result.outcome.mode, "wal");
  assert.equal(result.outcome.timeout, 5000);
  assert.equal(result.outcome.foreign, 1);
}
function verify(path, expectedBuckets) {
  const sqlite = new DatabaseSync(path, {readOnly:true});
  try {
    assert.equal(sqlite.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(),[]);
    assert.deepEqual(sqlite.prepare("SELECT name FROM rl_migrations ORDER BY name").all().map(r=>r.name), migrationFiles());
    assert.equal(verifyDatabaseSchema(sqlite).schema,"ok");
    assert.deepEqual(sqlite.prepare("SELECT bucket FROM auth_limits ORDER BY bucket").all().map(r=>r.bucket),expectedBuckets.slice().sort());
  } finally { sqlite.close(); }
}

test("simultaneous fresh connections initialize WAL and migrate once without discarding writes", {timeout:30000}, async t => {
  const f=fixture(t);
  for (let round=0;round<4;round++) {
    const path=join(f.dir,"fresh-"+round+".sqlite"), count=6, prefix="fresh-"+round+"-";
    await launch(f,path,count,prefix);
    verify(path,Array.from({length:count},(_,i)=>prefix+i));
  }
});

test("parallel upgrade of an existing rollback-journal database preserves its recorded data", {timeout:20000}, async t=>{
  const f=fixture(t), path=join(f.dir,"legacy.sqlite");
  const sqlite=new DatabaseSync(path);
  sqlite.exec("PRAGMA journal_mode=DELETE;PRAGMA foreign_keys=ON;BEGIN");
  sqlite.exec("CREATE TABLE rl_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  const files=migrationFiles();
  for(const file of files.slice(0,-1)){
    sqlite.exec(migrationSource(file));
    sqlite.prepare("INSERT INTO rl_migrations(name) VALUES(?)").run(file);
  }
  sqlite.prepare("INSERT INTO auth_limits(bucket,count,expires_at) VALUES(?,1,0)").run("existing");
  sqlite.exec("COMMIT");
  sqlite.close();
  await launch(f,path,6,"upgrade-");
  verify(path,["existing",...Array.from({length:6},(_,i)=>"upgrade-"+i)]);
});

test("WAL setup waits for a rollback-journal reader to release its lock", {timeout:20000}, async t=>{
  const f=fixture(t), path=join(f.dir,"reader.sqlite");
  openDatabase(path).close();
  const peer=new DatabaseSync(path);
  try {
    assert.equal(peer.prepare("PRAGMA journal_mode=DELETE").get().journal_mode,"delete");
    peer.exec("BEGIN");
    assert.equal(peer.prepare("SELECT count(*) AS n FROM rl_migrations").get().n,migrationFiles().length);
    const workers=Array.from({length:4},(_,i)=>opener(f,path,"released-"+i));
    await Promise.all(workers.map(worker=>worker.ready));
    for(const worker of workers)worker.start();
    await delay(200);
    for(const worker of workers)assert.equal(worker.child.exitCode,null,"startup must wait for the reader");
    peer.exec("COMMIT");
    for(const result of await Promise.all(workers.map(worker=>worker.done)))assertOpened(result);
  } finally {peer.close();}
  verify(path,Array.from({length:4},(_,i)=>"released-"+i));
});

test("concurrent starters share bounded individual WAL setup deadlines while a rollback-journal reader holds its lock", {timeout:30000}, async t=>{
  const f=fixture(t);
  for (const count of [2,3]) {
    const path=join(f.dir,"blocked-"+count+".sqlite");
    openDatabase(path).close();
    const peer=new DatabaseSync(path);
    try {
      assert.equal(peer.prepare("PRAGMA journal_mode=DELETE").get().journal_mode,"delete");
      peer.exec("BEGIN");
      assert.equal(peer.prepare("SELECT count(*) AS n FROM rl_migrations").get().n,migrationFiles().length);
      const workers=Array.from({length:count},(_,i)=>opener(f,path,"must-not-write-"+i));
      await Promise.all(workers.map(worker=>worker.ready));
      for(const worker of workers)worker.start();
      // Keep the rollback-journal read transaction open until every contender
      // has failed. One five-second wait must not restart behind another.
      for(const result of await Promise.all(workers.map(worker=>worker.done))){
        assert.equal(result.code,1,JSON.stringify(result));
        assert.equal(result.outcome?.ok,false);
        assert.equal(result.outcome.code,"ERR_SQLITE_ERROR");
        assert.equal(result.outcome.errcode&0xff,5);
        assert.match(result.outcome.message,/locked/i);
        assert.ok(result.outcome.elapsed>=4500 && result.outcome.elapsed<7000,
          "bounded lock wait: "+result.outcome.elapsed+" ms");
      }
      assert.equal(peer.prepare("SELECT count(*) AS n FROM auth_limits").get().n,0);
      assert.equal(peer.prepare("PRAGMA journal_mode").get().journal_mode,"delete");
      peer.exec("COMMIT");
    } finally {peer.close();}
    await launch(f,path,2,"retry-");
    verify(path,["retry-0","retry-1"]);
  }
});

test("non-contention database errors are preserved without replacing invalid data", t=>{
  const f=fixture(t),path=join(f.dir,"invalid.sqlite");
  const original=Buffer.alloc(4096,0xab);
  writeFileSync(path,original);
  assert.throws(()=>openDatabase(path),error=>error.code==="ERR_SQLITE_ERROR" && (error.errcode&0xff)===26);
  assert.deepEqual(readFileSync(path),original);
});

import {modernBallotBody} from "./modern-response.mjs";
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

test("group, series and team reads remain available under an active WAL writer with withdrawn voting history", async t=>{
  const {db,peer}=fixture(t);
  const {createWorker}=await import("../src/worker.mjs");
  const app=createWorker(async()=>null),origin="https://snapshot.example.invalid";
  const client=()=>{
    const jar=new Map();
    return async function send(path,method="GET",body,status=200){
  body=await modernBallotBody(path,method,body,event=>send(event));
      const r=await app.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",cookie:[...jar].map(([k,v])=>k+"="+v).join("; ")},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,CLIENT_IP:"192.0.2.1"});
      for(const h of r.headers.getSetCookie()){const pair=h.split(";")[0],i=pair.indexOf("=");jar.set(pair.slice(0,i),pair.slice(i+1));}
      const output=await r.json();
      assert.equal(r.status,status,`${method} ${path} ${JSON.stringify(output).slice(0,160)}`);
      return output;
    };
  };
  const owner=client(),querier=client(),guest=client();
  const registration=await owner("/api/auth/register","POST",{name:"Snapshot owner",email:"owner@example.invalid",password:"Local scheduling snapshot 6821!"},201);
  const team=(await owner("/api/workspaces","POST",{name:"Committed team name"},201)).workspace;
  const starts=Array.from({length:4},(_,i)=>new Date(Date.now()+4*86400000+i*3600000).toISOString());
  const body={title:"Committed event name",description:"",location:"",timezone:"UTC",duration:30,workspaceId:team.id,slots:starts,sessionCount:2};
  const poll=(await owner("/api/polls","POST",body,201)).poll,seriesId=(await owner("/api/series","POST",body,201)).id;
  const readPaths=[["polls","poll",poll.id],["series","series",seriesId]];
  const histories=[];
  for(const [table,singular,id] of readPaths){
    const path="/api/"+table+"/"+id,event=(await guest(path))[singular],removed=event.slots.at(-1).id;
    await guest(path+"/ballot","PUT",{candidateRevision:1,name:"Snapshot responder",choices:Object.fromEntries(event.slots.map(s=>[s.id,"yes"]))});
    const updated=await owner(path+"/candidates","PUT",{revision:1,add:[],remove:[removed]});
    assert.equal(updated.withdrawnSlots[0].id,removed);
    histories.push({path,singular,removed});
  }
  // A separate real writer must retain its lock while each page and its
  // multiple SQL statements read the previous committed snapshot.
  peer.exec("BEGIN IMMEDIATE");
  peer.prepare("UPDATE polls SET title=? WHERE id=?").run("Uncommitted event name",poll.id);
  peer.prepare("UPDATE series SET title=? WHERE id=?").run("Uncommitted event name",seriesId);
  peer.prepare("UPDATE workspaces SET name=? WHERE id=?").run("Uncommitted team name",team.id);
  peer.prepare("UPDATE users SET name=? WHERE id=?").run("Uncommitted account name",registration.user.id);
  for(const {path,singular,removed} of histories){
    const result=await guest(path);
    assert.equal(result[singular].title,"Committed event name");
    assert.equal(result[singular].candidateRevision,2);
    assert.equal(result[singular].responseCount,1);
    assert.equal(Object.keys(result.mine.choices).length,3);
    assert.ok(!Object.hasOwn(result.mine.choices,removed));
    const organizer=await owner(path);
    assert.equal(organizer.isOwner,true);
    assert.equal(organizer[singular].title,"Committed event name");
    assert.equal(organizer[singular].withdrawnSlots[0].id,removed);
    assert.equal(organizer.people[0].name,"Snapshot responder");
  }
  // The session is fresh, so the separate last-seen maintenance does not write.
  const roster=await owner("/api/workspaces/"+team.id);
  assert.equal(roster.workspace.name,"Committed team name");
  assert.equal(roster.members[0].name,"Snapshot owner");
  peer.exec("COMMIT");
  for(const {path,singular} of histories)assert.equal((await querier(path))[singular].title,"Uncommitted event name");
  const newer=await owner("/api/workspaces/"+team.id);
  assert.equal(newer.workspace.name,"Uncommitted team name");assert.equal(newer.members[0].name,"Uncommitted account name");
});

test("last-seen metadata never blocks a validated session; expiry and revocation still take effect",async t=>{
  const {db,peer}=fixture(t);
  const {createWorker}=await import("../src/worker.mjs");
  const app=createWorker(async()=>null),origin="https://last-seen.example.invalid",credentials={email:"device@example.invalid",password:"Synthetic session activity 1468!"};
  async function request(path,method="GET",body,cookie="",database=db){
    const r=await app.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",cookie},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:database,CLIENT_IP:"192.0.2.1"});
    return {status:r.status,data:await r.json(),cookie:r.headers.getSetCookie().map(h=>h.split(";")[0]).join("; ")};
  }
  const registration=await request("/api/auth/register","POST",{name:"Committed account name",...credentials});
  assert.equal(registration.status,201);
  const {cookie}=registration,now=Math.floor(Date.now()/1000),old=now-901;
  await db.prepare("UPDATE auth_sessions SET last_seen_at=?").bind(old).run();
  const lastSeen=()=>db.prepare("SELECT last_seen_at AS value FROM auth_sessions WHERE user_id=?").bind(registration.data.user.id).first("value");
  // Use a short, distinct regular write timeout so restoration is observable.
  await db.prepare("PRAGMA busy_timeout=25").run();
  peer.exec("BEGIN IMMEDIATE");
  peer.prepare("UPDATE users SET name=? WHERE id=?").run("Pending new name",registration.data.user.id);
  const session=await request("/api/me","GET",undefined,cookie);
  assert.equal(session.status,200);
  assert.equal(session.data.user.name,"Committed account name");
  assert.equal(await lastSeen(),old);
  assert.equal(await db.prepare("PRAGMA busy_timeout").first("timeout"),25);
  // A real business write still reports its contention rather than being discarded.
  await assert.rejects(db.prepare("UPDATE users SET name=? WHERE id=?").bind("Must not commit",registration.data.user.id).run(),/database is locked/);
  peer.exec("COMMIT");
  const later=await request("/api/me","GET",undefined,cookie);
  assert.equal(later.data.user.name,"Pending new name");
  assert.ok(await lastSeen()>=now);

  // The portable adapter branch may also lose the incidental metadata update.
  await db.prepare("UPDATE auth_sessions SET last_seen_at=?").bind(old).run();
  const portable={...db,prepare(sql){
    const prepared=db.prepare(sql);
    if(!/^UPDATE auth_sessions SET last_seen_at/.test(sql))return prepared;
    return {...prepared,bind(...args){const s=prepared.bind(...args);return {...s,tryRun:undefined,run:async()=>{throw Error("Metadata temporarily unavailable")}};}};
  }};
  assert.equal((await request("/api/me","GET",undefined,cookie,portable)).data.user.id,registration.data.user.id);
  assert.equal(await lastSeen(),old);

  // The original credential read must still deny expired and revoked sessions.
  await db.prepare("UPDATE auth_sessions SET expires_at=? WHERE user_id=?").bind(now-1,registration.data.user.id).run();
  peer.exec("BEGIN IMMEDIATE");
  assert.equal((await request("/api/me","GET",undefined,cookie)).data.user,null);
  assert.equal((await request("/api/account/profile","GET",undefined,cookie)).status,401);
  peer.exec("COMMIT");
  const relogin=await request("/api/auth/login","POST",credentials);
  assert.equal(relogin.status,200);
  assert.ok((await request("/api/me","GET",undefined,relogin.cookie)).data.user);
  assert.equal((await request("/api/auth/logout","POST",{},relogin.cookie)).status,200);
  assert.equal((await request("/api/me","GET",undefined,relogin.cookie)).data.user,null);
  assert.equal((await request("/api/account/profile","GET",undefined,relogin.cookie)).status,401);
});

test("inbox reads do not compete with a writer; expiry, ownership and unread totals share a snapshot",async t=>{
  const {db,peer}=fixture(t);
  const {createWorker}=await import("../src/worker.mjs");
  const app=createWorker(async()=>null),origin="https://inbox.example.invalid";
  const call=async(path,method,body,cookie="",database=db,execution)=>{
    const r=await app.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",cookie},
      ...(body?{body:JSON.stringify(body)}:{})}),{DB:database,CLIENT_IP:"192.0.2.2"},execution);
    assert.equal(r.status,method==="POST"?201:200);
    return {body:await r.json(),cookie:r.headers.getSetCookie().map(h=>h.split(";")[0]).join("; ")};
  };
  const one=await call("/api/auth/register","POST",{name:"One",email:"one@example.invalid",password:"Calendar Window Example 9135!"});
  const two=await call("/api/auth/register","POST",{name:"Two",email:"two@example.invalid",password:"Calendar Window Example 9135!"});
  const week=7*86400,now=Math.floor(Date.now()/1000),records=[];
  for(const user of [one,two]){
    const w=(await call("/api/workspaces","POST",{name:"Original workspace"},user.cookie)).body.workspace.id;
    const insert=peer.prepare("INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at) VALUES (?,'workspace',?,?,'member_joined',?,?)");
    for(const n of [1,2])insert.run(user.body.user.id,w,w,n,now);
    records.push(w);
  }
  // The insertion trigger normally handles expiry as new notices arrive.
  // Age existing rows to model a recipient returning after 90 days.
  peer.prepare("UPDATE inbox_items SET created_at=? WHERE bucket=1").run(now-14*week);
  const expired=id=>peer.prepare("SELECT count(*) AS n FROM inbox_items WHERE user_id=? AND bucket=1").get(id).n;
  const get=()=>call("/api/inbox","GET",null,one.cookie);
  await db.prepare("PRAGMA busy_timeout=25").run();
  peer.exec("BEGIN IMMEDIATE");
  peer.prepare("UPDATE inbox_items SET read_at=? WHERE user_id=? AND bucket=2").run(now,one.body.user.id);
  const snapshot=(await get()).body;
  assert.equal(snapshot.items.length,1);assert.equal(snapshot.items[0].subject,records[0]);
  assert.equal(snapshot.items[0].read,false);assert.equal(snapshot.unreadCount,1);
  assert.equal(expired(one.body.user.id),1,"cleanup defers while another connection holds the writer");
  assert.equal(await db.prepare("PRAGMA busy_timeout").first("timeout"),25);
  peer.exec("COMMIT");
  const fresh=(await get()).body;
  assert.equal(fresh.items[0].read,true);assert.equal(fresh.unreadCount,0);
  assert.equal(expired(one.body.user.id),0);
  assert.equal(expired(two.body.user.id),1,"opening one account must not purge another account's history");

  // The hosted interface has waitUntil, but no local tryRun. A read with
  // nothing to expire must not queue a write; stale rows remain invisible
  // even before the maintenance promise is released.
  let cleanupWrites=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const portable={...db,prepare(sql){
    const prepared=db.prepare(sql);
    if(!sql.startsWith("DELETE FROM inbox_items"))return prepared;
    return {...prepared,bind(...args){
      const bound=prepared.bind(...args);
      return {...bound,tryRun:undefined,run:async()=>{cleanupWrites++;await gate;return bound.run();}};
    }};
  }};
  const pending=[],execution={waitUntil:p=>pending.push(p)};
  await call("/api/inbox","GET",null,one.cookie,portable,execution);
  assert.equal(cleanupWrites,0);
  const hosted=(await call("/api/inbox","GET",null,two.cookie,portable,execution)).body;
  assert.equal(hosted.items.length,1);assert.equal(hosted.items[0].subject,records[1]);assert.equal(hosted.unreadCount,1);
  assert.equal(cleanupWrites,1);assert.equal(pending.length,1);assert.equal(expired(two.body.user.id),1);
  release();await Promise.all(pending);
  assert.equal(expired(two.body.user.id),0);
});

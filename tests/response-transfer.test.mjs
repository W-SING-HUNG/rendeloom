import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

const origin = "https://response.example.invalid";
const sha = v => createHash("sha256").update(v).digest("hex");
const codeShape = /^rl1_[0-9a-f]{64}$/;
const modes = [
  {kind:"poll",route:"polls",ballot:"ballots",ticket:"poll_response_transfers",key:"poll_id",prefix:"rl_v_"},
  {kind:"series",route:"series",ballot:"series_ballots",ticket:"series_response_transfers",key:"series_id",prefix:"rl_s_"},
];

function fixture(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const app = createWorker(async () => null);
  let clientCount = 0;
  function client() {
    const cookies = new Map();
    const ip = "192.0.2." + ++clientCount;
    const send = async (path, method="GET", body, expect=200, additional={}) => {
      const req = new Request(origin+path, {
        method, headers: {origin, "content-type":"application/json",
          cookie:[...cookies].map(([k,v])=>k+"="+v).join("; "), ...additional},
        ...(body === undefined ? {} : {body: JSON.stringify(body)})
      });
      const env = {DB:db, CLIENT_IP:ip};
      const route = /^\/api\/(polls|series)\/([\w-]+)\/(response-transfer|response-claim)$/.exec(path);
      const response = await app.fetch(req,env,{});
      for (const cookie of response.headers.getSetCookie()) {
        const [part]=cookie.split(";"), i=part.indexOf("=");
        cookies.set(part.slice(0,i),part.slice(i+1));
      }
      assert.ok((Array.isArray(expect)?expect:[expect]).includes(response.status),
        `${method} ${path.split("/").at(-1)}: ${response.status}`);
      const data=response.headers.get("content-type").includes("json")?await response.json():await response.text();
      if (route) assert.equal(response.headers.get("cache-control"),"no-store");
      return {status:response.status,data,headers:response.headers};
    };
    return {send,cookies,ip};
  }
  const owner = client();
  async function account() {
    await owner.send("/api/auth/register","POST",{
      name:"Owner",email:"transfer-owner@example.invalid",password:"Green Lakeside 2039!"
    },201);
  }
  async function event(mode, shift=0) {
    const first=Date.now()+14*86400000+shift;
    const times=[0,2,4].map(h=>new Date(first+h*3600000).toISOString());
    const body={title:"Community gathering",timezone:"UTC",duration:30,slots:times,
      ...(mode.kind==="series"?{sessionCount:2}:{})};
    const r=(await owner.send("/api/"+mode.route,"POST",body,201)).data;
    const id=(r[mode.kind]||r).id, path="/api/"+mode.route+"/"+id;
    const current=(await owner.send(path)).data[mode.kind];
    return {id,path,slots:current.slots,candidateRevision:current.candidateRevision};
  }
  async function vote(c,ev,name="Participant",values=["yes","maybe","no"]) {
    const current=(await c.send(ev.path)).data;
    const choices=Object.fromEntries(ev.slots.map((s,i)=>[s.id,values[i]]));
    await c.send(ev.path+"/ballot","PUT",{name,choices,candidateRevision:ev.candidateRevision,responseId:current.mine?.id??null});
    return (await c.send(ev.path)).data.mine;
  }
  return {db,client,owner,account,event,vote};
}
const issue = (c,e,expect=200,body={}) => c.send(e.path+"/response-transfer","POST",body,expect);
const claim = (c,e,code,expect=200) => c.send(e.path+"/response-claim","POST",{code},expect);
const row = (db,m,id) => db.prepare(`SELECT * FROM ${m.ballot} WHERE id=?`).bind(id).first();
const ticketFor=(db,m,id)=>db.prepare(`SELECT * FROM ${m.ticket} WHERE ballot_id=?`).bind(id).first();
const snapshotInbox=async db=>(await db.prepare("SELECT * FROM inbox_items ORDER BY id").all()).results;

for(const m of modes) {
  test(m.kind+": transfer atomically keeps ID, names, choices, required flag and inbox; old ticket cannot revive on A→B→A",async t=>{
    const f=fixture(t);await f.account();const e=await f.event(m), a=f.client(),b=f.client(),other=f.client();
    const mine=await f.vote(a,e,"Participant A");
    await f.owner.send(e.path+"/people/"+mine.id,"PUT",{required:true});
    // Transfer of a response does not produce a new reply notification.
    await f.db.prepare("UPDATE inbox_items SET read_at=12345").run();
    const before=await row(f.db,m,mine.id), notifications=await snapshotInbox(f.db);
    const detail=(await f.owner.send(e.path)).data[m.kind];
    assert.equal((await issue(other,e,409)).data.code,"transfer_browser_required");
    await other.send(e.path);
    assert.equal((await issue(other,e,409)).data.code,"transfer_not_available");
    const first=(await issue(a,e)).data, latest=(await issue(a,e,200,{responseId:mine.id})).data;
    assert.match(first.code,codeShape);assert.notEqual(first.code,latest.code);
    assert.equal(latest.ballotId,mine.id);
    const ticket=await ticketFor(f.db,m,mine.id);
    assert.equal(ticket.token_hash,sha(JSON.stringify(["rendeloom-response-transfer-v1",m.kind,e.id,latest.code])));
    assert.equal(ticket.source_key,before.editor_key);
    assert.equal(ticket.target_key,null);assert.equal(ticket.consumed_at,null);
    assert.equal(Date.parse(latest.expiresAt),ticket.expires_at*1000);
    const now=(await f.db.prepare("SELECT unixepoch() AS n").first()).n;
    assert.ok(ticket.expires_at-now <= 900 && ticket.expires_at-now>=898);
    assert.ok(!JSON.stringify(ticket).includes(latest.code));
    assert.equal((await issue(a,e,409,{responseId:"f".repeat(32)})).data.code,"response_changed");
    assert.equal((await issue(a,e,400,{responseId:null})).data.code,"invalid_response_id");
    assert.deepEqual(await ticketFor(f.db,m,mine.id),ticket);
    assert.equal((await claim(a,e,latest.code,409)).data.code,"transfer_same_device");
    assert.equal((await ticketFor(f.db,m,mine.id)).consumed_at,null);
    await b.send(e.path);
    assert.equal((await claim(b,e,first.code,409)).data.code,"transfer_not_available");
    assert.equal((await b.send(e.path+"/response-claim","POST",{code:latest.code,responseId:"f".repeat(32)},409)).data.code,"transfer_not_available");
    assert.deepEqual(await ticketFor(f.db,m,mine.id),ticket);
    const received=(await b.send(e.path+"/response-claim","POST",{code:latest.code,responseId:mine.id})).data;
    assert.deepEqual(received,{ok:true,ballotId:mine.id});
    const expected={...before,editor_key:sha(e.id+":"+b.cookies.get(m.prefix+e.id))};
    assert.deepEqual({...await row(f.db,m,mine.id)},expected);
    const consumed=await ticketFor(f.db,m,mine.id);
    assert.equal(consumed.target_key,expected.editor_key);assert.ok(consumed.consumed_at>0);
    assert.deepEqual((await claim(b,e,latest.code)).data,received);
    assert.deepEqual(await ticketFor(f.db,m,mine.id),consumed);
    assert.equal((await claim(other,e,latest.code,409)).data.code,"transfer_not_available");
    assert.equal((await a.send(e.path)).data.mine,null);
    assert.deepEqual((await b.send(e.path)).data.mine,mine);
    assert.deepEqual(await snapshotInbox(f.db),notifications);
    const after=(await f.owner.send(e.path)).data[m.kind];
    assert.equal(after.status,detail.status);assert.equal(after.responseCount,1);
    if(m.kind==="series") assert.equal(after.revision,detail.revision+1);
    const returnCode=(await issue(b,e)).data;
    await claim(a,e,returnCode.code);
    assert.deepEqual(await row(f.db,m,mine.id),before);
    assert.equal((await claim(other,e,latest.code,409)).data.code,"transfer_not_available");
    assert.deepEqual((await a.send(e.path)).data.mine,mine);
    assert.equal((await b.send(e.path)).data.mine,null);
  });
  test(m.kind+": invalid, event-bound, expired, revoked and cross-kind tickets give one generic failure; occupied device does not consume", async t=>{
    const f=fixture(t);await f.account();
    const e=await f.event(m), second=await f.event(m,86400000);
    const opposite=modes.find(v=>v.kind!==m.kind), otherEvent=await f.event(opposite,2*86400000);
    const a=f.client(), b=f.client(), c=f.client();
    const mine=await f.vote(a,e), otherMine=await f.vote(b,e,"Other"), code=(await issue(a,e)).data.code;
    const original=await row(f.db,m,mine.id), other=await row(f.db,m,otherMine.id);
    assert.equal((await claim(b,e,code,409)).data.code,"transfer_target_occupied");
    assert.equal((await ticketFor(f.db,m,mine.id)).consumed_at,null);
    assert.deepEqual(await row(f.db,m,mine.id),original);assert.deepEqual(await row(f.db,m,otherMine.id),other);
    await c.send(e.path);await c.send(second.path);await c.send(otherEvent.path);
    const bad=[await claim(c,e,"rl1_"+"a".repeat(64),409),await claim(c,e,code+"a",409),
      await claim(c,e,code.toUpperCase(),409),await claim(c,second,code,409),await claim(c,otherEvent,code,409)];
    bad.forEach(r=>assert.deepEqual(r.data,bad[0].data));
    await f.db.prepare(`UPDATE ${m.ticket} SET expires_at=unixepoch() WHERE ballot_id=?`).bind(mine.id).run();
    assert.deepEqual((await claim(c,e,code,409)).data,bad[0].data);
    assert.equal((await ticketFor(f.db,m,mine.id)).consumed_at,null);
    assert.deepEqual(await row(f.db,m,mine.id),original);
    const replacement=(await issue(a,e)).data.code;
    await a.send(e.path+"/ballot","DELETE",{candidateRevision:e.candidateRevision,responseId:mine.id});
    assert.equal(await ticketFor(f.db,m,mine.id),null);
    assert.deepEqual((await claim(c,e,replacement,409)).data,bad[0].data);
    assert.deepEqual((await issue(a,e,409)).data,bad[0].data);
    const remaining=(await issue(b,e)).data.code;
    await f.owner.send(e.path,"DELETE",{});
    assert.equal(await ticketFor(f.db,m,otherMine.id),null);
    assert.deepEqual((await claim(c,e,remaining,409)).data,bad[0].data);
  });
  test(m.kind+": two separate browsers race, exactly one wins; same browser can recover lost acknowledgement without additional writes",async t=>{
    const f=fixture(t);await f.account();const e=await f.event(m), source=f.client(),a=f.client(),b=f.client();
    const mine=await f.vote(source,e);await a.send(e.path);await b.send(e.path);
    const eventBefore=(await f.owner.send(e.path)).data[m.kind];
    const code=(await issue(source,e)).data.code;
    const race=await Promise.all([claim(a,e,code,[200,409]),claim(b,e,code,[200,409])]);
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
    const winner=race[0].status===200?a:b,loser=winner===a?b:a;
    assert.equal((await loser.send(e.path)).data.mine,null);
    const stored=await ticketFor(f.db,m,mine.id);
    const retry=await claim(winner,e,code);
    assert.deepEqual(retry.data,{ok:true,ballotId:mine.id});
    assert.deepEqual(await ticketFor(f.db,m,mine.id),stored);
    assert.equal((await loser.send(e.path)).data.mine,null);
    assert.deepEqual((await winner.send(e.path)).data.mine,mine);
    const next=await loser.send(e.path);
    assert.equal(next.data.mine,null);
    const replayCode=(await issue(winner,e)).data.code;
    const sameRace=await Promise.all([claim(loser,e,replayCode),claim(loser,e,replayCode)]);
    assert.deepEqual(sameRace.map(r=>r.data),[{ok:true,ballotId:mine.id},{ok:true,ballotId:mine.id}]);
    if(m.kind==="series"){
      const now=(await f.owner.send(e.path)).data[m.kind];
      assert.equal(now.revision,eventBefore.revision+2);
    }
  });
  test(m.kind+": an occupied target rejects consumption inside trigger without partial ticket change, and final/paused/deadline/archived schedules do not lose answers",async t=>{
    const f=fixture(t);await f.account();
    const e=await f.event(m),a=f.client(),b=f.client(),c=f.client(),d=f.client();
    const mine=await f.vote(a,e), other=await f.vote(b,e,"Other",["yes","yes","yes"]);
    const before=await row(f.db,m,mine.id), oth=await row(f.db,m,other.id);
    const code=(await issue(a,e)).data.code;
    const prior=await ticketFor(f.db,m,mine.id);
    await assert.rejects(async()=> f.db.prepare(`UPDATE ${m.ticket} SET target_key=?,consumed_at=unixepoch() WHERE ballot_id=?`).bind(oth.editor_key,mine.id).run(),/response transfer conflict/);
    assert.deepEqual(await ticketFor(f.db,m,mine.id),prior);
    assert.deepEqual(await row(f.db,m,mine.id),before);assert.deepEqual(await row(f.db,m,other.id),oth);
    // Lifecycle changes freeze response editing but do not change possession of an existing reply.
    await f.db.prepare(`UPDATE ${m.route} SET replies_paused=1,reply_deadline=?,archived=1 WHERE id=?`).bind(new Date(Date.now()-3600000).toISOString(),e.id).run();
    await c.send(e.path);await claim(c,e,code);
    assert.deepEqual((await c.send(e.path)).data.mine,mine);
    // Use a fresh final event to exercise the regular finalization route, not fixture-only status.
    const final=await f.event(m,86400000), v=await f.vote(a,final,"Final respondent",["yes","yes","yes"]);
    const manager=(await f.owner.send(final.path)).data[m.kind];
    const finalize=m.kind==="series"?{slotIds:final.slots.slice(0,2).map(s=>s.id),revision:manager.revision,candidateRevision:manager.candidateRevision}:{slotId:final.slots[0].id,candidateRevision:manager.candidateRevision};
    await f.owner.send(final.path+"/finalize","POST",finalize);
    const cal=(await d.send(final.path+"/calendar.ics")).data;
    const frozen=(await f.owner.send(final.path)).data[m.kind];
    const finalCode=(await issue(a,final)).data.code;
    await d.send(final.path);await claim(d,final,finalCode);
    assert.deepEqual((await d.send(final.path)).data.mine,v);
    assert.equal((await a.send(final.path)).data.mine,null);
    const live=(await f.owner.send(final.path)).data[m.kind];
    assert.equal(live.status,frozen.status);assert.equal(live.responseCount,frozen.responseCount);
    assert.equal((await d.send(final.path+"/calendar.ics")).data,cal);
    assert.equal((await d.send(final.path+"/ballot","PUT",{name:"New",choices:v.choices,candidateRevision:1,responseId:v.id},409)).status,409);
  });
  test(m.kind+": a missing consumption trigger prevents transfer and marks health unavailable",async t=>{
    const f=fixture(t);await f.account();const e=await f.event(m),a=f.client(),b=f.client();
    const mine=await f.vote(a,e);await b.send(e.path);
    const ticket=(await issue(a,e)).data, original=await row(f.db,m,mine.id), issued=await ticketFor(f.db,m,mine.id);
    await f.db.prepare(`DROP TRIGGER ${m.ticket}_consume`).run();
    assert.equal((await a.send("/healthz","GET",undefined,503)).data.status,"unavailable");
    assert.equal((await issue(a,e,503)).data.code,"transfer_unavailable");
    assert.equal((await claim(b,e,ticket.code,503)).data.code,"transfer_unavailable");
    assert.deepEqual(await row(f.db,m,mine.id),original);
    assert.deepEqual(await ticketFor(f.db,m,mine.id),issued);
  });
  test(m.kind+": only a successful write prunes a bounded batch of expired tickets",async t=>{
    const f=fixture(t);await f.account();const e=await f.event(m),a=f.client(),b=f.client();
    const mine=await f.vote(a,e);await b.send(e.path);
    // Simulate accumulated expired ticket digests without storing bearer codes.
    for(let i=0;i<55;i++){
      const fakeId=sha("expired-id-"+i).slice(0,32), key=sha("expired-owner-"+i), token=sha("expired-ticket-"+i);
      await f.db.prepare(`INSERT INTO ${m.ballot}(id,${m.key},editor_key,name,choices) VALUES(?,?,?,'Expired responder','{}')`).bind(fakeId,e.id,key).run();
      await f.db.prepare(`INSERT INTO ${m.ticket}(ballot_id,token_hash,source_key,expires_at) VALUES (?,?,?,unixepoch()-1)`).bind(fakeId,token,key).run();
    }
    const count=async()=> (await f.db.prepare(`SELECT count(*) AS n FROM ${m.ticket} WHERE expires_at<=unixepoch()`).first()).n;
    const random=crypto.getRandomValues.bind(crypto), previous=crypto.getRandomValues;
    crypto.getRandomValues=array=>array.length===1?(array.fill(0),array):random(array);
    try {
      assert.equal(await count(),55);
      await claim(b,e,"rl1_"+"a".repeat(64),409);
      assert.equal(await count(),55);
      const code=(await issue(a,e)).data.code;
      assert.equal(await count(),5);
      assert.ok(await ticketFor(f.db,m,mine.id));
      await claim(b,e,code);
      assert.equal(await count(),0);
      assert.ok((await ticketFor(f.db,m,mine.id)).consumed_at);
    }finally{crypto.getRandomValues=previous;}
  });
  test(m.kind+": POST, same origin, JSON and bounded device-rate budgets",async t=>{
    const f=fixture(t);await f.account();const e=await f.event(m),a=f.client(),b=f.client();
    await f.vote(a,e);await b.send(e.path);
    assert.equal((await a.send(e.path+"/response-transfer","GET",undefined,405)).data.code,"method_not_allowed");
    assert.equal((await a.send(e.path+"/response-transfer","POST",{},403,{origin:"https://foreign.example.invalid"})).data.code,"invalid_origin");
    assert.equal((await a.send(e.path+"/response-transfer","POST",{},403,{"sec-fetch-site":"cross-site"})).data.code,"invalid_origin");
    const clock=Date.now;const n=Date.now();Date.now=()=>n;
    try{
      assert.equal((await a.send(e.path+"/response-transfer","POST",{},415,{"content-type":"text/plain"})).data.code,"invalid_type");
      assert.equal((await a.send(e.path+"/response-transfer","POST",{extra:"x"},400)).data.code,"invalid_json");
      assert.equal((await a.send(e.path+"/response-transfer","POST",{tooLong:"x".repeat(600)},413)).data.code,"too_large");
      let code;
      // The Worker rejects incorrect content type before the transfer budget is charged.
      for(let i=0;i<10;i++)code=(await issue(a,e)).data.code;
      const limited=await issue(a,e,429);
      assert.equal(limited.data.code,"rate_limited");assert.ok(+limited.headers.get("Retry-After")>0);
      await claim(b,e,code);
    }finally{Date.now=clock;}
  });
}

test("migration 0012 is composed of executable prepared SQLite/D1 segments",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("PRAGMA foreign_keys=ON");
    const {migrationFiles,migrationSource}=await import("../server/schema.mjs");
    for(const name of migrationFiles()){
      for(const unit of migrationSource(name).split("--> statement-breakpoint").map(s=>s.trim()).filter(Boolean))
        db.prepare(unit).run();
    }
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('poll_response_transfers','series_response_transfers','poll_response_transfers_expiry','series_response_transfers_expiry','poll_response_transfers_consume','series_response_transfers_consume')").get().n,6);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});

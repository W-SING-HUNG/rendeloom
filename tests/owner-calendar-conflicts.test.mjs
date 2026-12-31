import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";
import { ownerConflictFree, previewConflicts } from "../src/event-occupancy.mjs";

const origin="https://calendar-preview.example.invalid",password="Long private calendar fixture 1732!";
const minute=60000,day=1440*minute,iso=ms=>new Date(ms).toISOString();
const startDay=()=>Math.floor(Date.now()/day)*day+7*day;
const at=(start,h,m=0)=>iso(start+(h*60+m)*minute);
const path="/api/calendar/conflicts";
function harness(t,file=false){
  const dir=file?mkdtempSync(join(tmpdir(),"rendeloom-preview-")):null;
  const db=openDatabase(dir?join(dir,"private.sqlite"):":memory:");
  const peer=dir?new DatabaseSync(join(dir,"private.sqlite")):null;
  t.after(()=>{peer?.close();db.close();if(dir)rmSync(dir,{recursive:true,force:true});});
  const app=createWorker(async()=>null);
  let i=0;
  const client=()=>{
    const jar=new Map(),network="192.0.2."+(++i);
    return async function send(path,method="GET",data,status=200,headers={}){
      const request=new Request(origin+path,{
        method,headers:{origin,"content-type":"application/json",cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),...headers},
        ...(data===undefined?{}:{body:JSON.stringify(data)})
      });
      const r=await app.fetch(request,{DB:db,CLIENT_IP:network});
      for(const h of r.headers.getSetCookie()){
        const v=h.split(";")[0],eq=v.indexOf("=");jar.set(v.slice(0,eq),v.slice(eq+1));
      }
      const body=await r.json();
      if(status!==null)assert.equal(r.status,status,method+" "+path+" "+JSON.stringify(body));
      return {body,headers:r.headers,status:r.status};
    };
  };
  async function register(c,name){return (await c("/api/auth/register","POST",{email:name+"@example.invalid",name,password},201)).body.user;}
  const busy=async(c,start,end,extra={})=>(await c("/api/busy-blocks","POST",{title:"Private calendar entry",timezone:"UTC",start,end,repeatWeeks:1,repeatCount:1,...extra},201)).body.block;
  const preview=async(c,owner,slots,duration=30,status=200)=>(await c(path,"POST",{expectedAccount:owner.id,slots,duration},status)).body;
  return {db,peer,client,register,busy,preview};
}

test("owner preview is authenticated, bounded, account-matched and returns only flags in input order",async t=>{
  const {db,client,register,busy,preview}=harness(t),owner=client(),editor=client(),viewer=client(),guest=client();
  const a=await register(owner,"owner"),b=await register(editor,"editor"),c=await register(viewer,"viewer");
  const base=startDay(),slots=[at(base,10),at(base,12)],data={expectedAccount:a.id,duration:30,slots};
  await busy(owner,at(base,10),at(base,11));
  await guest(path,"POST",data,401);
  await owner(path,"GET",undefined,405);
  await owner(path,"POST",data,403,{origin:"https://unrelated.example.invalid"});
  await owner(path,"POST",data,415,{"content-type":"text/plain"});
  for(const invalid of [
    {...data,expectedAccount:undefined},{...data,expectedAccount:"x"},
    {...data,ownerId:a.id},{...data,workspaceId:"x"},{...data,eventId:"x"},{...data,ignore:"x"},
    {...data,slots:[]},{...data,slots:Array(33).fill(slots[0])},
    {...data,slots:[slots[0],slots[0].replace("Z","+00:00")]},
    {...data,slots:[iso(Date.now()-day)]},{...data,slots:[slots[0].slice(0,-1)]},
    {...data,slots:["9997-02-30T10:00:00Z"]},
    {...data,duration:4},{...data,duration:1441},{...data,duration:30.5},{...data,duration:"30"},
  ])await owner(path,"POST",invalid,400);
  const mismatch=await editor(path,"POST",data,409,{"X-RL-Language":"en"});
  assert.equal(mismatch.body.code,"calendar_account_changed");
  assert.equal(mismatch.body.error,"Your signed-in account has changed. Reload the page.");
  const team=(await owner("/api/workspaces","POST",{name:"Shared planning"},201)).body.workspace;
  for(const [member,role] of [[editor,"editor"],[viewer,"viewer"]]){
    const invite=(await owner("/api/workspaces/"+team.id+"/invites","POST",{role},201)).body;
    await member("/api/workspaces/accept","POST",{token:invite.token},201);
  }
  const originalCount=await db.prepare("SELECT count(*) AS n FROM busy_intervals").first("n");
  assert.deepEqual((await preview(editor,b,slots)).conflicts,[false,false]);
  assert.deepEqual((await preview(viewer,c,slots)).conflicts,[false,false]);
  await viewer(path,"POST",data,409);
  const response=await owner(path,"POST",{...data,slots:[slots[1],slots[0]]});
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.deepEqual(Object.keys(response.body).sort(),["checkedAt","conflicts"]);
  assert.ok(Number.isFinite(Date.parse(response.body.checkedAt)));
  assert.deepEqual(response.body.conflicts,[false,true]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM busy_intervals").first("n"),originalCount);
  const many=Array.from({length:32},(_,i)=>iso(base+(9*60+i*6)*minute));
  const full=await preview(owner,a,many,5);
  assert.deepEqual(full.conflicts,many.map(v=>Date.parse(v)>=Date.parse(slots[0])&&Date.parse(v)<Date.parse(at(base,11))));
  assert.ok(!JSON.stringify(response.body).includes("Private calendar entry"));
});

test("preview uses the same half-open occupied intervals as confirmed group plans, series, reservations and recurring busy time",async t=>{
  const {db,client,register,busy,preview}=harness(t),owner=client(),guest=client(),other=client();
  const a=await register(owner,"planner"),b=await register(other,"separate-calendar");
  const base=startDay();
  const recurring=await busy(owner,at(base,10),at(base,11),{repeatCount:2});
  const schedule=(await owner("/api/availability")).body.schedule;
  await owner("/api/availability","PUT",{...schedule,timezone:"UTC",weekly:Array.from({length:7},()=>[["08:00","20:00"]])});
  const type=(await owner("/api/appointment-types","POST",{
    title:"Private appointment",description:"",location:"",duration:30,step:15,
    bufferBefore:15,bufferAfter:15,minNotice:0,horizonDays:30,dailyLimit:0,active:true
  },201)).body.type;
  const key="7".repeat(64),booking=(await guest("/api/book/"+type.id,"POST",{
    start:at(base,13,30),name:"Synthetic guest",contact:"guest@example.invalid",note:"",key
  },201)).body.booking;
  const eventBody={title:"Confirmed group",timezone:"UTC",duration:30,slots:[at(base,15),at(base,18)]};
  const poll=(await owner("/api/polls","POST",eventBody,201)).body.poll,pp="/api/polls/"+poll.id;
  await owner(pp+"/finalize","POST",{slotId:poll.slots[0].id,candidateRevision:1});
  const seriesId=(await owner("/api/series","POST",{...eventBody,title:"Confirmed series",sessionCount:2,slots:[at(base,16),at(base,17),at(base,18)]},201)).body.id;
  const sp="/api/series/"+seriesId,series=(await owner(sp)).body.series;
  await owner(sp+"/finalize","POST",{slotIds:series.slots.slice(0,2).map(s=>s.id),revision:series.revision,candidateRevision:1});
  const items=[
    at(base,9,55),at(base,9,56),at(base,10,55),at(base,11),
    at(base,13,10),at(base,13,11),at(base,14,10),at(base,14,15),
    at(base,14,55),at(base,15),at(base,15,30),
    at(base,16),at(base,16,30),at(base,17),at(base,18),
    at(base+7*day,10)
  ];
  const expected=[false,true,true,false,false,true,true,false,false,true,false,true,false,true,false,true];
  assert.deepEqual((await preview(owner,a,items,5)).conflicts,expected);
  assert.deepEqual((await preview(other,b,items,5)).conflicts,items.map(()=>false));
  assert.deepEqual((await preview(owner,a,[at(base,0)],1440)).conflicts,[true]);
  // Real organizer and guest detail routes must agree with a separate
  // planning preview without publishing the owner's private conflicts.
  const details=[];
  for(const table of ["polls","series"]){
    const endpoint="/api/"+table,kind=table==="polls"?"poll":"series";
    const created=(await owner(endpoint,"POST",{title:"Proposed dates",timezone:"UTC",duration:5,
      slots:items,...(kind==="series"?{sessionCount:2}:{})},201)).body;
    const route=endpoint+"/"+(created.id||created.poll.id);
    const view= (await owner(route)).body;
    const expectedIDs=view[kind].slots.filter(s=>expected[items.indexOf(s.start)]).map(s=>s.id);
    assert.deepEqual(view.blockedSlots,expectedIDs);
    assert.equal("blockedSlots" in (await guest(route)).body,false);
    assert.equal("blockedSlots" in (await other(route)).body,false);
    details.push(route);
  }
  // Pick the next actual autumn clock fold in either hemisphere, keeping
  // this fixture inside the same 366-day future bound on every CI date.
  const year=new Date().getUTCFullYear(),folds=[];
  for(const y of [year,year+1])for(const [month,a,b] of [
    [10,"T01:30:00-04:00","T01:30:00-05:00"], // New York
    [3,"T02:30:00+11:00","T02:30:00+10:00"], // Sydney
  ]){
    const date=new Date(Date.UTC(y,month,1));
    date.setUTCDate(date.getUTCDate()+((7-date.getUTCDay())%7));
    const fold=date.toISOString().slice(0,10);
    if(Date.parse(fold+a)>Date.now()+day)folds.push([fold+a,fold+b]);
  }
  const [first,second]=folds.sort((a,b)=>Date.parse(a[0])-Date.parse(b[0]))[0];
  assert.ok(Date.parse(second)-Date.now()<366*day);
  await busy(owner,iso(Date.parse(first)),iso(Date.parse(first)+25*minute));
  assert.deepEqual((await preview(owner,a,[first,second],15)).conflicts,[true,false]);
  // Compare the new materialized query to the exact pre-existing atomic
  // conflict predicate, including a mixed set of durations, boundary times
  // and a second account. The same interval definitions serve both paths.
  const randomized=Array.from({length:30},(_,i)=>({
    start:base+((i*193)%1440)*minute,
    end:base+(((i*193)%1440)+5+((i*71)%120))*minute
  }));
  const rowStart="CAST(json_extract(r.value,'$.start') AS INTEGER)",rowEnd="CAST(json_extract(r.value,'$.end') AS INTEGER)";
  const compare=async(owner)=>{
    const rows=(await db.prepare("SELECT NOT("+ownerConflictFree("u.id",rowStart,rowEnd)+") AS conflict FROM users u CROSS JOIN json_each(?) r WHERE u.id=? ORDER BY CAST(r.key AS INTEGER)").bind(JSON.stringify(randomized),owner).all()).results;
    assert.deepEqual(await previewConflicts(db,owner,randomized),rows.map(r=>Boolean(r.conflict)));
  };
  await compare(a.id);await compare(b.id);
  await owner(pp+"/reopen","POST",{});
  await owner(sp+"/reopen","POST",{});
  await guest("/api/bookings/"+booking.id+"/cancel","POST",{key});
  await owner("/api/busy-blocks/"+recurring.id,"DELETE",{version:recurring.version});
  assert.deepEqual((await preview(owner,a,items,5)).conflicts,items.map(()=>false));
  await compare(a.id);
  for(const route of details)assert.deepEqual((await owner(route)).body.blockedSlots,[]);
});

test("a successful planning preview cannot bypass a later atomic finalization conflict",async t=>{
  const {client,register,busy,preview}=harness(t),owner=client(),a=await register(owner,"same-account");
  const base=startDay(),slots=[at(base,9),at(base,11),at(base,13)];
  const data={title:"A planned event",timezone:"UTC",duration:30,slots};
  const p=(await owner("/api/polls","POST",data,201)).body.poll;
  const sid=(await owner("/api/series","POST",{...data,sessionCount:2},201)).body.id;
  const series=(await owner("/api/series/"+sid)).body.series;
  assert.deepEqual((await preview(owner,a,slots)).conflicts,[false,false,false]);
  await busy(owner,slots[0],at(base,9,30));
  const rejected=await owner("/api/polls/"+p.id+"/finalize","POST",{slotId:p.slots[0].id,candidateRevision:1},409);
  assert.equal(rejected.body.code,"schedule_conflict");
  await owner("/api/series/"+sid+"/finalize","POST",{slotIds:series.slots.slice(0,2).map(s=>s.id),revision:series.revision,candidateRevision:1},409);
  assert.deepEqual((await preview(owner,a,slots)).conflicts,[true,false,false]);
  assert.equal((await owner("/api/polls/"+p.id)).body.poll.status,"open");
  assert.equal((await owner("/api/series/"+sid)).body.series.status,"open");
});

test("the owner preview has a finite authenticated budget and does not block behind an unrelated SQLite write",async t=>{
  const {db,peer,client,register}=harness(t,true),owner=client(),other=client(),a=await register(owner,"limited-owner"),b=await register(other,"unlimited-owner");
  const payload={expectedAccount:a.id,slots:[at(startDay(),10)],duration:30};
  const before=await db.prepare("SELECT count(*) AS n FROM auth_limits").first("n");
  peer.exec("BEGIN IMMEDIATE; UPDATE users SET name='Pending name' WHERE id='"+a.id+"'");
  const started=performance.now();
  const locked=await owner(path,"POST",payload,503);
  assert.equal(locked.body.code,"temporarily_busy");
  assert.equal(locked.headers.get("retry-after"),"1");
  assert.ok(performance.now()-started<4000,"an optional read must not wait for the regular 5-second write timeout");
  assert.equal(await db.prepare("PRAGMA busy_timeout").first("timeout"),5000);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM auth_limits").first("n"),before);
  peer.exec("ROLLBACK");
  const realNow=Date.now,checkedWindow=realNow();
  Date.now=()=>checkedWindow;
  try{
    for(let i=0;i<120;i++){
      const result=await owner(path,"POST",payload);
      assert.deepEqual(result.body.conflicts,[false]);
    }
    const limited=await owner(path,"POST",payload,429);
    assert.equal(limited.body.code,"rate_limited");
    assert.ok(Number(limited.headers.get("retry-after"))>=1);
    assert.deepEqual((await other(path,"POST",{...payload,expectedAccount:b.id})).body.conflicts,[false]);
  }finally{Date.now=realNow;}
});

test("an old planning view cannot submit its private title or change candidates under another signed-in account",async t=>{
  const {db,client,register}=harness(t),owner=client(),editor=client(),a=await register(owner,"original-account"),b=await register(editor,"other-account");
  const base=startDay(),slots=[at(base,10),at(base,11),at(base,13)];
  const team=(await owner("/api/workspaces","POST",{name:"Shared planning"},201)).body.workspace;
  const invite=(await owner("/api/workspaces/"+team.id+"/invites","POST",{role:"editor"},201)).body;
  await editor("/api/workspaces/accept","POST",{token:invite.token},201);
  const data={title:"Private unfinished plan",location:"Private location",timezone:"UTC",duration:30,slots,workspaceId:team.id,expectedAccount:a.id};
  for(const [table,kind,extra] of [["polls","poll",{}],["series","series",{sessionCount:2}]]){
    const endpoint="/api/"+table,body={...data,...extra};
    assert.equal((await editor(endpoint,"POST",body,409)).body.code,"calendar_account_changed");
    await owner(endpoint,"POST",{...body,expectedAccount:"invalid"},400);
    assert.equal(await db.prepare("SELECT count(*) AS n FROM "+table).first("n"),0);
    const created=(await owner(endpoint,"POST",body,201)).body;
    const id=kind==="poll"?created.poll.id:created.id,ep=endpoint+"/"+id;
    const original=(await owner(ep)).body[kind];
    const proposed={revision:original.candidateRevision,add:[at(base,15)],remove:[],expectedAccount:a.id};
    // The secondary editor does have current authorization to manage this
    // workspace. An old view identifying the original account must not act.
    assert.equal((await editor(ep+"/candidates","PUT",proposed,409)).body.code,"calendar_account_changed");
    assert.deepEqual((await owner(ep)).body[kind].slots,original.slots);
    await editor(ep+"/candidates","PUT",{...proposed,expectedAccount:b.id});
    assert.equal((await owner(ep)).body[kind].slots.length,4);
  }
});

test("optional preview reclaims expired limits and sessions without waiting behind cleanup contention",async t=>{
  const {db,peer,client,register}=harness(t,true),owner=client(),a=await register(owner,"cleanup-owner");
  const payload={expectedAccount:a.id,slots:[at(startDay(),10)],duration:30};
  const bucket="expired-preview-fixture",token="e".repeat(64),session="f".repeat(32);
  const seed=async()=>{
    const expired=Math.floor(Date.now()/1000)-10;
    await db.prepare("INSERT INTO auth_limits(bucket,count,expires_at) VALUES(?,1,?)").bind(bucket,expired).run();
    await db.prepare("INSERT INTO auth_sessions(token_hash,user_id,version,expires_at,session_id) VALUES(?,?,1,?,?)").bind(token,a.id,expired,session).run();
  };
  const present=async()=>[
    Boolean(await db.prepare("SELECT 1 AS n FROM auth_limits WHERE bucket=?").bind(bucket).first("n")),
    Boolean(await db.prepare("SELECT 1 AS n FROM auth_sessions WHERE token_hash=?").bind(token).first("n"))
  ];
  const cutoff=Math.floor(Date.now()/1000);
  const charged=()=>db.prepare("SELECT COALESCE(sum(count),0) AS n FROM auth_limits WHERE expires_at>?").bind(cutoff).first("n");
  const prepare=db.prepare,batch=db.batch,random=crypto.getRandomValues;
  let held=false;
  await seed();
  try{
    // Force the low-probability cleanup branch without changing IDs or keys.
    crypto.getRandomValues=function(array){
      if(array.byteLength===1){array[0]=0;return array;}
      return random.call(this,array);
    };
    db.prepare=function(sql){
      if(!held&&sql.startsWith("DELETE FROM auth_limits WHERE bucket IN")){
        // Both rate-limit writes have already committed; contend only with
        // the optional cleanup. A committed snapshot read is still possible.
        peer.exec("BEGIN IMMEDIATE");held=true;
      }
      return prepare(sql);
    };
    const before=await charged(),started=performance.now();
    assert.deepEqual((await owner(path,"POST",payload)).body.conflicts,[false]);
    assert.ok(held,"the cleanup branch must actually encounter a SQLite writer");
    assert.ok(performance.now()-started<4000,"optional cleanup must not wait for the five-second SQLite busy timeout");
    assert.deepEqual(await present(),[true,true]);
    assert.equal(await charged(),before+2,"both strict budgets were charged before optional cleanup");
    assert.equal(await prepare("PRAGMA busy_timeout").first("timeout"),5000);
    peer.exec("ROLLBACK");held=false;db.prepare=prepare;
    assert.deepEqual((await owner(path,"POST",payload)).body.conflicts,[false]);
    assert.deepEqual(await present(),[false,false]);

    // Simulate the hosted statement interface (no local tryRun method):
    // preserve normal batch cleanup and both budget charges.
    await seed();let batches=0;
    db.prepare=function(sql){
      const statement=prepare(sql);
      return {...statement,tryRun:undefined,bind(...args){
        const bound=statement.bind(...args);return {...bound,tryRun:undefined};
      }};
    };
    db.batch=function(statements){batches++;return batch(statements);};
    assert.deepEqual((await owner(path,"POST",payload)).body.conflicts,[false]);
    assert.equal(batches,1);
    assert.deepEqual(await present(),[false,false]);
  }finally{
    if(held)peer.exec("ROLLBACK");
    db.prepare=prepare;db.batch=batch;delete crypto.getRandomValues;
  }
});

import {modernBallotBody} from "./modern-response.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../server/database.mjs";
import { migrationFiles, migrationSource } from "../server/schema.mjs";
import { createWorker } from "../src/worker.mjs";

const origin="https://candidates.example.invalid",password="Local scheduling fixture 2039!",DAY=86400000;
const iso=t=>new Date(t).toISOString(),start=(i=0)=>iso(Date.now()+7*DAY+i*3600000);
const eventBody=(slots,extra={})=>({title:"Planning session",description:"",location:"",duration:30,timezone:"UTC",slots,...extra});
const payload=(event,choice="yes",extra={})=>({candidateRevision:event.candidateRevision,name:"Synthetic respondent",choices:Object.fromEntries(event.slots.map(s=>[s.id,choice])),...extra});
function harness(t){
  const db=openDatabase(),app=createWorker(async()=>null);
  t.after(()=>db.close());
  let i=0;
  const client=()=>{
    const cookies=new Map(),ip="192.0.2."+(++i);
    return async function send(path,method="GET",body,status=200,database=db){
  body=await modernBallotBody(path,method,body,async event=>(await send(event,"GET",undefined,200,db)).data);
      const r=await app.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",cookie:[...cookies].map(([k,v])=>k+"="+v).join("; ")},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:database,CLIENT_IP:ip});
      for(const header of r.headers.getSetCookie()){
        const pair=header.split(";")[0],at=pair.indexOf("=");cookies.set(pair.slice(0,at),pair.slice(at+1));
      }
      const text=await r.text(),data=r.headers.get("content-type")?.includes("json")?JSON.parse(text):text;
      if(status!==null)assert.equal(r.status,status,`${method} ${path}: ${text}`);
      return {status:r.status,data};
    };
  };
  const sign=(c,name)=>c("/api/auth/register","POST",{email:name+"@example.invalid",name,password},201);
  const create=async(c,slots,extra={})=>{
    const event=(await c("/api/polls","POST",eventBody(slots,extra),201)).data.poll;
    return {event,path:"/api/polls/"+event.id};
  };
  return {db,client,sign,create};
}
// Interpose another legitimate application request at a statement boundary.
// Assertions cover the real database write, not a mocked authorization result.
function interpose(db,pattern,method,action,timing="before"){
  let calls=0;
  function wrap(sql,stmt){
    return {...stmt,bind:(...args)=>wrap(sql,stmt.bind(...args)),[method]:async()=>{
      const match=pattern.test(sql)&&calls===0;
      if(match&&timing==="before"){calls++;await action();}
      const result=await stmt[method]();
      if(match&&timing==="after"){calls++;await action();}
      return result;
    }};
  }
  return {...db,prepare:sql=>wrap(sql,db.prepare(sql))};
}
test("adding and withdrawing live candidates preserves existing and historical replies without inventing votes",async t=>{
  const {db,client,sign,create}=harness(t),host=client(),guest=client(),other=client();
  await sign(host,"host");await sign(other,"other");
  const {event,path}=await create(host,[start(0),start(1),start(2)]);
  assert.equal(event.candidateRevision,1);assert.equal(event.completeResponseCount,0);
  await host(path+"/candidates","PUT",null,400);
  await host(path+"/candidates","PUT",[],400);
  await host(path+"/candidates","PUT",{revision:1,add:[],remove:[]});
  await guest(path);
  const original=payload(event,"no");original.choices[event.slots[0].id]="maybe";
  await guest(path+"/ballot","PUT",{...original,responseId:null});
  original.responseId=(await guest(path)).data.mine.id;
  const person=(await host(path)).data.people[0];await host(path+"/people/"+person.id,"PUT",{required:true});
  const withdraw=event.slots[2].id,newStart=start(3);
  const updated=(await host(path+"/candidates","PUT",{revision:1,add:[newStart],remove:[withdraw]})).data;
  assert.equal(updated.candidateRevision,2);assert.equal(updated.withdrawnSlots[0].id,withdraw);
  assert.ok(updated.withdrawnSlots[0].withdrawnAt);
  const detail=(await host(path)).data,p=detail.poll,newSlot=p.slots.find(s=>s.start===newStart);
  assert.ok(newSlot.addedAt);assert.notEqual(newSlot.id,withdraw);
  const oldManager=await host(path+"/finalize","POST",{slotId:p.slots[0].id},409);
  assert.equal(oldManager.data.code,"candidates_changed");
  assert.equal(p.responseCount,1);assert.equal(p.completeResponseCount,0);assert.equal(p.pendingResponseCount,1);
  assert.deepEqual(detail.ranking.at(-1),{slotId:newSlot.id,yes:0,maybe:0,no:0,unanswered:1,requiredNo:0,requiredMaybe:0,requiredUnanswered:1});
  assert.equal(detail.ranking[0].slotId,event.slots[0].id);
  const stored=()=>db.prepare("SELECT choices FROM ballots WHERE poll_id=?").bind(event.id).first();
  assert.equal(JSON.parse((await stored()).choices)[withdraw],"no");
  const visitor=(await guest(path)).data;
  assert.equal(visitor.poll.candidateRevision,2);
  assert.ok(!Object.hasOwn(visitor.poll,"withdrawnSlots"));
  assert.ok(!Object.hasOwn(visitor.mine.choices,withdraw));
  assert.ok(!Object.hasOwn(visitor.mine.choices,newSlot.id));
  await guest(path+"/candidates","PUT",{revision:2,add:[],remove:[]},401);
  await other(path+"/candidates","PUT",{revision:2,add:[],remove:[]},403);
  const stale=await guest(path+"/ballot","PUT",original,409);assert.equal(stale.data.code,"candidates_changed");
  const legacy=await guest(path+"/ballot","PUT",{name:original.name,choices:original.choices,responseId:original.responseId},409);assert.equal(legacy.data.code,"candidates_changed");
  const incomplete=payload(p);delete incomplete.choices[newSlot.id];
  await guest(path+"/ballot","PUT",incomplete,400);
  await guest(path+"/ballot","PUT",payload(p));
  const after=(await host(path)).data;assert.equal(after.poll.completeResponseCount,1);assert.equal(after.poll.pendingResponseCount,0);
  assert.equal(JSON.parse((await stored()).choices)[withdraw],"no");
  const newValue=JSON.parse((await stored()).choices)[newSlot.id];assert.equal(newValue,"yes");
  const oldTime=event.slots[2].start;
  const restored=(await host(path+"/candidates","PUT",{revision:2,add:[oldTime],remove:[]})).data;
  const again=restored.slots.find(s=>s.start===oldTime);
  assert.notEqual(again.id,withdraw);assert.ok(!Object.hasOwn((await guest(path)).data.mine.choices,again.id));
  assert.equal((await host(path+"/finalize","POST",{slotId:withdraw,candidateRevision:3},409)).data.code,"candidates_changed");
  assert.equal((await host(path+"/candidates","PUT",{revision:2,add:[],remove:[]},409)).data.code,"candidates_changed");
});
test("old page votes and finalization cannot commit after a concurrent candidate revision",async t=>{
  const {db,client,sign,create}=harness(t),host=client(),guest=client(),newGuest=client();
  await sign(host,"host");const {event,path}=await create(host,[start(0),start(1),start(2)]);
  await guest(path);await guest(path+"/ballot","PUT",payload(event,"maybe",{responseId:null}));await newGuest(path);
  const oldIdentity=(await guest(path)).data.mine.id;
  const beforeEdit=interpose(db,/UPDATE ballots SET name=/,"run",()=>host(path+"/candidates","PUT",{revision:1,add:[start(3)],remove:[]}));
  assert.equal((await guest(path+"/ballot","PUT",payload(event,"yes",{responseId:oldIdentity}),409,beforeEdit)).data.code,"candidates_changed");
  assert.equal((await guest(path)).data.mine.choices[event.slots[0].id],"maybe");
  const v2=(await host(path)).data.poll;
  const beforeInsert=interpose(db,/INSERT INTO ballots\(id,poll_id,editor_key,name,choices\)/,"run",()=>host(path+"/candidates","PUT",{revision:2,add:[start(4)],remove:[]}));
  assert.equal((await newGuest(path+"/ballot","PUT",payload(v2,"yes",{responseId:null}),409,beforeInsert)).data.code,"candidates_changed");
  assert.equal((await newGuest(path)).data.mine,null);
  const beforeFinalize=interpose(db,/UPDATE polls SET status='final'/,"run",()=>host(path+"/candidates","PUT",{revision:3,add:[],remove:[event.slots[0].id]}));
  const rejected=await host(path+"/finalize","POST",{slotId:event.slots[0].id,candidateRevision:3},409,beforeFinalize);
  assert.equal(rejected.data.code,"candidates_changed");
  const v4=(await host(path)).data.poll;assert.equal(v4.status,"open");assert.equal(v4.finalSlotId,null);
  const different=v4.slots[0].id;
  const beforeChange=interpose(db,/UPDATE polls SET slots=\?,withdrawn_slots=/,"first",()=>host(path+"/finalize","POST",{slotId:different,candidateRevision:4}));
  assert.equal((await host(path+"/candidates","PUT",{revision:4,add:[],remove:[different]},409,beforeChange)).data.code,"candidates_changed");
  const final=(await host(path)).data.poll;assert.equal(final.finalSlotId,different);assert.equal(final.status,"final");assert.ok(final.slots.some(s=>s.id===different));
  const ics=(await guest(path+"/calendar.ics")).data;assert.match(ics,/BEGIN:VEVENT/);
  await host(path+"/candidates","PUT",{revision:4,add:[start(5)],remove:[]},409);
});
test("detail response uses the candidate and response snapshot, not a stale preliminary row",async t=>{
  const {db,client,sign,create}=harness(t),host=client(),guest=client();
  await sign(host,"host");const {event,path}=await create(host,[start(0),start(1)]);
  const wrapped=interpose(db,/SELECT \* FROM polls WHERE id=\?/,"first",()=>host(path+"/candidates","PUT",{revision:1,add:[start(3)],remove:[]}),"after");
  const result=(await guest(path,"GET",undefined,200,wrapped)).data;
  assert.equal(result.poll.candidateRevision,2);assert.equal(result.poll.slots.length,3);assert.equal(result.ranking.length,3);
});
test("full candidate replacement, history capacity, expired/paused/deadline and archive semantics",async t=>{
  const {db,client,sign,create}=harness(t),host=client(),guest=client();
  await sign(host,"host");
  const slots=Array.from({length:32},(_,i)=>start(i)),{event,path}=await create(host,slots);
  await host(path+"/candidates","PUT",{revision:1,add:[start(40)],remove:[]},400);
  const changed=(await host(path+"/candidates","PUT",{revision:1,add:[start(40)],remove:[event.slots[0].id]})).data;
  assert.equal(changed.slots.length,32);assert.equal(changed.withdrawnSlots.length,1);
  await host(path+"/candidates","PUT",{revision:2,add:[changed.slots[0].start],remove:[changed.slots[1].id]},400);
  await host(path+"/candidates","PUT",{revision:2,add:[iso(Date.now()-DAY)],remove:[]},400);
  // Saturated, valid historical data still permits reads, but never silently evicts old candidates.
  const history=Array.from({length:256},(_,i)=>({id:(i+1000).toString(16).padStart(16,"0"),start:iso(Date.now()+10*DAY+i*DAY),withdrawnAt:iso(Date.now())}));
  await db.prepare("UPDATE polls SET withdrawn_slots=? WHERE id=?").bind(JSON.stringify(history),event.id).run();
  const blocked=await host(path+"/candidates","PUT",{revision:2,add:[start(42)],remove:[changed.slots[0].id]},409);
  assert.equal(blocked.data.code,"candidate_history_limit");assert.equal((await host(path)).data.poll.withdrawnSlots.length,256);
  const other=await create(host,[start(50),start(51)]);
  const past=other.event.slots.map((s,i)=>({...s,start:iso(Date.now()-2*DAY+i*DAY)}));
  await db.prepare("UPDATE polls SET slots=? WHERE id=?").bind(JSON.stringify(past),other.event.id).run();
  assert.equal((await guest(other.path)).data.poll.replyClosedReason,"expired");
  assert.equal((await host(other.path+"/candidates","PUT",{revision:1,add:[start(53)],remove:[past[0].id]},400)).data.code,"past_time");
  await host(other.path+"/candidates","PUT",{revision:1,add:[start(53)],remove:[]});
  const evolved=(await host(other.path)).data.poll;assert.equal(evolved.repliesPaused,true);assert.equal(evolved.repliesOpen,false);
  await guest(other.path+"/ballot","PUT",payload(evolved),409);
  await host(other.path+"/lifecycle","PUT",{revision:evolved.lifecycleRevision,replyDeadline:null,paused:false,archived:true});
  await host(other.path+"/candidates","PUT",{revision:2,add:[start(54)],remove:[]});
  const archived=(await host(other.path)).data.poll;assert.equal(archived.archived,true);assert.equal(archived.repliesOpen,true);
  const deadline=start(61),cutoff=await create(host,[start(62),start(63)],{replyDeadline:deadline});
  assert.equal((await host(cutoff.path+"/candidates","PUT",{revision:1,add:[start(60)],remove:[]},400)).data.code,"invalid_deadline");
  await db.prepare("UPDATE polls SET reply_deadline=? WHERE id=?").bind(iso(Date.now()-DAY),cutoff.event.id).run();
  await host(cutoff.path+"/candidates","PUT",{revision:1,add:[start(64)],remove:[]});
  assert.equal((await host(cutoff.path)).data.poll.replyClosedReason,"deadline");
});
test("workspace editors can adjust candidates; a concurrent downgrade blocks the write",async t=>{
  const {db,client,sign,create}=harness(t),owner=client(),editor=client();
  await sign(owner,"owner");const member=(await sign(editor,"editor")).data.user;
  const team=(await owner("/api/workspaces","POST",{name:"Scheduling team"},201)).data.workspace;
  const space="/api/workspaces/"+team.id;
  const invitation=(await owner(space+"/invites","POST",{role:"editor"},201)).data.token;
  await editor("/api/workspaces/accept","POST",{token:invitation},201);
  const {path}=await create(owner,[start(0),start(1)],{workspaceId:team.id});
  await editor(path+"/candidates","PUT",{revision:1,add:[start(2)],remove:[]});
  const wrapped=interpose(db,/UPDATE polls SET slots=\?,withdrawn_slots=/,"first",()=>owner(space+"/members/"+member.id,"PUT",{role:"viewer"}));
  await editor(path+"/candidates","PUT",{revision:2,add:[start(3)],remove:[]},403,wrapped);
  const view=(await editor(path)).data;assert.equal(view.poll.candidateRevision,2);assert.equal(view.isOwner,false);assert.ok(!("withdrawnSlots" in view.poll));
});
test("health explicitly checks candidate revision and history schema",async()=>{
  const sqlite=new DatabaseSync(":memory:");
  try{
    sqlite.exec("PRAGMA foreign_keys=ON;");
    const files=migrationFiles();
    for(const file of files.filter(x=>!x.startsWith("0011_")))sqlite.exec(migrationSource(file));
    const db={prepare:sql=>({first:async()=>sqlite.prepare(sql).get()})};
    const app=createWorker(async()=>null),call=()=>app.fetch(new Request(origin+"/healthz"),{DB:db});
    assert.equal((await call()).status,503);
    sqlite.exec(migrationSource(files.find(x=>x.startsWith("0011_"))));
    assert.equal((await call()).status,200);
  }finally{sqlite.close();}
});

test("elapsed candidate times are read-only; only future alternatives need a response",async t=>{
  const {db,client,sign,create}=harness(t),host=client(),guest=client(),newGuest=client();
  await sign(host,"host");const {event,path}=await create(host,[start(0),start(1),start(2),start(3)]);
  await guest(path);await guest(path+"/ballot","PUT",payload(event,"yes"));
  const removed=event.slots[3].id,oldPast=event.slots[0].id;
  const edit=(await host(path+"/candidates","PUT",{revision:1,add:[start(-1)],remove:[removed]})).data;
  const added=edit.slots.find(s=>s.addedAt).id;
  const shifted=edit.slots.map(s=>[oldPast,added].includes(s.id)?{...s,start:iso(Date.now()-DAY-(s.id===added?0:3600000))}:s);
  await db.prepare("UPDATE polls SET slots=? WHERE id=?").bind(JSON.stringify(shifted),event.id).run();
  const detail=(await guest(path)).data,e=detail.poll;
  assert.equal(e.repliesOpen,true);assert.equal(e.completeResponseCount,1);assert.equal(e.pendingResponseCount,0);
  assert.deepEqual(e.respondableSlotIds,event.slots.slice(1,3).map(s=>s.id));
  // The historical projection preserves the respondent's own earlier past answer,
  // but does not expose a withdrawn vote or synthesize an answer to a past new option.
  assert.equal(detail.mine.choices[oldPast],"yes");assert.ok(!Object.hasOwn(detail.mine.choices,added));assert.ok(!Object.hasOwn(detail.mine.choices,removed));
  const future=Object.fromEntries(e.respondableSlotIds.map(id=>[id,"maybe"]));
  await guest(path+"/ballot","PUT",{candidateRevision:2,name:"Guest",choices:future});
  await guest(path+"/ballot","PUT",{name:"Guest",choices:{...future,[oldPast]:"no",[added]:"no"}});
  const pastIncluded=await guest(path+"/ballot","PUT",{candidateRevision:2,name:"Guest",choices:{...future,[oldPast]:"no",[added]:"no"}},409);
  assert.equal(pastIncluded.data.code,"candidates_changed");
  const absent={...future};delete absent[e.respondableSlotIds[0]];
  await guest(path+"/ballot","PUT",{candidateRevision:2,name:"Guest",choices:absent},400);
  await newGuest(path);await newGuest(path+"/ballot","PUT",{candidateRevision:2,name:"New guest",choices:future});
  const next=(await guest(path)).data,others=(await host(path)).data;
  assert.equal(next.mine.choices[oldPast],"yes");assert.ok(!Object.hasOwn(next.mine.choices,added));
  assert.equal(others.poll.completeResponseCount,2);assert.equal(others.poll.pendingResponseCount,0);
  assert.equal(others.ranking.find(r=>r.slotId===oldPast).yes,1);assert.equal(others.ranking.find(r=>r.slotId===added).unanswered,2);
  const raw=await db.prepare("SELECT choices FROM ballots WHERE id=?").bind(next.mine.id).first();
  assert.equal(JSON.parse(raw.choices)[removed],"yes");
});

test("a start time passing between ballot validation and commit rejects both old and new responses",async t=>{
  const {db,client,sign,create}=harness(t),host=client(),guest=client(),fresh=client();
  await sign(host,"host");const {event,path}=await create(host,[start(0),start(1),start(2)]);
  await guest(path);await guest(path+"/ballot","PUT",payload(event,"yes",{responseId:null}));
  const oldIdentity=(await guest(path)).data.mine.id;
  const shift=async(id,to)=>{
    const row=await db.prepare("SELECT slots FROM polls WHERE id=?").bind(event.id).first();
    const slots=JSON.parse(row.slots).map(s=>s.id===id?{...s,start:iso(to)}:s);
    await db.prepare("UPDATE polls SET slots=? WHERE id=?").bind(JSON.stringify(slots),event.id).run();
  };
  const waitUntil=at=>new Promise(resolve=>setTimeout(resolve,Math.max(0,at-Date.now()+30)));
  // The fixture moves only the selected candidate to a near-future moment,
  // then the legitimate request is held at the database write until it actually passes.
  const first=Date.now()+1800;
  await shift(event.slots[0].id,first);
  const delayedUpdate=interpose(db,/UPDATE ballots SET name=/,"run",()=>waitUntil(first));
  assert.equal((await guest(path+"/ballot","PUT",payload(event,"no",{responseId:oldIdentity}),409,delayedUpdate)).data.code,"candidates_changed");
  const after=(await guest(path)).data;assert.equal(after.mine.choices[event.slots[0].id],"yes");assert.equal(after.poll.candidateRevision,1);
  await fresh(path);
  const second=Date.now()+1800;
  await shift(event.slots[1].id,second);
  const options=(await fresh(path)).data.poll;
  const planned={candidateRevision:1,responseId:null,name:"New guest",choices:Object.fromEntries(options.respondableSlotIds.map(id=>[id,"yes"]))};
  const delayedInsert=interpose(db,/INSERT INTO ballots\(id,poll_id,editor_key,name,choices\)/,"run",()=>waitUntil(second));
  assert.equal((await fresh(path+"/ballot","PUT",planned,409,delayedInsert)).data.code,"candidates_changed");
  const newest=(await fresh(path)).data;assert.equal(newest.mine,null);assert.equal(newest.poll.responseCount,1);assert.equal(newest.poll.candidateRevision,1);
});

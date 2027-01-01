import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {appointmentCreationId,newAppointmentCreationKey,matchesAppointmentCreationKey} from "../public/appointment-creation-key.js";

const base={title:"Consultation",description:"Notes",location:"Library",duration:30,step:15,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true};
async function service(t){
  const dir=await mkdtemp(join(tmpdir(),"rl-type-replay-")),database=join(dir,"fixture.sqlite");
  const cp=spawn(process.execPath,["server/start.mjs"],{cwd:new URL("../",import.meta.url),env:{...process.env,HOST:"127.0.0.1",PORT:"0",DATABASE_PATH:database,PUBLIC_ORIGIN:""},stdio:["ignore","pipe","pipe"]});
  t.after(async()=>{if(cp.exitCode===null){cp.kill("SIGTERM");await once(cp,"exit");}await rm(dir,{recursive:true,force:true});});
  let log="";cp.stderr.on("data",d=>log+=d);
  const port=await Promise.race([once(cp.stdout,"data").then(([d])=>+String(d).match(/:(\d+)\s*$/)?.[1]),once(cp,"exit").then(()=>{throw Error(log);})]);
  assert.ok(port);const origin="http://127.0.0.1:"+port;
  async function client(name){
    const cookies=new Map();let owner=null;
    const send=async(path="/api/appointment-types",method="GET",body,status=200,expected=owner)=>{
      const r=await fetch(origin+path,{method,headers:{Origin:origin,"Content-Type":"application/json",cookie:[...cookies].map(([k,v])=>k+"="+v).join("; "),...(expected?{"X-RL-Context":"1","X-RL-Expected-Account":expected}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
      for(const h of r.headers.getSetCookie()){const m=h.match(/^([^=]+)=([^;]*)/);if(m)cookies.set(m[1],m[2]);}
      const data=await r.json();if(status!==null)assert.equal(r.status,status,path+" "+method+" "+JSON.stringify(data));
      return {status:r.status,data};
    };
    if(name)owner=(await send("/api/auth/register","POST",{name,email:name+"@example.test",password:"Garden Lantern Forest 2028!"},201,null)).data.user.id;
    return {send,owner};
  }
  return {client,database,origin,log:()=>log};
}
const post=(c,data,status=201)=>c.send("/api/appointment-types","POST",data,status);
const list=async c=>(await c.send()).data.types;
const schedule=async c=>(await c.send("/api/availability")).data.schedule;
const keyed=async data=>({...data,creationKey:await newAppointmentCreationKey(data)});

test("actual HTTP: optional bound key supports same-owner concurrent replay, canonical values, first zone, changed parameters, other-owner isolation, and collisions",async t=>{
  const s=await service(t),a=await s.client("alpha"),b=await s.client("bravo"),visitor=await s.client();
  assert.equal((await schedule(a)).version,0);
  const raw={...base,title:" Cafe\u0301 ",description:" Line 1\r\nLine 2 ",location:undefined,timezone:"Asia/Shanghai"};
  const request=await keyed(raw),token=request.creationKey;
  assert.match(token,/^[0-9a-f]{128}$/);assert(await matchesAppointmentCreationKey(token,{...raw,title:"Café",description:"Line 1\nLine 2",location:""}));
  const responses=await Promise.all(Array.from({length:12},()=>post(a,request,null)));
  assert.equal(responses.filter(x=>x.status===201).length,1);
  assert.equal(responses.filter(x=>x.status===200&&x.data.replayed).length,11);
  const original=responses[0].data.type,expected=await appointmentCreationId(a.owner,token);
  assert.equal(original.id,expected);assert.equal(new Set(responses.map(x=>x.data.type.id)).size,1);
  assert.equal(original.title,"Café");assert.equal(original.description,"Line 1\nLine 2");assert.equal(original.location,"");
  const firstSchedule=await schedule(a);assert.equal(firstSchedule.timezone,"Asia/Shanghai");assert.equal((await list(a)).length,1);
  for(const changed of [{title:"Different"},{duration:45},{active:false},{timezone:"UTC"},{timezone:undefined}]){
    const reply=await post(a,{...request,...changed},409);assert.equal(reply.data.code,"appointment_creation_mismatch");
  }
  const replay=await post(a,{...request,title:"Café",description:"Line 1\nLine 2",location:""},200);
  assert.deepEqual(replay.data.type,original);assert.deepEqual(await schedule(a),firstSchedule);
  assert.equal((await post(a,{...base,creationKey:"invalid"},400)).data.code,"validation");
  assert.equal((await post(a,{...base,creationKey:"f".repeat(128)},409)).data.code,"appointment_creation_mismatch");
  assert.equal((await visitor.send("/api/appointment-types","POST",request,401,null)).status,401);
  const other=await post(b,request);assert.notEqual(other.data.type.id,original.id);assert.equal(other.data.type.id,await appointmentCreationId(b.owner,token));
  await b.send("/api/appointment-types/"+original.id,"GET",undefined,404);
  const wrong=await b.send("/api/appointment-types","POST",request,409,a.owner);
  assert.equal(wrong.data.code,"account_context_changed");assert.equal((await list(a)).length,1);assert.equal((await list(b)).length,1);
  // Inject one deliberately impossible cryptographic-ID collision to prove
  // that even such an existing foreign row is neither returned nor changed.
  const collision=await keyed({...base,title:"Collision attempt"}),collisionId=await appointmentCreationId(a.owner,collision.creationKey);
  const db=new DatabaseSync(s.database);
  db.prepare("INSERT INTO appointment_types(id,owner_id,title,description,location,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(collisionId,b.owner,"Foreign confidential example","Notes","Library",30,15,0,0,0,30,0,1,new Date().toISOString());db.close();
  const rejected=await post(a,collision,409);
  assert.equal(rejected.data.code,"appointment_creation_conflict");assert(!JSON.stringify(rejected.data).includes("Foreign confidential"));
  assert.equal((await list(a)).length,1);assert.equal((await b.send("/api/appointment-types/"+collisionId)).data.type.title,"Foreign confidential example");
  // Edited—even to the same values—and archived records must not be
  // replayed as a newly created link. Their original ID remains reserved.
  const edited=(await a.send("/api/appointment-types/"+original.id,"PUT",{...raw,title:"Edited",version:1})).data.type;
  assert.equal(edited.version,2);assert.equal((await post(a,request,409)).data.code,"appointment_creation_conflict");
  await a.send("/api/appointment-types/"+original.id,"DELETE",{});assert.equal((await post(a,request,409)).data.code,"appointment_creation_conflict");
  assert.equal((await list(a)).length,0);assert.deepEqual(await schedule(a),firstSchedule);
  // Unkeyed older clients retain their behavior even with identical payloads.
  const old1=await post(a,base),old2=await post(a,base);assert.notEqual(old1.data.type.id,old2.data.type.id);
  assert(!("replayed" in old1.data));
  assert(!s.log().includes(token));
  const inspect=new DatabaseSync(s.database,{readOnly:true});
  const tables=inspect.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  for(const {name} of tables){
    const quoted='"'+name.replaceAll('"','""')+'"';
    const stored=JSON.stringify(inspect.prepare("SELECT * FROM "+quoted).all());
    assert(!stored.includes(token)&&!stored.includes(collision.creationKey),name+" stores a raw creation key");
  }
  inspect.close();
});

test("actual HTTP: replay still succeeds at 100 active types, archive race never recreates the prior operation, and explicit new key is a distinct request",async t=>{
  const s=await service(t),a=await s.client("capacity");
  const request=await keyed(base),initial=(await post(a,request)).data.type;
  for(let i=1;i<100;i++)await post(a,{...base,title:"Session "+i});
  assert.equal((await list(a)).length,100);
  const replay=await post(a,request,200);assert.equal(replay.data.type.id,initial.id);assert.equal(replay.data.replayed,true);
  const fresh=await keyed(base);assert.notEqual(fresh.creationKey,request.creationKey);
  assert.equal((await post(a,fresh,409)).data.code,"capacity");
  const race=await Promise.all([post(a,request,null),a.send("/api/appointment-types/"+initial.id,"DELETE",{})]);
  assert.ok([200,409].includes(race[0].status));assert.equal((await list(a)).length,99);
  assert.equal((await post(a,request,409)).data.code,"appointment_creation_conflict");
  const different=await post(a,fresh);assert.notEqual(different.data.type.id,initial.id);assert.equal((await list(a)).length,100);
});

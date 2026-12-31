import test from "node:test";
import assert from "node:assert/strict";
import {openDatabase} from "../server/database.mjs";
import {createWorker} from "../src/worker.mjs";

const origin="https://invitation-calendar.example.invalid";
function setup(t){
  const db=openDatabase(":memory:"),worker=createWorker(async()=>null);t.after(()=>db.close());
  function browser(){
    const jar=new Map();
    return async(path,method="GET",body,headers={})=>{
      const res=await worker.fetch(new Request(origin+path,{method,headers:{
        origin,"content-type":"application/json",cookie:[...jar].map(it=>it.join("=")).join("; "),...headers
      },...(body?{body:JSON.stringify(body)}:{})}),{DB:db,CLIENT_IP:"192.0.2.149"});
      for(const h of res.headers.getSetCookie()){const s=h.split(";")[0],p=s.indexOf("=");jar.set(s.slice(0,p),s.slice(p+1));}
      return {status:res.status,body:await res.json(),headers:res.headers};
    };
  }
  async function user(name){
    const api=browser();
    const response=await api("/api/auth/register","POST",{name,email:name+"@example.invalid",password:"Raspberry Golden Apricot 455#"});
    assert.equal(response.status,201);const id=response.body.user.id;
    return {api,id,headers:{"X-RL-Expected-Account":id,"X-RL-Context":"1"}};
  }
  return {db,browser,user};
}
for(const kind of ["polls","series"]){
 test(kind+": only the requesting account's current commitments appear, separately from its anonymous vote",async t=>{
  const {db,browser,user}=setup(t),host=await user("host"),person=await user("person"),other=await user("other");
  const visitor=browser(),base=Math.floor(Date.now()/60000)*60000+15*86400000;
  const at=m=>new Date(base+m*60000).toISOString(),starts=[at(0),at(60),at(120)];
  async function busy(c,start,end){ const r=await c.api("/api/busy-blocks","POST",{title:"Private details unique to "+c.id,timezone:"UTC",start,end,repeatWeeks:1,repeatCount:1});assert.equal(r.status,201,JSON.stringify(r.body));}
  await busy(person,at(-15),at(15));await busy(host,at(60),at(70));await busy(other,at(150),at(160));
  const make=await host.api("/api/"+kind,"POST",{title:"Meet for tea",timezone:"UTC",duration:30,slots:starts,...(kind==="series"?{sessionCount:2}:{})});
  assert.equal(make.status,201,JSON.stringify(make.body));const id=make.body.id||make.body.poll.id;
  const view="/api/"+kind+"/"+id,event=(await visitor(view)).body[kind==="polls"?"poll":"series"];
  const path="/api/calendar/invitations/"+kind+"/"+id+"?revision=1";
  const call=(actor,extra="")=>actor.api(path+extra,"GET",undefined,actor.headers);
  for(const [actor,want] of [[person,[true,false,false]],[other,[false,false,false]],[host,[false,true,false]]]){
    const r=await call(actor);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.headers.get("cache-control"),"no-store");
    assert.equal(r.headers.getSetCookie().length,0);
    assert.deepEqual(Object.keys(r.body).sort(),["checkedAt","revision","slots"]);
    assert.deepEqual(r.body.slots,event.slots.map((s,i)=>({id:s.id,overlap:want[i]})));
  }
  assert.equal((await visitor(path)).status,401);
  assert.equal((await person.api(path)).status,403);
  assert.equal((await person.api(path,"GET",undefined,other.headers)).status,409);
  assert.equal((await person.api(path,"GET",undefined,{"X-RL-Context":"1","X-RL-Expected-Account":"visitor"})).status,403);
  assert.equal((await call(person,"&account="+host.id)).status,400);
  assert.equal((await person.api(path,"POST",{},person.headers)).status,405);
  assert.equal((await person.api(path,"GET",undefined,{...person.headers,origin:"https://other.example.invalid"})).status,403);
  const voteTable=kind==="polls"?"ballots":"series_ballots";const count=()=>db.prepare("SELECT count(*) as n FROM "+voteTable).first("n");
  assert.equal(await count(),0);
  const choices=Object.fromEntries(event.slots.map((s,i)=>[s.id,i===0?"yes":"maybe"]));
  const visitorHeaders={"X-RL-Context":"1","X-RL-Expected-Account":"visitor"};
  await person.api(view,"GET",undefined,visitorHeaders);
  const ballot=await person.api(view+"/ballot","PUT",{name:"Anonymous attendee",choices,candidateRevision:1,responseId:null},visitorHeaders);
  assert.ok(ballot.status<300,JSON.stringify(ballot.body));
  assert.equal(await count(),1);await call(person);
  assert.deepEqual((await person.api(view)).body.mine.choices,choices);assert.equal((await other.api(view)).body.mine,null);
  await db.prepare("UPDATE "+kind+" SET candidate_revision=2 WHERE id=?").bind(id).run();
  assert.equal((await call(person)).body.code,"candidates_changed");
  const p2=path.replace("revision=1","revision=2");await db.prepare("UPDATE "+kind+" SET replies_paused=1 WHERE id=?").bind(id).run();
  assert.equal((await person.api(p2,"GET",undefined,person.headers)).body.code,"replies_closed");
  await db.prepare("UPDATE "+kind+" SET replies_paused=0,reply_deadline='2001-01-01T00:00:00Z' WHERE id=?").bind(id).run();
  assert.equal((await person.api(p2,"GET",undefined,person.headers)).body.code,"replies_closed");
  await db.prepare("UPDATE "+kind+" SET reply_deadline=NULL WHERE id=?").bind(id).run();
  await person.api("/api/auth/logout","POST",{},person.headers);
  assert.equal((await person.api(p2,"GET",undefined,person.headers)).status,409);
 });
}

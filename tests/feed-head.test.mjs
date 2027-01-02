import test from "node:test";
import assert from "node:assert/strict";
import {openDatabase} from "../server/database.mjs";
import {createWorker} from "../src/worker.mjs";

const origin="https://calendar.example.invalid",day=86400000,minute=60000;
const iso=ms=>new Date(ms).toISOString();
async function setup(t){
 const DB=openDatabase(":memory:"),app=createWorker(async()=>null),env={DB,CLIENT_IP:"192.0.2.30"};
 t.after(()=>DB.close());
 const call=(path,{method="GET",body,cookie=""}={})=>app.fetch(new Request(origin+path,{method,headers:{origin,cookie,"content-type":"application/json"},body:body&&JSON.stringify(body)}),env,{});
 async function user(name){
   const r=await call("/api/auth/register",{method:"POST",body:{name,email:name+"@example.invalid",password:"A calendar passphrase 2031!"}});
   assert.equal(r.status,201);
   return {id:(await r.json()).user.id,cookie:r.headers.getSetCookie().map(h=>h.split(";")[0]).join("; ")};
 }
 const owner=await user("Host"),other=await user("Guest");
 const issue=async(identity,mode)=>{
   const r=await call("/api/calendar/subscription",{method:"POST",cookie:identity.cookie,body:{mode,locale:"en",horizonDays:30}});
   assert.equal(r.status,201);return (await r.json()).path;
 };
 return {DB,owner,other,issue,call,q:(sql,...args)=>DB.prepare(sql).bind(...args)};
}

test("subscription metadata and download agree at the mixed-source capacity boundary without preparing event identifiers for HEAD",async t=>{
 const {owner,other,issue,call,q}=await setup(t);
 const path=await issue(owner,"details"),foreign=await issue(other,"busy");
 const now=Math.floor(Date.now()/day)*day;
 t.mock.method(Date,"now",()=>now+12*60*minute);
 const low=now-7*day,high=now+30*day,stamp=iso(now);
 await q("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at) VALUES ('type',?,'Calendar',5,5,0,0,0,30,0,?)",owner.id,stamp).run();
 await q(`WITH RECURSIVE events(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM events WHERE n<4996)
   INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at,status,cancelled_at)
   SELECT 'b'||n,'type',?,'k'||n,'Meeting '||n,'UTC',?+n*300000,?+(n+1)*300000,?+n*300000,?+(n+1)*300000,'Guest','guest@example.invalid',?,
   CASE WHEN n%2=0 THEN 'confirmed' ELSE 'cancelled' END,CASE WHEN n%2=0 THEN NULL ELSE ? END FROM events`,owner.id,now,now,now,now,stamp,stamp).run();
 const slots=JSON.stringify([1,2,3].map((id,i)=>({id:'s'+id,start:iso(now+(10+i)*day)})));
 await q("INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at,status,final_slot_id,finalized_at) VALUES ('p',?,'Final poll','UTC',30,?,?,'final','s1',?)",owner.id,slots,stamp,stamp).run();
 await q("INSERT INTO series(id,owner_id,title,timezone,duration,session_count,slots,created_at,status,final_slots,finalized_at) VALUES ('s',?,'Final series','UTC',30,2,?,?,'final',?,?)",owner.id,slots,stamp,JSON.stringify(['s1','s3']),stamp).run();
 const block=async(id,uid,start,end)=>{
   await q("INSERT INTO busy_blocks(id,owner_id,title,timezone,start_ms,end_ms,repeat_weeks,repeat_count,write_token,created_at,updated_at) VALUES (?,?,?,'UTC',?,?,1,1,?,?,?)",id,uid,"Private "+id,start,end,id,stamp,stamp).run();
   await q("INSERT INTO busy_intervals(block_id,owner_id,ordinal,start_ms,end_ms) VALUES (?,?,0,?,?)",id,uid,start,end).run();
 };
 await block("straddle",owner.id,low-minute,low+minute);
 await block("before",owner.id,low-minute,low);
 await block("after",owner.id,high,high+minute);
 await block("other",other.id,now,now+minute);
 await q("INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at) VALUES ('open',?,'Pending','UTC',30,?,?)",owner.id,slots,stamp).run();
 const download=await call(path),text=await download.text();
 assert.equal(download.status,200);assert.equal((text.match(/BEGIN:VEVENT/g)||[]).length,5000);
 assert.equal((text.match(/STATUS:CANCELLED/g)||[]).length,2498);
 assert.ok(!text.includes("Private straddle"));
 const digest=t.mock.method(crypto.subtle,"digest");
 const head=await call(path,{method:"HEAD"});
 assert.equal(head.status,200);assert.equal(await head.text(),"");
 assert.equal(digest.mock.callCount(),1,"Only the subscription token is digested; event UIDs belong to the download");
 for(const key of ["content-type","cache-control","x-robots-tag","referrer-policy"])assert.equal(head.headers.get(key),download.headers.get(key));
 digest.mock.restore();
 await block("last",owner.id,high-minute,high+minute);
 for(const method of ["GET","HEAD"]){
   const r=await call(path,{method});assert.equal(r.status,413);
   if(method==="HEAD")assert.equal(await r.text(),"");
 }
 const otherDownload=await call(foreign);assert.equal((await otherDownload.text()).match(/BEGIN:VEVENT/g)?.length,1);
 assert.equal((await call(foreign,{method:"HEAD"})).status,200);
});

test("removing a subscription during its metadata request does not return a stale success",async t=>{
 const {DB,owner,issue,call}=await setup(t),path=await issue(owner,"busy");
 const original=DB.prepare.bind(DB);
 let checks=0;
 t.mock.method(DB,"prepare",sql=>{
   if(!/FROM calendar_subscriptions WHERE token_hash=/.test(sql))return original(sql);
   return {bind:(...values)=>({first:async()=>{
     if(++checks===2)await original("DELETE FROM calendar_subscriptions WHERE owner_id=?").bind(owner.id).run();
     return original(sql).bind(...values).first();
   }})};
 });
 const r=await call(path,{method:"HEAD"});
 assert.equal(r.status,404);assert.equal(await r.text(),"");assert.equal(checks,2);
});

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";
import { resolveLocale } from "../public/i18n.js";

const origin="https://subscription.example.test", DAY=86400000, MIN=60000;
const password="Independent-Calendar_52";
const iso=ms=>new Date(ms).toISOString(), random=()=>randomBytes(32).toString("hex");
const at=(base,day,min=0)=>iso(base+day*DAY+min*MIN);
const midpoint=()=>Math.floor(Date.now()/DAY)*DAY;
function fixture(t){
 const db=openDatabase(":memory:"),app=createWorker(async()=>null);
 t.after(()=>db.close());let n=1;
 function client(){
  const ip="192.0.2."+n++,jar=new Map();
  return async(path,method="GET",body,expected=[200,201],extra={},database=db)=>{
   const h={origin,"content-type":"application/json",cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),...extra};
   const r=await app.fetch(new Request(origin+path,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:database,CLIENT_IP:ip},{});
   for(const x of r.headers.getSetCookie()){const p=x.split(";")[0],i=p.indexOf("=");jar.set(p.slice(0,i),p.slice(i+1));}
   const raw=await r.text(),data=r.headers.get("content-type")?.includes("json")?JSON.parse(raw):raw;
   assert.ok(expected.includes(r.status),method+" "+path.replace(/\/feed\/[a-f0-9]{64}/,"/feed/[redacted]")+" -> "+r.status+" "+raw.slice(0,160));
   return {data,headers:r.headers,status:r.status};
  }
 }
 const register=async(c,id)=>(await c("/api/auth/register","POST",{name:id,email:id+"@example.test",password},[201])).data.user;
 return {db,client,register};
}
const settings="/api/calendar/subscription";
const unfold=s=>s.replace(/\r\n[ \t]/g,"");
const entries=s=>[...unfold(s).matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT/g)].map(x=>Object.fromEntries(x[1].split("\r\n").filter(l=>l.includes(":")).map(l=>[l.slice(0,l.indexOf(":")),l.slice(l.indexOf(":")+1)])));
const feedToken=path=>/^\/feed\/([0-9a-f]{64})\.ics$/.exec(path)?.[1];
function checkHeaders(r){
 assert.match(r.headers.get("cache-control")||"",/no-store/);
 assert.match(r.headers.get("x-robots-tag")||"",/noindex/);
 assert.equal(r.headers.get("referrer-policy"),"no-referrer");
}
function checkCalendar(r){
 assert.equal(r.status,200);
 checkHeaders(r);assert.match(r.headers.get("content-type")||"",/^text\/calendar/);
 assert.match(r.data,/^BEGIN:VCALENDAR\r\n/);assert.match(r.data,/END:VCALENDAR\r\n$/);
 assert.ok(!/(?<!\r)\n/.test(r.data));assert.ok(r.data.split("\r\n").every(l=>Buffer.byteLength(l,"utf8")<=75));
 const e=entries(r.data);assert.equal(new Set(e.map(x=>x.UID)).size,e.length);
 assert.ok(e.every(x=>/^[0-9a-f]{64}@rendeloom$/.test(x.UID)&&x.DTSTART&&x.DTEND&&x.DTSTAMP&&x.SEQUENCE!==undefined));
 assert.ok(!/(?:^|\r\n)(?:DESCRIPTION|URL|ATTENDEE|ORGANIZER):/.test(r.data));
 return e;
}
async function poll(c,base,day,title,workspaceId=null,min=60){
 const p=(await c("/api/polls","POST",{title,location:"POLL_LOC",description:"POLL_PRIVATE_DESC",timezone:"UTC",duration:30,workspaceId,slots:[at(base,day,min),at(base,day,min+60)]},[201])).data.poll;
 const path="/api/polls/"+p.id;
 await c(path+"/finalize","POST",{slotId:p.slots[0].id});
 return {p,path};
}
async function appointment(c){
 const schedule=(await c("/api/availability")).data.schedule;
 await c("/api/availability","PUT",{...schedule,timezone:"UTC",weekly:Array.from({length:7},()=>[["00:00","24:00"]]),exceptions:[]});
 return (await c("/api/appointment-types","POST",{title:"BOOK_TITLE",location:"BOOK_LOC",description:"BOOK_PRIVATE_DESC",duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:90,dailyLimit:0,active:true},[201])).data.type;
}
test("language resolution prioritizes valid explicit query without trusting arbitrary values",()=>{
 assert.equal(resolveLocale("",""),"zh-CN");assert.equal(resolveLocale("?lang=en","zh-CN"),"en");
 assert.equal(resolveLocale("?lang=zh","en"),"zh-CN");assert.equal(resolveLocale("?lang=zh-CN","en"),"zh-CN");
 assert.equal(resolveLocale("?lang=de","en"),"en");assert.equal(resolveLocale("?lang=bad","invalid"),"zh-CN");
 assert.equal(resolveLocale("?other=1","EN"),"en");
});

test("calendar subscription uses a bearer-only private scope, exact data minimization, live authority and stable cancellation identity",async t=>{
 const {db,client,register}=fixture(t),owner=client(),teamOwner=client(),other=client(),visitor=client();
 const user=await register(owner,"calendar-owner");await register(teamOwner,"team-owner");await register(other,"outsider");
 const base=midpoint(),space=(await teamOwner("/api/workspaces","POST",{name:"TEAM_CANARY"},[201])).data.workspace;
 const inv=(await teamOwner("/api/workspaces/"+space.id+"/invites","POST",{role:"editor"},[201])).data;
 await owner("/api/workspaces/accept","POST",{token:inv.token});
 const shared=await poll(owner,base,3,"SHARED_CANARY",space.id),outsider=await poll(other,base,3,"OUTSIDE_CANARY");
 const rootPoll=await poll(owner,base,29,"IN_HORIZON"),excludedPoll=await poll(owner,base,30,"AFTER_HORIZON",null,0);
 const series=(await owner("/api/series","POST",{title:"SERIES_CANARY",description:"SERIES_PRIVATE_DESC",location:"SERIES_LOC",timezone:"UTC",duration:30,sessionCount:2,slots:[at(base,4,60),at(base,5,60),at(base,6,60)]},[201])).data.id;
 const seriesPath="/api/series/"+series,raw=(await owner(seriesPath)).data.series;
 await owner(seriesPath+"/finalize","POST",{slotIds:raw.slots.slice(0,2).map(s=>s.id),revision:raw.revision});
 const busy=(await owner("/api/busy-blocks","POST",{title:"PRIVATE_BUSY_NAME",timezone:"UTC",start:at(base,7,60),end:at(base,7,120),repeatWeeks:1,repeatCount:1},[201])).data.block;
 const type=await appointment(owner),bookingPath="/api/book/"+type.id,req={key:random(),start:at(base,2,60),name:"GUEST_SECRET_NAME",contact:"guest-secret@example.test",note:"GUEST_PRIVATE_NOTE"};
 const b=(await visitor(bookingPath,"POST",req,[201])).data.booking,bp="/api/bookings/"+b.id;
 const past=async(id,start,title)=>db.prepare("INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at,status,final_slot_id,sequence,finalized_at) VALUES(?,?,?,'UTC',30,?,?,'final','a',1,?)").bind(id,user.id,title,JSON.stringify([{id:"a",start:iso(start)},{id:"b",start:iso(start+MIN*60)}]),iso(base-10*DAY),iso(base-10*DAY)).run();
 await past("history-in",base-7*DAY,"HISTORY_IN");await past("history-out",base-7*DAY-30*MIN,"HISTORY_OUT");
 await visitor(settings,"GET",undefined,[401]);await visitor(settings,"POST",{},[401]);
 assert.equal((await owner(settings)).data.subscription,null);
 await owner(settings,"POST",{mode:"details",horizonDays:31,locale:"en"},[400]);
 await owner(settings,"POST",{mode:"busy",horizonDays:30,locale:"en"},[403],{origin:"https://outside.example.test"});
 const created=(await owner(settings,"POST",{mode:"busy",horizonDays:30,locale:"en"},[201])).data,token=feedToken(created.path);
 assert.ok(token);assert.ok(/^[a-f0-9]{32}$/.test(created.subscription.revision));assert.equal(created.subscription.mode,"busy");
 const row=await db.prepare("SELECT * FROM calendar_subscriptions WHERE owner_id=?").bind(user.id).first();
 assert.equal(row.token_hash,createHash("sha256").update("rendeloom:calendar-feed:v1:"+token).digest("hex"));
 assert.ok(!JSON.stringify(row).includes(token));
 const metadata=(await owner(settings)).data;
 assert.deepEqual(metadata,{subscription:created.subscription});assert.ok(!JSON.stringify(metadata).includes(token));
 assert.equal((await other(settings)).data.subscription,null);
 await other(settings,"PUT",{...created.subscription,revision:created.subscription.revision},[409]);
 await owner(settings,"POST",{mode:"busy",locale:"en",horizonDays:30},[409]);
 const absent="/feed/"+random()+".ics";
 const invalid=await visitor(absent,"GET",undefined,[404]);const malformed=await visitor("/feed/not-a-token.ics","GET",undefined,[404]);
 assert.equal(invalid.data,malformed.data);checkHeaders(invalid);
 const busyFeed=await visitor(created.path),busyRows=checkCalendar(busyFeed);
 assert.equal(busyRows.length,7); // history + shared + 2 series + booking + private busy + day 29
 for(const e of busyRows){assert.equal(e.SUMMARY,"Busy");assert.ok(!e.LOCATION);}
 for(const canary of ["GUEST_SECRET_NAME","guest-secret@example.test","GUEST_PRIVATE_NOTE","SHARED_CANARY","OUTSIDE_CANARY","POLL_LOC","PRIVATE_BUSY_NAME","AFTER_HORIZON","HISTORY_OUT",space.id,shared.p.id,outsider.p.id,rootPoll.p.id,excludedPoll.p.id,series,busy.id,b.id,req.key,token])
   assert.ok(!busyFeed.data.includes(canary),"private raw material in busy feed");
 const head=await other(created.path,"HEAD");checkHeaders(head);assert.equal(head.data,"");assert.match(head.headers.get("content-type"),/^text\/calendar/);
 const rotated=(await owner(settings,"PUT",{revision:created.subscription.revision,mode:"details",horizonDays:30,locale:"en"})).data;
 assert.notEqual(rotated.path,created.path);
 const old=await visitor(created.path,"GET",undefined,[404]);assert.equal(old.data,invalid.data);
 const details=await visitor(rotated.path),detailRows=checkCalendar(details);
 assert.deepEqual(detailRows.map(x=>x.UID),busyRows.map(x=>x.UID));
 assert.ok(detailRows.some(x=>x.SUMMARY==="SHARED_CANARY"&&x.LOCATION==="POLL_LOC"));
 assert.ok(detailRows.some(x=>x.SUMMARY==="SERIES_CANARY · 1/2")&&detailRows.some(x=>x.SUMMARY==="SERIES_CANARY · 2/2"));
 assert.ok(detailRows.some(x=>x.SUMMARY==="BOOK_TITLE"&&x.LOCATION==="BOOK_LOC"));
 assert.ok(detailRows.some(x=>x.SUMMARY==="Busy"&&!x.LOCATION));
 assert.ok(detailRows.some(x=>x.SUMMARY==="HISTORY_IN")&&detailRows.some(x=>x.SUMMARY==="IN_HORIZON"));
 for(const canary of ["AFTER_HORIZON","HISTORY_OUT","OUTSIDE_CANARY","PRIVATE_BUSY_NAME","PRIVATE_DESC","guest-secret@example.test","GUEST_PRIVATE_NOTE",req.key,feedToken(rotated.path)])
   assert.ok(!details.data.includes(canary),"private raw material in details feed");
 const sharedUID=detailRows.find(x=>x.SUMMARY==="SHARED_CANARY").UID;
 const bookingUID=detailRows.find(x=>x.SUMMARY==="BOOK_TITLE").UID;
 await teamOwner("/api/workspaces/"+space.id+"/members/"+user.id,"DELETE",{});
 await teamOwner(shared.path+"/details","PUT",{title:"REVOKED_METADATA",location:"REVOKED_LOC",description:"changed"});
 const restricted=checkCalendar(await visitor(rotated.path));
 assert.equal(restricted.find(x=>x.UID===sharedUID).SUMMARY,"Busy");assert.ok(!restricted.find(x=>x.UID===sharedUID).LOCATION);
 assert.ok(!JSON.stringify(restricted).includes("REVOKED_METADATA"));
 await visitor(bp+"/reschedule","POST",{key:req.key,start:at(base,2,180),sequence:0});
 const moved=checkCalendar(await visitor(rotated.path)).find(x=>x.UID===bookingUID);
 assert.equal(moved.SEQUENCE,"1");assert.notEqual(moved.DTSTART,detailRows.find(x=>x.UID===bookingUID).DTSTART);
 await visitor(bp+"/cancel","POST",{key:req.key});await owner(bp+"/guest","DELETE",{});
 const cancelled=checkCalendar(await visitor(rotated.path)).find(x=>x.UID===bookingUID);
 assert.equal(cancelled.STATUS,"CANCELLED");assert.equal(cancelled.TRANSP,"TRANSPARENT");assert.equal(cancelled.SEQUENCE,"2");
 const options=await owner("/api/calendar?from="+iso(base+2*DAY).slice(0,10)+"&to="+iso(base+3*DAY).slice(0,10));
 assert.ok(!options.data.events.some(e=>e.kind==="booking"),"cancelled booking should not occupy personal month view");
 await owner(settings,"DELETE",{revision:created.subscription.revision},[409]);
 await owner(settings,"DELETE",{revision:rotated.subscription.revision});
 const revoked=await visitor(rotated.path,"GET",undefined,[404]);assert.equal(revoked.data,invalid.data);
 assert.equal((await owner(settings)).data.subscription,null);
 const final=(await owner(settings,"POST",{},[201])).data;
 await owner("/api/auth/account","DELETE",{password});
 await visitor(final.path,"GET",undefined,[404]);
 assert.equal((await db.prepare("SELECT count(*) AS n FROM calendar_subscriptions WHERE owner_id=?").bind(user.id).first()).n,0);
 assert.ok((await other("/api/me")).data.user);
});

test("subscription rotation CAS admits exactly one writer and never emits a feed revoked during its read",async t=>{
 const {db,client,register}=fixture(t),owner=client(),visitor=client();
 const user=await register(owner,"feed-race");
 const created=(await owner(settings,"POST",{mode:"busy",locale:"en",horizonDays:30},[201])).data;
 const payload={revision:created.subscription.revision,mode:"details",locale:"en",horizonDays:90};
 const results=await Promise.all([owner(settings,"PUT",payload,[200,409]),owner(settings,"PUT",{...payload,horizonDays:180},[200,409])]);
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 const winner=results.find(x=>x.status===200).data;
 await visitor(created.path,"GET",undefined,[404]);
 const result=await visitor(winner.path);checkCalendar(result);
 // The genuine SQLite four-table read finishes, then committed revocation interleaves.
 let fired=false;
 const interleaved={...db,batch:async arr=>{
  const data=await db.batch(arr);
  if(!fired&&arr.length===4){
   fired=true;
   await db.prepare("DELETE FROM calendar_subscriptions WHERE owner_id=?").bind(user.id).run();
  }
  return data;
 }};
 const after=await visitor(winner.path,"GET",undefined,[404],{},interleaved);
 assert.ok(fired);assert.equal(after.data,"Calendar feed not found.");
 assert.equal((await owner(settings)).data.subscription,null);
});

test("calendar date ranges accurately expose nonexistent, shortened and extended civil dates",async t=>{
 const {client,register}=fixture(t),owner=client();await register(owner,"date-ranges");
 const check=async(from,to,z,expected)=>{
   const r=(await owner("/api/calendar?"+new URLSearchParams({from,to,timezone:z}))).data;
   assert.equal(r.timezone,z);assert.deepEqual(r.events,[]);
   assert.deepEqual(r.dateRanges.map(d=>[d.date,d.ranges.reduce((sum,x)=>sum+(Date.parse(x.end)-Date.parse(x.start))/3600000,0)]),expected);
   for(const d of r.dateRanges)assert.ok(d.ranges.every(x=>Date.parse(x.start)<Date.parse(x.end)));
 };
 await check("2011-12-29","2012-01-01","Pacific/Apia",[["2011-12-29",24],["2011-12-30",0],["2011-12-31",24]]);
 await check("2024-03-09","2024-03-12","America/New_York",[["2024-03-09",24],["2024-03-10",23],["2024-03-11",24]]);
 await check("2024-11-02","2024-11-05","America/New_York",[["2024-11-02",24],["2024-11-03",25],["2024-11-04",24]]);
 await check("2024-10-05","2024-10-08","Australia/Lord_Howe",[["2024-10-05",24],["2024-10-06",23.5],["2024-10-07",24]]);
});

test("invalid bearer probes create no limit bucket and the valid feed polling budget is atomic",async t=>{
 const {db,client,register}=fixture(t),owner=client(),visitor=client();
 await register(owner,"feed-limit");
 const created=(await owner(settings,"POST",{mode:"busy",horizonDays:30,locale:"en"},[201])).data;
 const before=(await db.prepare("SELECT count(*) AS n FROM auth_limits").first()).n;
 for(let i=0;i<15;i++)await visitor("/feed/"+random()+".ics","GET",undefined,[404]);
 assert.equal((await db.prepare("SELECT count(*) AS n FROM auth_limits").first()).n,before);
 // Stable clock within the existing five-minute window (tests cannot fail merely by crossing it).
 const clock=Date.now(),center=Math.floor(clock/300000)*300000+150000;
 t.mock.method(Date,"now",()=>center);
 const checks=await Promise.all(Array.from({length:61},()=>visitor(created.path,"HEAD",undefined,[200,429])));
 const denied=checks.filter(x=>x.status===429);
 assert.equal(denied.length,1);assert.equal(checks.filter(x=>x.status===200).length,60);
 checkHeaders(denied[0]);assert.equal(denied[0].data,"");assert.ok(+denied[0].headers.get("retry-after")>0);
 const stored=(await db.prepare("SELECT bucket FROM auth_limits").all()).results;
 assert.ok(stored.every(x=>/^[a-f0-9]{64}$/.test(x.bucket)));
 assert.ok(!JSON.stringify(stored).includes(feedToken(created.path)));
});

test("private calendar feed capacity is exact instead of returning a truncated subscription",async t=>{
 const {db,client,register}=fixture(t),owner=client(),visitor=client();
 const u=await register(owner,"feed-capacity"),base=midpoint();
 const created=(await owner(settings,"POST",{mode:"busy",horizonDays:30,locale:"en"},[201])).data;
 const type="feed-capacity-type";
 await db.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(type,u.id,"capacity",5,5,0,0,0,30,0,iso(base)).run();
 const add=i=>{
  const start=base+DAY+i*5*MIN;
  return db.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind("capacity-id-"+i,type,u.id,"test-key-"+i,"Private title", "UTC",start,start+5*MIN,start,start+5*MIN,"Guest name","private-capacity@example.test",iso(base));
 };
 for(let i=0;i<5000;i+=50)await db.batch(Array.from({length:50},(_,ix)=>add(i+ix)));
 const full=checkCalendar(await visitor(created.path));
 assert.equal(full.length,5000);assert.ok(full.every(x=>x.SUMMARY==="Busy"));
 await add(5000).run();
 const over=await visitor(created.path,"GET",undefined,[413]);checkHeaders(over);
 assert.ok(!over.data.includes("BEGIN:VEVENT")&&!over.data.includes("private-capacity@example.test"));
 const head=await visitor(created.path,"HEAD",undefined,[413]);checkHeaders(head);assert.equal(head.data,"");
});

test("date index agrees with an independent interval oracle on half-open, skipped and split civil days and 5,000 events",async()=>{
 const {indexCalendarDays}=await import("../public/calendar-ui.js");
 const base=Date.parse("2028-01-01T00:00:00Z");
 const R=(a,b)=>({start:iso(base+a*MIN),end:iso(base+b*MIN)});
 const E=(id,a,b)=>({id,kind:"poll",title:"Event "+id,...R(a,b)});
 const ranges=[
   {date:"2028-01-01",ranges:[R(0,60),R(120,240)]},
   {date:"2028-01-02",ranges:[]}, // nonexistent civil date
   {date:"2028-01-03",ranges:[R(60,120)]}, // another date occupies the split gap
   {date:"2028-01-04",ranges:[R(240,360)]}
 ];
 const sample=[E("touch",60,120),E("split",20,200),E("after",240,300),E("before",-10,0),E("span",-10,241),E("end",120,240),E("exact",0,60)];
 const index=indexCalendarDays(sample,ranges);
 assert.deepEqual(index.get("2028-01-01").map(x=>x.id),["span","exact","split","end"]);
 assert.deepEqual(index.get("2028-01-02"),[]);
 assert.deepEqual(index.get("2028-01-03").map(x=>x.id),["span","split","touch"]);
 assert.deepEqual(index.get("2028-01-04").map(x=>x.id),["span","after"]);

 let rnd=432198;
 const rand=n=>((rnd=Math.imul(rnd,1664525)+1013904223|0)>>>0)%n;
 const days=Array.from({length:62},(_,i)=>{
   const a=i*1440,date=iso(base+i*DAY).slice(0,10);
   return {date,ranges:i%13===0?[]:i%7===0?[R(a,a+550),R(a+560,a+1440)]:[R(a,a+1440)]};
 });
 const events=Array.from({length:5000},(_,i)=>{const a=rand(64*1440)-1440;return E("id-"+String(i).padStart(4,"0"),a,a+1+rand(1440));}).reverse();
 // Literal independent overlap test scans all events per civil day. Sorting then index comparison
 // guards cross-boundary, ordering and exactly-once semantics without a brittle CPU threshold.
 const oracle=Object.fromEntries(days.map(d=>[d.date,events.filter(e=>d.ranges.some(r=>Date.parse(e.start)<Date.parse(r.end)&&Date.parse(e.end)>Date.parse(r.start)))
  .sort((x,y)=>x.start.localeCompare(y.start)||x.id.localeCompare(y.id)).map(e=>e.id)]));
 const before=JSON.stringify(events),found=indexCalendarDays(events,days);
 assert.deepEqual(Object.fromEntries([...found].map(([d,items])=>[d,items.map(e=>e.id)])),oracle);
 assert.equal(JSON.stringify(events),before);
});

import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { bookings, bookingDateRanges } from "../src/bookings.mjs";
import { createCivilCalendar, plusDate, mergeIntervals } from "../src/civil-time.mjs";

const DAY=86400000;
const base=Date.parse("2027-03-14T12:00:00Z");
const id=n=>String(n).padStart(32,"0");
const cursor=b=>Date.parse(b.start)+":"+b.id;
test("booking administration keeps the legacy contract and uses account-scoped full-history filters and stable page anchors",async t=>{
 const db=openDatabase(":memory:");t.after(()=>db.close());
 const owners=[id(1),id(2)],types=[id(3),id(4),id(5)];
 for(const [i,owner] of owners.entries())await db.prepare("INSERT INTO users (id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(owner,"owner"+i+"@example.invalid","Fixture","salt","digest",1,"recovery",0).run();
 for(const [i,type] of types.entries())await db.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at,archived) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(type,owners[i===2?1:0],"Type "+i,30,30,0,0,0,180,0,"2026-01-01",i===1?1:0).run();
 async function add(n,i,start,end=start+1800000,status="confirmed"){
   await db.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at,status,cancelled_at,initial_start_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id(n),types[i],owners[i===2?1:0],"fixture"+n,"Session "+n,"UTC",start,end,start,end,"Guest","guest@example.invalid","2026-01-01",status,status==="cancelled"?"2027-01-01":null,start).run();
 }
 for(let day=1;day<=60;day++)await add(day+100,day%2,base+day*DAY);
 for(let day=1;day<=3;day++)await add(day+200,0,base-day*DAY);
 // Same end as clock belongs to history; a meeting currently underway belongs to upcoming.
 await add(301,1,base-1800000,base+1800000);await add(302,1,base-3600000,base);
 await add(303,1,base+DAY/2,base+DAY/2+1800000,"cancelled");await add(304,2,base+DAY);
 async function read(query,owner=owners[0]){
   const result=await bookings(new Request("https://example.invalid/api/bookings?"+query),{DB:db},{user:{id:owner}});
   assert.equal(result.status,200);return result.json();
 }
 const legacy=await read("status=confirmed&limit=51");
 assert.deepEqual(Object.keys(legacy),["bookings"]);
 assert.equal(legacy.bookings[0].title,"Session 160");
 const initial=await read("view=upcoming&limit=50&asOf="+base);
 assert.equal(initial.bookings.length,50);
 assert.equal(initial.bookings[0].title,"Session 301");
 assert.equal(initial.bookings[1].title,"Session 101");
 assert.equal(initial.bookings.at(-1).title,"Session 149");
 assert.deepEqual(initial.bookingTypes.map(t=>[t.id,t.archived]),[[types[0],false],[types[1],true]]);
 // Insert a newly scheduled earlier row; a keyset continuation does not repeat the previous last row.
 await add(305,0,base+DAY/4);
 const second=await read("view=upcoming&limit=50&asOf="+base+"&cursor="+encodeURIComponent(cursor(initial.bookings.at(-1))));
 assert.equal(second.bookings.length,11);assert.equal(second.bookings[0].title,"Session 150");
 assert.equal(second.asOf,base);
 assert.equal(new Set([...initial.bookings,...second.bookings].map(b=>b.id)).size,61);
 const past=await read("view=past&asOf="+base);
 assert.deepEqual(past.bookings.map(b=>b.title),["Session 302","Session 201","Session 202","Session 203"]);
 assert.deepEqual((await read("view=cancelled")).bookings.map(b=>b.title),["Session 303"]);
 // Filter on a date in what used to be page two, then by archived type.
 const date=new Date(base+55*DAY).toISOString().slice(0,10);
 const matching=await read("view=all&typeId="+types[1]+"&from="+date+"&to="+date+"&timezone=UTC");
 assert.deepEqual(matching.bookings.map(b=>b.title),["Session 155"]);
 assert.deepEqual((await read("view=all&typeId="+types[2])).bookings,[]);
 assert.deepEqual((await read("view=upcoming&asOf="+base,owners[1])).bookings.map(b=>b.title),["Session 304"]);
 // Search looks through the owner's complete selection, before the page limit.
 async function identify(n,name,contact,note="",erased=null){
   await db.prepare("UPDATE bookings SET guest_name=?,guest_contact=?,guest_note=?,anonymized_at=? WHERE id=?").bind(name,contact,note,erased,id(n)).run();
 }
 await identify(155,"孙 Élodie O'Neil","ELAINe+55%_desk@example.invalid","private-note-55");
 await identify(304,"孙 Élodie O'Neil","ELAINe+55%_desk@example.invalid");
 await identify(303,"孙 陈","cancelled@example.invalid");
 await identify(302,"孙 老师","past@example.invalid");
 await identify(154,"已清除","已清除","","2027-02-01");
 const request=(query,body)=>new Request("https://example.invalid/api/bookings?"+query,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 const search=async(term,query="view=all",owner=owners[0])=>{
   const result=await bookings(request(query,{guestSearch:term}),{DB:db},{user:{id:owner}});
   assert.equal(result.status,200);assert.equal(result.headers.get("cache-control"),"no-store");return (await result.json()).bookings;
 };
 const titles=items=>items.map(b=>b.title);
 for(const term of ["O'neil","Élodie","%","_","55%_desk","  孙　ELAINe+55%_desk  "])
   assert.deepEqual(titles(await search(term)),["Session 155"],term);
 assert.deepEqual(titles(await search("孙","view=upcoming&asOf="+base+"&limit=1")),["Session 155"]);
 assert.deepEqual(titles(await search("孙","view=past&asOf="+base)),["Session 302"]);
 assert.deepEqual(titles(await search("孙","view=cancelled")),["Session 303"]);
 assert.deepEqual(titles(await search("孙","view=all&typeId="+types[1]+"&from="+date+"&to="+date+"&timezone=UTC")),["Session 155"]);
 assert.deepEqual(titles(await search("孙","view=all&typeId="+types[0]+"&from="+date+"&to="+date+"&timezone=UTC")),[]);
 for(const term of ["已清除","private-note-55","nonexistent","55-odesk"]) assert.deepEqual(await search(term),[],term);
 assert.deepEqual(titles(await search("孙","view=all",owners[1])),["Session 304"]);
 const firstMatches=await search("Guest","view=upcoming&asOf="+base+"&limit=50");
 const lastMatches=await search("Guest","view=upcoming&asOf="+base+"&limit=50&cursor="+encodeURIComponent(cursor(firstMatches.at(-1))));
 const allMatches=await search("Guest","view=upcoming&asOf="+base+"&limit=200");
 assert.equal(firstMatches.length,50);assert.ok(lastMatches.length>0);assert.deepEqual(titles([...firstMatches,...lastMatches]),titles(allMatches));
 for(const bad of ["", "   ", "x".repeat(129), 7])
   await assert.rejects(()=>bookings(request("view=all",{guestSearch:bad}),{DB:db},{user:{id:owners[0]}}),e=>e.status===400);
 await assert.rejects(()=>bookings(request("view=all",{guestSearch:"孙"}),{DB:db},{user:null}),e=>e.status===401);
 for(const bad of ["view=bogus","view=past&status=all","view=all&typeId=bad","view=all&view=past","view=all&from=2027-01-01","view=all&from=2027-01-01&to=2026-01-01&timezone=UTC","view=all&from=2027-03-01&to=2027-03-01&timezone=broken","view=all&asOf=1e12","view=all&cursor=broken"]){
   await assert.rejects(()=>bookings(new Request("https://example.invalid/api/bookings?"+bad),{DB:db},{user:{id:owners[0]}}),e=>e.status===400,bad);
 }
});

test("booking local-date start ranges match a whole-calendar oracle across seasonal and political clock transitions",()=>{
 const cases=[["America/New_York","2027-03-14","2027-03-14"],["America/New_York","2027-11-07","2027-11-07"],["Pacific/Apia","2011-12-30","2011-12-30"],["Pacific/Apia","2011-12-27","2012-01-04"],["Pacific/Kwajalein","1969-09-30","1969-10-02"],["Australia/Lord_Howe","2027-01-01","2027-12-31"],["Pacific/Chatham","2027-04-01","2027-04-10"],["Asia/Kathmandu","2027-12-31","2028-01-02"],["UTC","2028-02-28","2028-03-01"]];
 for(const [zone,from,to] of cases){
   const civil=createCivilCalendar(zone),ranges=[];
   for(let date=from;date<=to;date=plusDate(date,1))ranges.push(...civil(date).full);
   assert.deepEqual(bookingDateRanges(from,to,zone),mergeIntervals(ranges),[zone,from,to].join(" "));
 }
 const [range]=bookingDateRanges("2027-03-14","2027-03-14","America/New_York");
 assert.equal(range[1]-range[0],23*3600000);
});

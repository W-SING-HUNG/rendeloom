import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { bookings } from "../src/bookings.mjs";
import { bookingReportCSV,validBookingReport,bookingReportGroupPage } from "../public/booking-report.js";
import { requestAccountPolicy } from "../src/account-context.mjs";

const id=n=>String(n).padStart(32,"0"), MIN=60000, HOUR=60*MIN, DAY=24*HOUR;
const clock=Date.parse("2027-03-14T12:00:00Z");
async function fixture(t){
 const db=openDatabase(":memory:");t.after(()=>db.close());
 const owner=id(1), other=id(2), a=id(3), b=id(4), c=id(5);
 for(const [i,o] of [owner,other].entries())await db.prepare(
  "INSERT INTO users (id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)"
 ).bind(o,"owner"+i+"@example.test","Example","salt","digest",1,"recovery",0).run();
 async function type(k,o,title,archived=false){
  await db.prepare("INSERT INTO appointment_types (id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at,archived) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(k,o,title,30,30,15,15,0,180,0,"2027-01-01",Number(archived)).run();
 }
 await type(a,owner,'=review, "spring"');
 await type(b,owner,"历史咨询",true);
 await type(c,other,"Other account");
 const records=[];
 async function add(n,who,tid,start,end,status,name="Guest",contact="guest@example.test",erased=null){
  await db.prepare(`INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,guest_note,created_at,status,cancelled_at,initial_start_ms,anonymized_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id(n),tid,who,"fixture"+n,"Booking title","UTC",start,end,start-15*MIN,end+15*MIN,name,contact,"secret note","2027-01-01",status,status==="cancelled"?"2027-01-01":null,start,erased).run();
  records.push({id:id(n),owner:who,type:tid,start,end,status,name,contact,erased});
 }
 for(let i=0;i<126;i++){
   const start=clock+(i-63)*3*HOUR;
   await add(100+i,owner,i%2?a:b,start,start+(i%3===0?60:30)*MIN,i%7===0?"cancelled":"confirmed",i===100?"孙":"Guest",i===100?"desk%_tag@example.test":"guest@example.test");
 }
 // Boundaries: one ends exactly at asOf, one begins exactly at asOf.
 await add(301,owner,b,clock-HOUR,clock,"confirmed");
 await add(302,owner,b,clock,clock+HOUR,"confirmed");
 await add(303,other,c,clock,clock+30*MIN,"confirmed","孙","desk%_tag@example.test");
 await add(304,owner,b,clock-HOUR,clock,"confirmed","已清除","已清除","2027-03-14");
 async function read(query,guestSearch=null,who=owner,path="/report"){
  const r=await bookings(new Request("https://example.test/api/bookings"+path+"?"+query,guestSearch===null?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({guestSearch})}),{DB:db},{user:who?{id:who}:null});
  assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"no-store");return r.json();
 }
 return {db,owner,other,a,b,c,records,read,type,add};
}
function oracle(records){
 const sum={total:0,cancelled:0,completed:0,ongoing:0,upcoming:0,confirmedMs:0};
 for(const r of records){
  sum.total++;
  if(r.status==="cancelled"){sum.cancelled++;continue;}
  sum.confirmedMs+=r.end-r.start;
  sum[r.end<=clock?"completed":r.start<=clock?"ongoing":"upcoming"]++;
 }
 return sum;
}
test("booking reports count all matching records, keep a consistent status anchor and protect guest details",async t=>{
 const {db,owner,other,a,b,c,records,read}=await fixture(t);
 const all=records.filter(r=>r.owner===owner),query="view=all&asOf="+clock;
 assert.equal(all.length,129);
 const report=await read(query);
 assert.deepEqual(report.totals,oracle(all));assert.ok(validBookingReport(report,clock));
 assert.equal(report.groups.length,2);assert.equal(report.groups[0].title,'=review, "spring"');
 assert.equal(report.groups[1].archived,true);
 assert.equal(report.totals.total,129);assert.ok(report.totals.ongoing>=1);
 const serialized=JSON.stringify(report);for(const secret of ["guest@example.test","desk%_tag","secret note","Booking title","fixture","孙","已清除",c])assert.ok(!serialized.includes(secret),secret);
 for(const view of ["upcoming","past","cancelled"]){
   const subset=all.filter(r=>view==="cancelled"?r.status==="cancelled":r.status==="confirmed"&&(view==="upcoming"?r.end>clock:r.end<=clock));
   assert.deepEqual((await read("view="+view+"&asOf="+clock)).totals,oracle(subset));
 }
 const combined=await read(query+"&typeId="+a+"&from=2027-03-18&to=2027-03-18&timezone=UTC","孙 desk%_tag");
 assert.deepEqual(combined.totals,oracle([])); // Wrong type and date cannot expose a matched guest.
 const search=await read(query,"孙 desk%_tag");
 assert.deepEqual(search.totals,oracle(all.filter(r=>r.name==="孙")));
 assert.deepEqual((await read(query,"已清除")).totals,oracle([]));
 assert.deepEqual((await read(query,"孙",other)).totals,oracle(records.filter(r=>r.owner===other)));
 assert.deepEqual((await read(query+"&typeId="+c)).totals,oracle([]));
 const begin=Date.parse("2027-03-14T05:00:00Z"),end=Date.parse("2027-03-15T04:00:00Z"),
   date=all.filter(r=>r.start>=begin&&r.start<end);
 assert.deepEqual((await read(query+"&from=2027-03-14&to=2027-03-14&timezone=America%2FNew_York")).totals,oracle(date));
 const listed=await read(query+"&limit=51",null,owner,"");assert.equal(listed.bookings.length,51);
 // CSV matches the same snapshot even if a booking changes afterward.
 const scope={viewLabel:"All",typeId:"",typeLabel:"",from:"2027-03-01",to:"2027-03-31",zone:"UTC",hasSearch:true};
 const csv=bookingReportCSV(report,scope);
 assert.ok(csv.startsWith("\uFEFF"));assert.ok(csv.endsWith("\r\n"));
 assert.ok(csv.includes('类型：=review, ""spring""')||csv.includes('Type: =review, ""spring""'));
 assert.ok(!csv.includes('desk%_tag'));assert.ok(!csv.includes('secret note'));
 await db.prepare("UPDATE bookings SET status='cancelled',cancelled_at='2027-03-14' WHERE id=?").bind(id(302)).run();
 assert.equal(bookingReportCSV(report,scope),csv);
 assert.notDeepEqual((await read(query)).totals,report.totals);
 for(const bad of ["view=all&limit=51","view=all&cursor=1%3A"+id(1),"view=all&view=past","view=all&from=2027-03-14","status=all"])await assert.rejects(()=>read(bad),e=>e.status===400,bad);
 await assert.rejects(()=>read(query,null,null),e=>e.status===401);
 assert.equal(requestAccountPolicy("POST","/api/bookings/report"),"account");
 assert.ok(!validBookingReport({...report,groups:[]},clock));
 assert.ok(!validBookingReport({...report,totals:{...report.totals,ongoing:-1}},clock));
});
test("large historic type selection returns full totals and never a truncated downloadable breakdown",async t=>{
 const {owner,read,type,add}=await fixture(t);
 for(let i=0;i<1000;i++){
  await type(id(1000+i),owner,"Historic "+i,true);
  await add(3000+i,owner,id(1000+i),clock,clock+30*MIN,"confirmed");
 }
 const report=await read("view=all&asOf="+clock);
 assert.equal(report.totals.total,1129);assert.equal(report.groups,null);assert.ok(validBookingReport(report,clock));
});

test("report type pages cover the complete snapshot and filter the whole set",()=>{
 const groups=Array.from({length:1000},(_,i)=>({title:"Appointment "+String(i).padStart(4,"0")}));
 const all=[];
 for(let page=0;page<200;page++){
   const result=bookingReportGroupPage(groups,"",page);
   assert.equal(result.matching,1000);assert.equal(result.pages,200);
   assert.equal(result.items.length,5);all.push(...result.items);
 }
 assert.deepEqual(all,groups);
 const last=bookingReportGroupPage(groups,"",999);
 assert.equal(last.page,199);assert.deepEqual(last.items,groups.slice(-5));
 assert.deepEqual(bookingReportGroupPage(groups,"  APPOINTMENT 0999  ",10),{matching:1,page:0,pages:1,items:[groups[999]]});
 assert.equal(bookingReportGroupPage(groups,"not present").matching,0);
 assert.equal(bookingReportGroupPage(null,"").pages,0);
 assert.equal(bookingReportGroupPage([{title:"Cafe\u0301"}],"CAFÉ").matching,1);
});

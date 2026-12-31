import test from "node:test";
import assert from "node:assert/strict";
import {openDatabase} from "../server/database.mjs";
import {createWorker} from "../src/worker.mjs";
import {modernBallotBody} from "./modern-response.mjs";
import {finalizedSessions,filterSeriesCalendar,selectedSeriesConflicts} from "../public/series-calendar.js";

const blocks=text=>[...text.matchAll(/^BEGIN:VEVENT\r\n[\s\S]*?^END:VEVENT\r\n/gm)].map(match=>match[0]);
const values=(text,name)=>[...text.replace(/\r\n[ \t]/g,"").matchAll(new RegExp("^"+name+":(.+)"+'\\r$',"gm"))].map(match=>match[1]);
async function setup(t){
 const db=openDatabase(), app=createWorker(async()=>null), origin="https://series.example.test";
 t.after(()=>db.close());let index=1;
 function client(){
   const jar=new Map(),ip="192.0.2."+index++;
   return async function send(path,method="GET",body,expected=200){
     body=await modernBallotBody(path,method,body,async(event)=>(await send(event)).value);
     const response=await app.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",cookie:[...jar].map(([k,v])=>k+"="+v).join("; ")},
       ...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,CLIENT_IP:ip},{});
     for(const value of response.headers.getSetCookie()){const pair=value.split(";")[0],split=pair.indexOf("=");jar.set(pair.slice(0,split),pair.slice(split+1));}
     const text=await response.text();assert.equal(response.status,expected,text);
     return {value:response.headers.get("content-type")?.includes("json")?JSON.parse(text):text,headers:response.headers};
   };
 }
 const host=client(),guest=client(),fresh=client();
 await host("/api/auth/register","POST",{name:"Local organizer",email:"organizer@example.test",password:"Calendar sample 204! Switchback"},201);
 const start=Date.now()+86400000*14, slots=Array.from({length:5},(_,i)=>new Date(start+i*86400000).toISOString());
 const create=(await host("/api/series","POST",{title:"读书会, Workshop; "+("阅读与分享".repeat(12)),location:"房间; 2, A",
   description:"第一段\\注释\n第二段, UTF-8; "+("资料".repeat(40)),timezone:"Pacific/Chatham",duration:90,sessionCount:3,slots},201)).value;
 const path="/api/series/"+create.id,first=(await guest(path)).value,ids=first.series.slots.map(x=>x.id);
 await guest(path+"/ballot","PUT",{name:"PRIVATE_GUEST_NAME",choices:Object.fromEntries(ids.map((id,index)=>[id,["yes","no","maybe","yes","no"][index]]))});
 const current=(await host(path)).value;
 await host(path+"/finalize","POST",{slotIds:ids.slice(0,3),revision:current.series.revision,candidateRevision:current.series.candidateRevision});
 const state=(await guest(path)).value;
 return {host,guest,fresh,state,path,ids};
}

test("a selected session export preserves the original complete VEVENT records, stable UIDs, UTF-8 folds and chronology",async t=>{
 const {state,path,ids,guest,fresh}=await setup(t),event=state.series;
 const full=(await guest(path+"/calendar.ics")).value;
 assert.equal(blocks(full).length,3);assert.equal(values(full,"UID").length,3);assert.deepEqual(event.finalSlots.map(id=>state.mine.choices[id]),["yes","no","maybe"]);
 const actual=filterSeriesCalendar(full,event,[ids[2],ids[0]]);
 assert.deepEqual(blocks(actual),[blocks(full)[0],blocks(full)[2]]);
 assert.deepEqual(values(actual,"UID"),[values(full,"UID")[0],values(full,"UID")[2]]);
 assert.equal(values(actual,"SUMMARY").at(-1).includes("3/3"),true);
 assert.ok(actual.startsWith("BEGIN:VCALENDAR\r\n")&&actual.endsWith("END:VCALENDAR\r\n"));
 assert.ok(actual.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
 assert.ok(!actual.includes("PRIVATE_GUEST_NAME"));
 assert.equal((await fresh(path)).value.mine,null);
 assert.equal((await fresh(path+"/calendar.ics")).value,full);
 assert.equal(filterSeriesCalendar(full,event,ids.slice(0,3)),full);
 // Preserve a calendar-level time-zone component if the full document includes it.
 const zone="BEGIN:VTIMEZONE\r\nTZID:Example/Offset\r\nBEGIN:STANDARD\r\nDTSTART:20200101T000000\r\nTZOFFSETFROM:+0000\r\nTZOFFSETTO:+0000\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n";
 const withZone=full.replace("BEGIN:VEVENT\r\n",zone+"BEGIN:VEVENT\r\n");
 assert.ok(filterSeriesCalendar(withZone,event,[ids[1]]).includes(zone));
 assert.deepEqual(finalizedSessions(event).map(s=>s.id),ids.slice(0,3));
 for(const chosen of [[],["unrelated"],[ids[4]]])assert.throws(()=>filterSeriesCalendar(full,event,chosen),e=>e.code==="calendar_selection");
 assert.throws(()=>filterSeriesCalendar(full.slice(0,-8),event,[ids[1]]),e=>e.code==="calendar_invalid");
 const uidLine=block=>block.match(/^UID:[^\r\n]*(?:\r\n[ \t][^\r\n]*)*/m)[0];
 assert.throws(()=>filterSeriesCalendar(full.replace(uidLine(blocks(full)[1]),uidLine(blocks(full)[0])),event,[ids[1]]),e=>e.code==="calendar_invalid");
});

test("details or confirmed times changing while the reader chooses must not export the wrong version",async t=>{
 const {state,path,host,guest,ids}=await setup(t),initial=state.series;
 const before=(await guest(path+"/calendar.ics")).value;
 const current=(await host(path)).value.series;
 await host(path+"/details","PUT",{title:current.title,location:"New room",description:current.description,revision:current.revision});
 const changed=(await guest(path+"/calendar.ics")).value;
 assert.throws(()=>filterSeriesCalendar(changed,initial,[ids[0]]),e=>e.code==="calendar_changed");
 const revised=(await guest(path)).value.series;
 assert.deepEqual(values(filterSeriesCalendar(changed,revised,[ids[0]]),"UID"),[values(before,"UID")[0]]);
 await host(path+"/reopen","POST",{});
 await guest(path+"/calendar.ics","GET",undefined,409);
 const open=(await host(path)).value.series;
 await host(path+"/finalize","POST",{slotIds:ids.slice(2,5),revision:open.revision,candidateRevision:open.candidateRevision});
 const final=(await guest(path)).value.series,calendar=(await guest(path+"/calendar.ics")).value;
 assert.throws(()=>filterSeriesCalendar(calendar,revised,[ids[1]]),e=>e.code==="calendar_changed");
 assert.deepEqual(blocks(filterSeriesCalendar(calendar,final,[ids[4]])),[blocks(calendar)[2]]);
 assert.deepEqual(values(calendar,"UID"),values(before,"UID"));
 assert.ok(Number(values(calendar,"SEQUENCE")[0])>Number(values(before,"SEQUENCE")[0]));
});


test("selected series conflicts are identified on absolute intervals without changing any choices",()=>{
 const slots=[
  {id:"a",start:"2027-11-07T05:00:00.000Z"},
  {id:"b",start:"2027-11-07T05:30:00.000Z"},
  {id:"c",start:"2027-11-07T06:00:00.000Z"},
  {id:"d",start:"2027-11-07T07:00:00.000Z"},
  {id:"e",start:"2027-11-07T07:20:00.000Z"},
 ], selected=new Set(["a","b","c","d"]);
 const actual=selectedSeriesConflicts(slots,selected,60);
 assert.deepEqual([...actual],[["a",["b"]],["b",["a","c"]],["c",["b"]]]);
 assert.deepEqual([...selected],["a","b","c","d"]);
 assert.equal(selectedSeriesConflicts(slots,["a","c","d"],60).size,0);
 assert.deepEqual([...selectedSeriesConflicts(slots,["d","e"],30)],[["d",["e"]],["e",["d"]]]);
 assert.equal(selectedSeriesConflicts(slots,["d","e"],20).size,0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/worker.mjs";
import { openDatabase } from "../server/database.mjs";
import { personalDateRanges } from "../src/personal-calendar.mjs";
import { indexCalendarDays } from "../public/calendar-ui.js";

const origin="https://subscription.example.invalid",day=86400000,iso=ms=>new Date(ms).toISOString();
async function harness(t){
 const DB=openDatabase(":memory:"),app=createWorker(async()=>null),env={DB,CLIENT_IP:"192.0.2.10"};
 t.after(()=>DB.close());
 const client=()=>{const jars=new Map();return async(path,method="GET",data,extra={})=>{
   const r=await app.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",cookie:[...jars].map(([k,v])=>k+"="+v).join("; "),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})}),env,{});
   for(const h of r.headers.getSetCookie()){const p=h.match(/^([^=]+)=([^;]*)/);jars.set(p[1],p[2]);}
   const txt=await r.text();return {status:r.status,headers:r.headers,data:r.headers.get("content-type")?.includes("json")?JSON.parse(txt):txt};
 };};
 const host=client(),guest=client();
 const r=await host("/api/auth/register","POST",{name:"Calendar Host",email:"calendar@example.invalid",password:"A strong passphrase 2030!"});assert.equal(r.status,201);
 return {DB,host,guest,user:r.data.user};
}
test("valid maximum availability profile reaches the authenticated route, default body limit remains unchanged",async t=>{
 const {host,guest}=await harness(t);
 const windows=Array.from({length:8},(_,i)=>[String(i*2).padStart(2,"0")+":00",String(i*2+1).padStart(2,"0")+":30"]);
 const rule={timezone:"America/New_York",weekly:Array.from({length:7},()=>windows),exceptions:Array.from({length:366},(_,i)=>({date:iso(Date.UTC(2030,0,1)+i*day).slice(0,10),windows})),version:0};
 assert.ok(Buffer.byteLength(JSON.stringify(rule))>32768);
 const changed=await host("/api/availability","PUT",rule);assert.equal(changed.status,200);assert.equal(changed.data.schedule.exceptions.length,366);
 assert.equal((await host("/api/availability")).data.schedule.exceptions.at(-1).windows.length,8);
 assert.equal((await host("/api/availability","PUT",{...rule,version:1,extra:"x".repeat(131072)})).status,413);
 const denied=await guest("/api/availability","PUT",{...rule,version:1});assert.equal(denied.status,401);
 // The larger allowance is not a global body-limit relaxation.
 const other=await host("/api/appointment-types","POST",{padding:"x".repeat(33000)});assert.equal(other.status,413);
});
test("feed polling budget is valid-token scoped and HEAD does not return a body",async t=>{
 const {host,guest,DB}=await harness(t);
 const created=await host("/api/calendar/subscription","POST",{mode:"busy",locale:"en",horizonDays:30});assert.equal(created.status,201);
 const settings=await host("/api/calendar/subscription");assert.equal(settings.status,200);assert.ok(!JSON.stringify(settings.data).includes(created.data.path));
 const path=created.data.path,miss="/feed/"+"0".repeat(64)+".ics";
 const unknown=await guest(miss);assert.equal(unknown.status,404);assert.equal(unknown.headers.get("x-robots-tag"),"noindex, nofollow, noarchive");
 const before=(await DB.prepare("SELECT count(*) AS n FROM auth_limits").first()).n;
 for(let i=0;i<8;i++)assert.equal((await guest("/feed/"+String(i).padStart(64,"0")+".ics")).status,404);
 assert.equal((await DB.prepare("SELECT count(*) AS n FROM auth_limits").first()).n,before);
 const now=Date.now(),windowCenter=Math.floor(now/300000)*300000+150000;t.mock.method(Date,"now",()=>windowCenter);
 const head=await guest(path,"HEAD");assert.equal(head.status,200);assert.equal(head.data,"");assert.equal(head.headers.get("cache-control"),"private, no-store, max-age=0");
 for(let i=0;i<59;i++)assert.equal((await guest(path)).status,200);
 const blocked=await guest(path);assert.equal(blocked.status,429);assert.ok(Number(blocked.headers.get("retry-after"))>0);
 const old=created.data.subscription;
 const changed=await host("/api/calendar/subscription","PUT",{revision:old.revision,mode:"details",locale:"en",horizonDays:30});
 assert.equal(changed.status,200);assert.notEqual(changed.data.path,path);
 assert.equal((await guest(path)).status,404);assert.equal((await guest(changed.data.path)).status,200);
 assert.equal((await host("/api/calendar/subscription","DELETE",{revision:old.revision})).status,409);
 await host("/api/calendar/subscription","DELETE",{revision:changed.data.subscription.revision});
 assert.equal((await guest(changed.data.path,"HEAD")).status,404);
});
test("exact local-day indexes match a simple interval oracle across 5,000 events, DST and skipped dates",t=>{
 const {dates}=personalDateRanges("2027-11-01","2027-12-01","America/New_York"),base=Date.UTC(2027,10,1);
 const events=Array.from({length:5000},(_,i)=>{
  const start=base+((i*2333)% (31*24*60))*60000,end=start+(1+(i*17)%1000)*60000;
  return {id:"event-"+i,start:iso(start),end:iso(end)};
 });
 const began=performance.now(),index=indexCalendarDays(events,dates),elapsed=performance.now()-began;
 for(const d of dates){
   const expected=events.filter(e=>d.ranges.some(r=>Date.parse(e.start)<Date.parse(r.end)&&Date.parse(e.end)>Date.parse(r.start))).map(e=>e.id).sort();
   assert.deepEqual(index.get(d.date).map(e=>e.id).sort(),expected);
 }
 const apia=personalDateRanges("2011-12-29","2012-01-01","Pacific/Apia").dates;
 const spanning={id:"across-skip",start:"2011-12-29T09:00:00.000Z",end:"2012-01-01T09:00:00.000Z"};
 const skip=indexCalendarDays([spanning],apia);
 assert.deepEqual(skip.get("2011-12-30"),[]);assert.equal(skip.get("2011-12-29").length,1);assert.equal(skip.get("2011-12-31").length,1);
 const split=[{date:"2027-01-01",ranges:[{start:"2027-01-01T00:00:00Z",end:"2027-01-01T12:00:00Z"},{start:"2027-01-01T13:00:00Z",end:"2027-01-02T00:00:00Z"}]}];
 const cross={id:"cross",start:"2027-01-01T01:00:00Z",end:"2027-01-01T14:00:00Z"};
 const touching={id:"touching",start:"2027-01-01T12:00:00Z",end:"2027-01-01T13:00:00Z"};
 assert.deepEqual(indexCalendarDays([cross,touching],split).get("2027-01-01"),[cross]);
 t.diagnostic("Local 5,000-event exact interval index build: "+elapsed.toFixed(2)+"ms; no remote/visual performance claim.");
});

test("an in-flight month navigation and subscription lookup never access DOM after route departure",async()=>{
 const {renderCalendar}=await import("../public/calendar-ui.js");
 const {state,setAuthenticatedUser}=await import("../public/ui.js");
 const account="a".repeat(32),oldIdentity={user:state.user,identityKnown:state.identityKnown,accountEpoch:state.accountEpoch};
 const savedFetch=globalThis.fetch,originalDocument=Object.getOwnPropertyDescriptor(globalThis,"document"),
   originalLocation=Object.getOwnPropertyDescriptor(globalThis,"location");
 setAuthenticatedUser({id:account});
 Object.defineProperty(globalThis,"location",{value:new URL("https://calendar.example.invalid/calendar"),configurable:true});
 let alive=true,lateDOM=0,monthRequest=0,navReject,subscriptionResolve;
 const check=()=>{if(!alive){lateDOM++;throw Error("Stale route touched unmounted DOM");}};
 function node(){return {disabled:false,value:"UTC",dataset:{},focus(){check();},hasAttribute(){check();return false;},setAttribute(){check();},removeAttribute(){check();},addEventListener(){check();}};}
 const controls={"#cal-prev":node(),"#cal-next":node(),"#cal-today":node(),"#cal-zone":node(),"#cal-date-toggle":node(),"#cal-date-form":node(),"#cal-specific-date":node()};
 const sampleDay=node(),downloadNode=node();sampleDay.dataset.day="2027-01-01";
 const panel={...node(),querySelectorAll(){check();return [...Object.values(controls),sampleDay];}};
 let html="";
 const main={...node(),get innerHTML(){check();return html;},set innerHTML(v){check();html=v;},firstElementChild:null};
 const doc={
   activeElement:null,
   querySelector(s){check();if(s==="#main")return main;if(s===".calendar-panel")return panel;if(s==="#download-calendar")return downloadNode;return controls[s]??null;},
   querySelectorAll(s){check();return s==="[data-day]"?[sampleDay]:[];},
   getElementById(){check();return null;},
   set title(v){check();}
 };
 Object.defineProperty(globalThis,"document",{value:doc,configurable:true});
 const scopedResponse=body=>Response.json(body,{headers:{"X-RL-Account":account}});
 globalThis.fetch=(path,opts)=>{
   if(new URL(path).pathname==="/api/me"){assert.equal(opts.headers["X-RL-Context"],"1");return Promise.resolve(Response.json({user:{id:account}}));}
   assert.equal(opts.headers["X-RL-Context"],"1");
   assert.equal(opts.headers["X-RL-Expected-Account"],account);
   const url=new URL(path);
   if(url.pathname==="/api/calendar/subscription")return new Promise(resolve=>{subscriptionResolve=resolve;});
   if(url.pathname==="/api/calendar"&&url.search){
      monthRequest++;
      if(monthRequest===1)return Promise.resolve(scopedResponse({events:[],dateRanges:[]}));
      return new Promise((resolve,reject)=>{navReject=reject;});
   }
   throw Error("Unexpected request");
 };
 try{
   await renderCalendar(()=>alive);
   assert.ok(html.includes("calendar-panel"));
   controls["#cal-next"].onclick();
   await Promise.resolve();
   assert.ok(navReject);assert.ok(Object.values(controls).every(x=>x.disabled));assert.equal(sampleDay.disabled,true);
   alive=false;
   navReject(new TypeError("simulated network failure"));
   subscriptionResolve(scopedResponse({subscription:null}));
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(lateDOM,0);assert.equal(monthRequest,2);
 }finally{
   globalThis.fetch=savedFetch;Object.assign(state,oldIdentity);
   if(originalLocation)Object.defineProperty(globalThis,"location",originalLocation);else delete globalThis.location;
   if(originalDocument)Object.defineProperty(globalThis,"document",originalDocument);else delete globalThis.document;
 }
});

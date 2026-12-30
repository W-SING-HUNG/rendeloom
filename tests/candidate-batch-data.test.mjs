import test from "node:test";
import assert from "node:assert/strict";
import {
  isCandidateDate, monthCells, shiftCalendarMonth, keyboardCalendarDate, planCandidateBatch
} from "../public/candidate-batch-data.js";
import { wallToISO } from "../public/ui.js";
import { setLocale, locale } from "../public/i18n.js";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

const fixedNow=Date.parse("2026-12-01T00:00:00Z");
const plan=options=>planCandidateBatch({timezone:"UTC",now:fixedNow,...options});
const dayMs=86400000;
const days=(first,n)=>Array.from({length:n},(_,i)=>new Date(Date.parse(first+"T00:00:00Z")+i*dayMs).toISOString().slice(0,10));
const stamps=result=>result.add.map(x=>x.start);
const hasError=(result,code,date,time)=>result.errors.some(e=>e.code===code&&
  (date===undefined||e.date===date)&&(time===undefined||e.time===time));

test("civil dates validate exact Gregorian days; month grids stay Monday-first across leap years and range edges",()=>{
  for(const d of ["1000-01-01","2027-02-28","2028-02-29","2400-02-29","9998-12-31"])assert.ok(isCandidateDate(d),d);
  for(const d of ["0999-12-31","9999-01-01","2027-02-29","2027-02-30","2100-02-29",
    "2027-00-01","2027-13-01","2027-04-31","2027-01-00","2027-1-01","2027-01-01T00:00:00Z",null,20270101])
    assert.ok(!isCandidateDate(d),String(d));
  const feb=monthCells("2027-02");
  assert.equal(feb.length,28);assert.equal(feb[0],"2027-02-01");assert.equal(feb.at(-1),"2027-02-28");
  const leap=monthCells("2028-02");assert.equal(leap.length,35);assert.ok(leap.includes("2028-02-29"));
  assert.equal(leap[0],"2028-01-31");
  const may=monthCells("2027-05");assert.equal(may.length,42);assert.equal(may[0],"2027-04-26");assert.equal(may.at(-1),"2027-06-06");
  for(const m of ["1000-01","9998-12","2028-12","2028-01"]){
    const dates=monthCells(m);assert.ok(dates.length%7===0);
    for(const [i,date] of dates.entries())if(date){
      assert.ok(isCandidateDate(date));assert.equal((new Date(date+"T00:00:00Z").getUTCDay()+6)%7,i%7);
    }
  }
  assert.ok(monthCells("1000-01").some(x=>x===null));assert.ok(monthCells("9998-12").some(x=>x===null));
  assert.deepEqual(monthCells("2027-13"),[]);assert.deepEqual(monthCells(null),[]);
});

test("calendar month and keyboard navigation clamp leap days, preserve week boundaries, and never leave supported dates",()=>{
  assert.equal(shiftCalendarMonth("2027-12",1),"2028-01");
  assert.equal(shiftCalendarMonth("2028-01",-1),"2027-12");
  assert.equal(shiftCalendarMonth("2028-06",-18),"2026-12");
  assert.equal(shiftCalendarMonth("9998-12",1),null);
  assert.equal(shiftCalendarMonth("1000-01",-1),null);
  assert.equal(shiftCalendarMonth("2027-02",0.5),null);
  assert.equal(shiftCalendarMonth("2027-02",Number.MAX_SAFE_INTEGER),null);
  const nav=keyboardCalendarDate;
  assert.equal(nav("2028-01-31","PageDown"),"2028-02-29");
  assert.equal(nav("2027-01-31","PageDown"),"2027-02-28");
  assert.equal(nav("2028-03-31","PageUp"),"2028-02-29");
  assert.equal(nav("2028-02-29","PageDown",true),"2029-02-28");
  assert.equal(nav("2028-02-29","PageUp",true),"2027-02-28");
  assert.equal(nav("2027-12-31","ArrowRight"),"2028-01-01");
  assert.equal(nav("2028-01-01","ArrowLeft"),"2027-12-31");
  assert.equal(nav("2028-02-29","ArrowUp"),"2028-02-22");
  assert.equal(nav("2028-02-29","ArrowDown"),"2028-03-07");
  assert.equal(nav("2028-02-29","Home"),"2028-02-28");
  assert.equal(nav("2028-02-29","End"),"2028-03-05");
  assert.equal(nav("1000-01-01","ArrowLeft"),null);
  assert.equal(nav("9998-12-31","ArrowRight"),null);
  assert.equal(nav("2027-01-01","Enter"),null);
  assert.equal(nav("2027-02-30","PageUp"),null);
});

test("batch expands nonconsecutive dates across years and arbitrary-minute quarter-hour zones deterministically",()=>{
  const dates=Object.freeze(["2028-02-29","2027-12-31","2028-02-29","2028-06-05"]);
  const times=Object.freeze(["23:41","08:17","08:17"]);
  const options=Object.freeze({dates,times,timezone:"Asia/Kathmandu",now:fixedNow});
  const first=planCandidateBatch(options);
  assert.equal(first.ok,true);assert.equal(first.requestedCount,6);assert.equal(first.inputDuplicateCount,2);
  assert.equal(first.additionalCount,6);assert.equal(first.finalCount,6);
  assert.deepEqual(stamps(first),[
    "2027-12-31T02:32:00.000Z","2027-12-31T17:56:00.000Z",
    "2028-02-29T02:32:00.000Z","2028-02-29T17:56:00.000Z",
    "2028-06-05T02:32:00.000Z","2028-06-05T17:56:00.000Z"
  ]);
  const reversed=planCandidateBatch({...options,dates:[...dates].reverse(),times:[...times].reverse()});
  assert.deepEqual(reversed,first);
  const original=locale();
  try {setLocale("en");assert.deepEqual(planCandidateBatch(options),first);}
  finally{setLocale(original);}
  assert.deepEqual(plan({dates:["2027-01-02"],times:["00:00","23:59"],timezone:"Pacific/Chatham"}).add,
    [{date:"2027-01-02",time:"00:00",start:"2027-01-01T10:15:00.000Z"},
     {date:"2027-01-02",time:"23:59",start:"2027-01-02T10:14:00.000Z"}]);
});

test("append preserves incomplete and duplicate existing rows, excludes only explicit withdrawal IDs and deduplicates newly selected instants",()=>{
  const existing=Object.freeze([
    Object.freeze({id:"a",start:"2027-01-02T09:00:00.000Z"}),
    Object.freeze({id:"b",start:"2027-01-02T10:00:00+01:00"}),
    "2027-01-02T10:00:00Z",
    Object.freeze({start:null}),
    Object.freeze({id:"withdraw",start:"2027-01-03T09:00:00.000Z"})
  ]);
  const result=plan({dates:["2027-01-03","2027-01-02"],times:["10:00","09:00"],existing,
    removalIds:["withdraw","already-missing"],published:true,max:6});
  assert.equal(result.ok,true);assert.equal(result.existingCount,5);assert.equal(result.retainedCount,4);
  assert.equal(result.removedCount,1);assert.equal(result.retainedDuplicateCount,1);
  assert.equal(result.duplicateCount,2);assert.equal(result.finalCount,6);
  assert.deepEqual(stamps(result),["2027-01-03T09:00:00.000Z","2027-01-03T10:00:00.000Z"]);
  assert.equal(existing[4].start,"2027-01-03T09:00:00.000Z");
  const all=plan({dates:["2027-01-02"],times:["09:00"],existing});
  assert.equal(all.ok,true);assert.deepEqual(all.add,[]);assert.equal(all.duplicateCount,1);
  assert.equal(all.finalCount,5);
  const invalidRemoval=plan({dates:["2027-01-02"],times:["09:00"],existing,removalIds:[undefined]});
  assert.equal(invalidRemoval.ok,false);assert.equal(invalidRemoval.retainedCount,5);
  assert.ok(hasError(invalidRemoval,"invalid_batch_context"));
});

test("capacity is checked against the exact deduplicated total, with explicit creation-only replacement and no silent clipping",()=>{
  const dates=days("2027-01-01",32);
  const existing=["2027-01-01T09:00:00Z","2027-04-01T09:00:00Z"];
  const exact=plan({dates,times:["09:00"],existing:existing.slice(0,1)});
  assert.equal(exact.ok,true);assert.equal(exact.finalCount,32);assert.equal(exact.add.length,31);
  const over=plan({dates,times:["09:00"],existing});
  assert.equal(over.ok,false);assert.deepEqual(over.add,[]);
  assert.equal(over.finalCount,33);assert.equal(over.additionalCount,31);assert.equal(over.duplicateCount,1);
  assert.deepEqual(over.errors,[{code:"candidate_limit",min:2,max:32,finalCount:33}]);
  const seriesDates=days("2027-01-01",9),seriesTimes=["09:00","09:37"];
  const series=plan({dates:seriesDates,times:seriesTimes,min:3,max:18,mode:"replace",existing});
  assert.equal(series.ok,true);assert.equal(series.retainedCount,0);assert.equal(series.finalCount,18);
  const seriesOver=plan({dates:seriesDates,times:seriesTimes,min:3,max:18,existing});
  assert.equal(seriesOver.ok,false);assert.equal(seriesOver.finalCount,19);assert.deepEqual(seriesOver.add,[]);
  const first=plan({dates:["2027-01-01"],times:["08:00"],min:3,max:18});
  assert.equal(first.ok,true);assert.equal(first.finalCount,1);
  for(const min of [2,3,5]){
    const replacement=plan({dates:["2027-01-01"],times:["08:00"],mode:"replace",min,max:18,existing:[{start:null}]});
    assert.equal(replacement.ok,false);assert.equal(replacement.finalCount,1);assert.deepEqual(replacement.add,[]);
    assert.ok(hasError(replacement,"candidate_limit"));
  }
  const forbidden=plan({dates:["2027-01-01","2027-01-02"],times:["08:00"],mode:"replace",published:true,existing});
  assert.equal(forbidden.ok,false);assert.ok(hasError(forbidden,"invalid_batch_mode"));
  const nearOver=plan({dates:days("2027-01-01",33),times:["09:00"],existing:exact.add});
  assert.equal(nearOver.ok,false);assert.equal(nearOver.requestedCount,33);assert.equal(nearOver.finalCount,null);
  assert.equal(nearOver.additionalCount,0);assert.deepEqual(nearOver.add,[]);
  const huge=plan({dates:days("2027-01-01",33),times:Array.from({length:33},(_,i)=>"09:"+String(i).padStart(2,"0"))});
  assert.equal(huge.ok,false);assert.equal(huge.requestedCount,1089);assert.equal(huge.finalCount,null);
  assert.deepEqual(huge.add,[]);assert.ok(hasError(huge,"candidate_limit"));
});

test("invalid calendar cells, incomplete times, elapsed instants and response deadlines fail atomically with precise affected values",()=>{
  const now=Date.parse("2027-01-02T09:00:00Z");
  const result=planCandidateBatch({dates:["2027-01-02","2027-02-30","2027-01-02"],
    times:["09:00","09:01","24:00","7:30"],timezone:"UTC",now});
  assert.equal(result.ok,false);assert.deepEqual(result.add,[]);
  assert.ok(hasError(result,"invalid_date","2027-02-30"));
  assert.ok(hasError(result,"invalid_time",undefined,"24:00"));
  assert.ok(hasError(result,"invalid_time",undefined,"7:30"));
  assert.ok(hasError(result,"past_time","2027-01-02","09:00"));
  assert.equal(result.additionalCount,1);assert.equal(result.finalCount,1);
  assert.ok(hasError(plan({dates:[],times:["12:30"]}),"dates_required"));
  assert.ok(hasError(plan({dates:["2027-01-01"],times:[]}),"times_required"));
  assert.ok(hasError(plan({dates:["2027-01-01"],times:["09:00"],timezone:"+03:00"}),"invalid_timezone"));
  const deadline="2027-01-03T10:00:00Z";
  const blocked=plan({dates:["2027-01-03"],times:["09:59","10:00"],replyDeadline:deadline});
  assert.equal(blocked.ok,false);assert.deepEqual(blocked.add,[]);
  assert.ok(hasError(blocked,"before_deadline","2027-01-03","09:59"));assert.equal(blocked.finalCount,1);
  const retained=plan({dates:["2027-01-03"],times:["09:59","10:00"],replyDeadline:deadline,
    existing:["2027-01-03T09:59:00Z"],published:true});
  assert.equal(retained.ok,true);assert.equal(retained.duplicateCount,1);
  assert.deepEqual(stamps(retained),["2027-01-03T10:00:00.000Z"]);
  const far=plan({dates:["9998-12-31"],times:["23:59"],timezone:"America/Adak"});
  assert.ok(hasError(far,"invalid_date","9998-12-31","23:59"));
  assert.equal(plan({dates:["9998-12-31"],times:["23:59"]}).add[0].start,"9998-12-31T23:59:00.000Z");
});

test("DST folds and missing wall times are individually reported across New York and half-hour Lord Howe; locale-independent codes",()=>{
  const cases=[
    {timezone:"America/New_York",dates:["2027-03-14","2027-11-07"],times:["01:30","02:30"],
      missing:["2027-03-14","02:30"],fold:["2027-11-07","01:30"]},
    {timezone:"Australia/Lord_Howe",dates:["2027-04-04","2027-10-03"],times:["01:45","02:15"],
      missing:["2027-10-03","02:15"],fold:["2027-04-04","01:45"]}
  ];
  const old=locale();
  try {
    for(const language of ["zh","en"]){
      setLocale(language);
      for(const sample of cases){
        const result=plan(sample);
        assert.equal(result.ok,false);assert.deepEqual(result.add,[]);assert.equal(result.errors.length,2);
        assert.ok(hasError(result,"nonexistent_wall_time",...sample.missing));
        assert.ok(hasError(result,"ambiguous_wall_time",...sample.fold));
        assert.equal(result.additionalCount,2);
        assert.equal(result.errors.every(e=>typeof e.message==="string"&&e.message.length>0),true);
      }
      assert.throws(()=>wallToISO("2027-11-07","01:30","America/New_York"),
        error=>error.code==="ambiguous_wall_time" && !!error.message);
    }
  }finally{setLocale(old);}
});

test("actual poll and series candidate write accepts the batch plan; explicitly re-added same time gets a new ID and old ballots stay intact",async t=>{
  const db=openDatabase(),worker=createWorker(async()=>null),origin="https://batch.example.invalid";
  t.after(()=>db.close());
  let seq=0;
  const client=()=>{
    const jar=new Map(),ip="192.0.2."+ ++seq;
    return async(path,method="GET",body,status=200)=>{
      const response=await worker.fetch(new Request(origin+path,{method,headers:{origin,"content-type":"application/json",
        cookie:[...jar].map(([a,b])=>a+"="+b).join("; ")},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,CLIENT_IP:ip});
      for(const h of response.headers.getSetCookie()){const v=h.split(";")[0],i=v.indexOf("=");jar.set(v.slice(0,i),v.slice(i+1));}
      const result=await response.json();assert.equal(response.status,status,method+" "+path+" "+JSON.stringify(result));return result;
    };
  };
  const host=client(),guest=client();
  const owner=(await host("/api/auth/register","POST",{name:"Planning host",email:"batch-host@example.invalid",password:"Tall Garden River 380!"},201)).user;
  const upcoming=new Date(Date.now()+7*dayMs).toISOString().slice(0,10),dates=days(upcoming,4);
  const creation=planCandidateBatch({dates:dates.slice(0,3),times:["09:37"],timezone:"UTC",mode:"replace",min:3,max:18});
  assert.equal(creation.ok,true);
  for(const [table,kind,extra] of [["polls","poll",{}],["series","series",{sessionCount:2}]]){
    const base="/api/"+table,created=await host(base,"POST",{title:"Batch planning",timezone:"UTC",duration:30,
      slots:stamps(creation),expectedAccount:owner.id,...extra},201);
    const id=kind==="poll"?created.poll.id:created.id,path=base+"/"+id;
    const event=(await host(path))[kind];await guest(path);
    const initial=Object.fromEntries(event.slots.map((slot,i)=>[slot.id,i===0?"maybe":"yes"]));
    await guest(path+"/ballot","PUT",{candidateRevision:event.candidateRevision,responseId:null,name:"Participant",choices:initial});
    const removed=event.slots[0];
    const update=planCandidateBatch({dates:[dates[0],dates[3]],times:["09:37"],timezone:"UTC",existing:event.slots,
      removalIds:[removed.id],published:true,max:kind==="poll"?32:18,min:kind==="poll"?2:3});
    assert.equal(update.ok,true);assert.equal(update.finalCount,4);assert.equal(update.add[0].start,removed.start);
    await host(path+"/candidates","PUT",{revision:event.candidateRevision,expectedAccount:owner.id,add:stamps(update),remove:[removed.id]});
    const after=(await host(path))[kind],mine=(await guest(path)).mine;
    assert.equal(after.slots.length,4);
    const readded=after.slots.find(s=>s.start===removed.start);
    assert.notEqual(readded.id,removed.id);assert.ok(after.withdrawnSlots.some(s=>s.id===removed.id));
    assert.ok(!Object.hasOwn(mine.choices,readded.id));assert.ok(!Object.hasOwn(mine.choices,removed.id));
    for(const keep of event.slots.slice(1))assert.equal(mine.choices[keep.id],"yes");
    const ballotTable=kind==="poll"?"ballots":"series_ballots";
    const stored=await db.prepare("SELECT choices FROM "+ballotTable+" WHERE id=?").bind(mine.id).first("choices");
    assert.equal(JSON.parse(stored)[removed.id],"maybe");
  }
});

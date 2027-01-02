import test from "node:test";
import { createAvailability } from "../src/availability-engine.mjs";
import assert from "node:assert/strict";
import { copyWeekHours, undoWeekHours, sameDayHours } from "../public/availability-week-copy.js";

test("each weekday and every selection of other days is independent, reversible and local to the selection",()=>{
  for(let source=0;source<7;source++)for(let mask=0;mask<128;mask++){
    const weekly=Array.from({length:7},(_,i)=>i===6?[]:[[String(i+8).padStart(2,"0")+":00","16:00"]]);
    const old=structuredClone(weekly),targets=weekly.map((_,i)=>i).filter(i=>mask & (1<<i));
    const normalized=structuredClone(weekly[source]);
    const changes=copyWeekHours(weekly,source,normalized,[...targets,...targets,7,-1,"2"]);
    for(let i=0;i<7;i++){
      assert.deepEqual(weekly[i],targets.includes(i)?normalized:old[i]);
      if(changes.some(c=>c.day===i))assert.notEqual(weekly[i],normalized);
    }
    assert.equal(undoWeekHours(weekly,changes),0);assert.deepEqual(weekly,old);
  }
});

test("split, reordered and midnight-ending local hours are not mistaken for an edit",()=>{
  const source=[["08:00","12:00"],["16:00","24:00"]],same=[...source].reverse();
  const weekly=[[],source,[],[],same,[],[]],changes=copyWeekHours(weekly,1,source,[1,2,3,4]);
  assert.deepEqual(changes.map(c=>c.day),[2,3]);
  weekly[2][0][0]="09:30";weekly[3].reverse();
  assert.equal(weekly[1][0][0],"08:00");assert.equal(changes[0].after[0][0],"08:00");
  assert.equal(undoWeekHours(weekly,changes),1);
  assert.equal(weekly[2][0][0],"09:30");assert.deepEqual(weekly[3],[]);
  assert(sameDayHours(weekly[4],source));
});

test("copied weekly hours stay local across both New York clock changes and respect specific dates",()=>{
  const weekly=[[],[["01:00","04:00"]],[],[],[],[],[]];
  copyWeekHours(weekly,1,weekly[1],[0]);
  const type={step:30,duration:30,bufferBefore:0,bufferAfter:0};
  const slots=(date,exceptions=[])=>createAvailability({timezone:"America/New_York",weekly,exceptions})
    .getCandidates(date,type).map(x=>new Date(x.start).toISOString().slice(11,16)).sort();
  assert.deepEqual(slots("2027-03-14"),["06:00","06:30","07:00","07:30"]);
  assert.deepEqual(slots("2027-11-07"),["05:00","05:30","06:00","06:30","07:00","07:30","08:00","08:30"]);
  assert.deepEqual(slots("2027-11-07",[{date:"2027-11-07",windows:[]}]),[]);
});

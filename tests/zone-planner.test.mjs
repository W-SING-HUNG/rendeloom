import test from "node:test";
import assert from "node:assert/strict";
import {localSpan,workingTime} from "../public/zone-hours.js";
import {wallInstants} from "../public/iana-clock.js";
import {wallToISO} from "../public/ui.js";
const all=[0,1,2,3,4,5,6], weekdays=[1,2,3,4,5];
const fits=(ms,duration,start,end,zone="UTC",days=all)=>workingTime(Date.parse(ms),duration,{zone,start,end,days});
test("the candidate converter and service agree about folds, gaps and quarter-hours",()=>{
  for(const [wall,zone,count] of [
    ["2031-03-09T02:30:00","America/New_York",0],["2031-11-02T01:30:00","America/New_York",2],
    ["2025-04-06T01:45:00","Australia/Lord_Howe",2],["2011-12-30T12:00:00","Pacific/Apia",0],
    ["2031-03-09T02:30:00","Asia/Kathmandu",1],["2032-02-29T12:01:00","Pacific/Chatham",1]]){
    const possible=wallInstants(wall,zone);assert.equal(possible.length,count,[wall,zone]);
    const convert=()=>wallToISO(wall.slice(0,10),wall.slice(11,16),zone);
    if(count===1)assert.equal(convert(),new Date(possible[0]).toISOString());
    else assert.throws(convert,{code:count?"ambiguous_wall_time":"nonexistent_wall_time"});
  }
});
test("covers the complete duration with a half-open end and overnight weekdays",()=>{
  assert.equal(fits("2030-06-03T16:30Z",30,"09:00","17:00","UTC",weekdays),true);
  assert.equal(fits("2030-06-03T16:30Z",31,"09:00","17:00","UTC",weekdays),false);
  assert.equal(fits("2030-06-08T01:30Z",30,"22:00","02:00","UTC",[5]),true);
  assert.equal(fits("2030-06-08T01:30Z",31,"22:00","02:00","UTC",[5]),false);
  assert.equal(fits("2030-06-08T22:30Z",30,"22:00","02:00","UTC",[5]),false);
  assert.equal(fits("2030-06-03T16:30Z",30,"09:00","09:00"),null);
  assert.equal(fits("2030-06-03T09:00Z",600,"09:00","19:00"),true);
  assert.equal(fits("2030-06-03T09:00Z",1440,"09:00","19:00"),false);
});
test("a clock change inside the meeting cannot hide out-of-hours minutes",()=>{
  assert.equal(fits("2031-11-02T05:50Z",20,"01:05","01:55","America/New_York"),false);
  assert.equal(fits("2031-11-02T05:50Z",20,"01:00","02:00","America/New_York"),true);
  assert.equal(fits("2031-03-09T06:50Z",20,"01:40","03:11","America/New_York"),true);
  assert.equal(fits("2011-12-30T09:55Z",10,"22:00","02:00","Pacific/Apia",[4]),false);
  const v=localSpan(Date.parse("2025-04-05T14:55Z"),10,"Australia/Lord_Howe");
  assert.equal(v.start.slice(11,16),"01:55");assert.equal(v.end.slice(11,16),"01:35");
  assert.equal(v.startOffset-v.endOffset,1800000);
});

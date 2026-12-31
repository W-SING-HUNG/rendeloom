import test from "node:test";
import assert from "node:assert/strict";
import {localSpan,workingTime,commonWorkingStarts} from "../public/zone-hours.js";
import {wallInstants} from "../public/iana-clock.js";
import {wallToISO} from "../public/ui.js";
import {discoverWorkingCandidates} from "../public/zone-planner.js";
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

const rule=(zone,start="09:00",end="17:00",days=weekdays)=>({zone,start,end,days});
const search=(overrides={})=>({date:"2027-01-18",timezone:"UTC",duration:60,
  rules:[rule("UTC"),rule("Europe/London"),rule("America/New_York")],stepMinutes:15, ...overrides});
const times=r=>r.starts.map(x=>x.time);
test("finds only full-duration common starts for chosen working hours and granularity",()=>{
  assert.deepEqual(times(commonWorkingStarts(search())),
    ["14:00","14:15","14:30","14:45","15:00","15:15","15:30","15:45","16:00"]);
  assert.deepEqual(times(commonWorkingStarts(search({stepMinutes:60}))),["14:00","15:00","16:00"]);
  assert.deepEqual(times(commonWorkingStarts(search({duration:180}))),["14:00"]);
  assert.equal(commonWorkingStarts(search({duration:181})).reason,"no_match");
  const precise=search({rules:[rule("UTC","09:05","09:15",all),rule("Europe/London","09:05","09:15",all)],duration:10});
  assert.equal(commonWorkingStarts(precise).reason,"no_match");
  assert.deepEqual(times(commonWorkingStarts({...precise,stepMinutes:5})),["09:05"]);
  assert.equal(commonWorkingStarts(search({rules:[rule("UTC"),rule("Asia/Tokyo"),rule("America/New_York")]})).reason,"no_match");
  assert.equal(commonWorkingStarts(search({date:"2027-02-29"})).reason,"invalid_date");
  assert.equal(commonWorkingStarts(search({stepMinutes:1})).reason,"invalid_context");
  assert.equal(commonWorkingStarts(search({rules:[rule("UTC")]})).reason,"regions_required");
  assert.equal(commonWorkingStarts(search({rules:[rule("UTC"),rule("Asia/Tokyo","09:00","09:00")]})).reason,"invalid_rules");
  assert.equal(commonWorkingStarts(search({rules:[rule("UTC"),rule("Asia/Tokyo","09:00","17:00",[])]})).reason,"invalid_rules");
});

test("common starts agree with individual civil and full-duration checks around clock boundaries",()=>{
  // A bounded grid-by-grid oracle uses the established exact converter and
  // full-duration checker rather than the new interval intersection.
  const wide=z=>rule(z,"00:00","23:59",all);
  const cases=[
    search({date:"2031-03-09",timezone:"America/New_York",rules:[wide("America/New_York"),wide("UTC")],duration:45}),
    search({date:"2031-11-02",timezone:"America/New_York",rules:[wide("America/New_York"),wide("UTC")],duration:45}),
    search({date:"2025-04-06",timezone:"Australia/Lord_Howe",rules:[wide("Australia/Lord_Howe"),wide("UTC")],duration:35}),
    search({date:"2025-10-05",timezone:"Australia/Lord_Howe",rules:[wide("Australia/Lord_Howe"),wide("UTC")],duration:35}),
    search({date:"2011-12-30",timezone:"Pacific/Apia",rules:[wide("Pacific/Apia"),wide("UTC")]}),
    search({date:"2011-12-30",timezone:"UTC",rules:[wide("UTC"),rule("Pacific/Apia","22:00","02:00",[4])],duration:10}),
    search({date:"2031-11-02",timezone:"UTC",rules:[wide("UTC"),rule("America/New_York","01:00","02:00",all)],duration:20}),
    search({date:"2031-11-02",timezone:"UTC",rules:[wide("UTC"),rule("America/New_York","01:05","01:55",all)],duration:20}),
    search({date:"2031-03-09",timezone:"UTC",rules:[wide("UTC"),rule("America/New_York","01:40","03:11",all)],duration:20}),
    search({date:"2030-06-08",timezone:"UTC",rules:[rule("UTC","22:00","02:00",[5]),wide("Asia/Kathmandu")],duration:30}),
    search({date:"2032-02-29",timezone:"Asia/Kathmandu",rules:[wide("Asia/Kathmandu"),wide("Pacific/Chatham"),wide("UTC")],duration:120}),
    search({date:"2030-06-03",timezone:"Pacific/Chatham",rules:[wide("Pacific/Chatham"),wide("Asia/Kathmandu"),wide("UTC")],duration:480,stepMinutes:30}),
    search({date:"2030-06-03",timezone:"UTC",rules:[rule("UTC","09:00","17:00",all),wide("Europe/London")],duration:1440}),
  ];
  for(const config of cases){
    const expected=[];
    for(let m=0;m<1440;m+=config.stepMinutes){
      const time=String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
      let start;
      try{start=wallToISO(config.date,time,config.timezone);}catch{continue;}
      if(config.rules.every(r=>workingTime(Date.parse(start),config.duration,r)===true))
        expected.push({date:config.date,time,start});
    }
    assert.deepEqual(commonWorkingStarts(config).starts,expected,[config.date,config.timezone]);
  }
});

test("recommendations obey the same append rules, never duplicating or ignoring time constraints",()=>{
  const config={...search(),now:0,min:2,max:32};
  const found=discoverWorkingCandidates(config);
  assert.equal(found.options.length,9);
  assert.equal(found.matching,9);
  const excluded=discoverWorkingCandidates({...config,existing:[found.options[0].start],replyDeadline:"2027-01-18T15:00:00Z"});
  assert.deepEqual(excluded.options.map(x=>x.time),["15:00","15:15","15:30","15:45","16:00"]);
  assert.equal(discoverWorkingCandidates({...config,existing:found.options.map(x=>x.start)}).reason,"already_added");
  assert.equal(discoverWorkingCandidates({...config,existing:Array(32).fill(null)}).reason,"candidate_limit");
  assert.equal(discoverWorkingCandidates({...config,replyDeadline:"2027-01-18T16:30:00Z"}).reason,"before_deadline");
  assert.equal(discoverWorkingCandidates({...config,now:Date.parse("2027-01-18T17:00:00Z")}).reason,"past_time");
  assert.equal(discoverWorkingCandidates({...config,now:Date.parse("2027-01-18T15:45:00Z")}).options[0].time,"16:00");
  const series=discoverWorkingCandidates({...config,min:3,max:18,existing:Array(17).fill(null)});
  assert.equal(series.options.length,9); // each remains an alternative, not an implicit bulk addition
  assert.equal(discoverWorkingCandidates({...config,min:3,max:18,existing:Array(18).fill(null)}).reason,"candidate_limit");
});

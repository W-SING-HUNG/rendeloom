import test from 'node:test';
import assert from 'node:assert/strict';
import {createAvailability,validateSchedule,defaultSchedule,availableSlots,dateAt} from '../src/availability-engine.mjs';
const day=86400000,mins=60000;
const universal=(zone,win=[['00:00','24:00']])=>({timezone:zone,weekly:Array.from({length:7},()=>win),exceptions:[]});
const type={duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0};
const starts=slots=>slots.map(s=>new Date(s.start).toISOString().slice(0,16));
const ms=s=>Date.parse(s);
test('weekly defaults, overrides and ordered, non-overlapping rule validation',()=>{
 const d=defaultSchedule();assert.deepEqual(d.weekly[0],[]);assert.deepEqual(d.weekly[1],[['09:00','17:00']]);
 const s=validateSchedule({...d,timezone:'Asia/Kathmandu',exceptions:[{date:'2028-02-29',windows:[]},{date:'2028-02-28',windows:[['14:00','15:00'],['09:00','10:00']]}]});
 assert.deepEqual(s.exceptions[0].windows,[['09:00','10:00'],['14:00','15:00']]);
 const e=createAvailability(s);assert.equal(e.getCandidates('2028-02-29',type).length,0);assert.equal(e.getCandidates('2028-02-28',type).length,4);
 assert.throws(()=>validateSchedule({...d,timezone:'Bad/Zone'}));assert.throws(()=>validateSchedule({...d,exceptions:[{date:'2027-02-29',windows:[]}]}));
 assert.throws(()=>validateSchedule({...d,exceptions:[{date:'2027-01-01',windows:[['10:00','12:00'],['11:30','13:00']]}]}));
 assert.throws(()=>validateSchedule({...d,weekly:[[],[],[],[],[],[],[['22:00','02:00']]]}));
});
test('spring gap skips missing wall time; autumn fold supplies two distinct UTC times',()=>{
 const e=createAvailability(universal('America/New_York',[['00:30','04:00']]));
 assert.deepEqual(starts(e.getCandidates('2027-03-14',type)),['2027-03-14T05:30','2027-03-14T06:00','2027-03-14T06:30','2027-03-14T07:00','2027-03-14T07:30']);
 const fall=starts(e.getCandidates('2027-11-07',type));assert.equal(fall.length,9);assert.ok(fall.includes('2027-11-07T05:30'));assert.ok(fall.includes('2027-11-07T06:30'));
 const [a,b]=e.dateRanges('2027-11-07')[0];assert.equal(b-a,25*3600000);
 const [c,d]=e.dateRanges('2027-03-14')[0];assert.equal(d-c,23*3600000);
});
test('Lord Howe half-hour shift and Apia deleted day, no local 02:00 fiction',()=>{
 const e=createAvailability(universal('Australia/Lord_Howe',[['01:30','03:00']]));
 const spring=starts(e.getCandidates('2027-10-03',type));assert.deepEqual(spring,['2027-10-02T15:00','2027-10-02T15:30']);
 const autumn=starts(e.getCandidates('2027-04-04',type));assert.equal(autumn.length,4);
 const apia=createAvailability(universal('Pacific/Apia'));
 assert.deepEqual(apia.dateRanges('2011-12-30'),[]);assert.deepEqual(apia.getCandidates('2011-12-30',type),[]);
});
test('buffers fit real working intervals, overnight contiguous windows and closed next date',()=>{
 const s=universal('Asia/Kathmandu',[['00:00','02:00'],['22:00','24:00']]);
 const t={...type,duration:60,step:30,bufferBefore:15,bufferAfter:15};
 const e=createAvailability(s);const cand=e.getCandidates('2028-02-28',t);
 const target=cand.find(x=>x.start===ms('2028-02-28T17:45:00Z'));assert.ok(target); // 23:30 local, ending next day 00:30
 assert.equal(target.end-target.start,60*mins);assert.equal(target.busyEnd-target.busyStart,90*mins);
 const closed=createAvailability({...s,exceptions:[{date:'2028-02-29',windows:[]}]});
 assert.ok(!closed.getCandidates('2028-02-28',t).some(x=>x.start===target.start));
 assert.ok(!cand.some(x=>x.start===ms('2028-02-28T16:15:00Z'))); // local 22:00 lacks buffer
});
test('notice, horizon, touching endpoints, private conflicts and daily limits use current owner zone',()=>{
 const schedule=universal('Asia/Shanghai',[['08:00','12:00']]),now=ms('2027-01-04T00:00:00Z');
 const t={...type,minNotice:30,horizonDays:2,bufferBefore:15,bufferAfter:15,dailyLimit:1};
 const result=availableSlots({schedule,type:t,now,from:'2027-01-03',days:14,busy:[{start:ms('2027-01-04T01:15Z'),end:ms('2027-01-04T02:15Z')}],priorStarts:[ms('2027-01-04T21:00Z')]});
 assert.equal(result.from,'2027-01-04');assert.equal(result.lastDate,'2027-01-05');
 assert.deepEqual(starts(result.slots),['2027-01-04T00:30','2027-01-04T02:30','2027-01-04T03:00']);
 assert.ok(result.slots.every(s=>dateAt(s.start,schedule.timezone)==='2027-01-04'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createAvailability} from '../src/availability-engine.mjs';
const MIN=60_000,DAY=1440*MIN;
const zoneLocal=zone=>{
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:zone,month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 return ms=>{
   const p=Object.fromEntries(fmt.formatToParts(ms).map(x=>[x.type,x.value]));
   const date=p.year+'-'+p.month+'-'+p.day;
   return {date,minute:+p.hour*60 + +p.minute,weekday:new Date(date+'T00:00:00Z').getUTCDay()};
 };
};
const minute=s=>s==='24:00'?1440:+s.slice(0,2)*60+ +s.slice(3,5);

// Independently scan actual UTC minutes instead of computing the zone's
// piecewise offsets. All test dates have minute-aligned IANA offsets.
// Check every minute of the meeting and both buffers, not just its endpoints.
function oracle(schedule,date,type){
 const local=zoneLocal(schedule.timezone),mid=Date.parse(date+'T00:00:00Z');
 const begin=mid-2*DAY,end=mid+3*DAY,minutes=[];
 for(let ms=begin;ms<end;ms+=MIN){
   const l=local(ms);
   const raw=schedule.exceptions.find(x=>x.date===l.date)?.windows??schedule.weekly[l.weekday];
   const ranges=raw.map(([a,b])=>[minute(a),minute(b)]);
   const inside=ranges.find(([a,b])=>a<=l.minute&&l.minute<b);
   minutes.push({ms,l,inside});
 }
 return minutes.filter((m,i)=>{
   if(m.l.date!==date||!m.inside||(m.l.minute-m.inside[0])%type.step)return false;
   const a=i-type.bufferBefore,b=i+type.duration+type.bufferAfter;
   return a>=0&&b<=minutes.length&&minutes.slice(a,b).every(x=>x.inside);
 }).map(m=>({start:m.ms,end:m.ms+type.duration*MIN,busyStart:m.ms-type.bufferBefore*MIN,busyEnd:m.ms+(type.duration+type.bufferAfter)*MIN,date}));
}

test('availability matches UTC-minute scan over gaps, repeats, half-hour DST and non-hour zones',()=>{
 const cases=[
  ['America/New_York','2027-03-14'],
  ['America/New_York','2027-11-07'],
  ['Australia/Lord_Howe','2027-10-03'],
  ['Australia/Lord_Howe','2027-04-04'],
  ['Pacific/Chatham','2027-09-26'],
  ['Asia/Kathmandu','2027-07-17'],
  ['Pacific/Apia','2011-12-30']
 ];
 for(const [timezone,date] of cases){
   const engineSchedule={timezone,weekly:Array.from({length:7},()=>[['00:00','04:00'],['10:00','11:30'],['20:00','24:00']]),exceptions:[]};
   for(const type of [{step:15,duration:30,bufferBefore:0,bufferAfter:0},{step:30,duration:60,bufferBefore:15,bufferAfter:15}]){
     const expected=oracle(engineSchedule,date,type);
     const actual=createAvailability(engineSchedule).getCandidates(date,type);
     assert.deepEqual(actual,expected,timezone+' '+date+' '+JSON.stringify(type));
   }
 }
});

test('adjacent date exceptions replace weekly windows and buffers must remain available across midnight',()=>{
 const timezone='UTC',date='2030-12-31';
 const schedule={timezone,weekly:Array.from({length:7},()=>[['00:00','01:00'],['22:00','24:00']]),
 exceptions:[{date:'2031-01-01',windows:[['00:00','00:30']]}]};
 const type={step:15,duration:60,bufferBefore:0,bufferAfter:15};
 const expected=oracle(schedule,date,type),actual=createAvailability(schedule).getCandidates(date,type);
 assert.deepEqual(actual,expected);
 assert.ok(actual.some(x=>new Date(x.start).toISOString()==='2030-12-31T23:15:00.000Z'));
 assert.ok(!actual.some(x=>new Date(x.start).toISOString()==='2030-12-31T23:30:00.000Z'));
});

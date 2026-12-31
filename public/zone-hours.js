import { offsetAt, offsetSpans, wallString } from "./iana-clock.js";

const day = 86400000, minute = 60000;
const timeOfDay = value => typeof value==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value)
  ? Number(value.slice(0,2))*60+Number(value.slice(3)) : NaN;
function covered(from,to,rule) {
  // Project absolute intervals onto a monotone local timeline, then cover them
  // using the selected weekdays. A night shift belongs to its starting date.
  const start=timeOfDay(rule.start),end=timeOfDay(rule.end);
  let cursor=from;
  for(let d=Math.floor(from/day)-1; d<=Math.floor(to/day); d++){
    if(!rule.days.includes(new Date(d*day).getUTCDay()))continue;
    const a=d*day+start*minute,b=d*day+end*minute+(end<start?day:0);
    if(a<=cursor&&cursor<b)cursor=Math.min(to,b);
    if(cursor>=to)return true;
  }
  return false;
}
export function workingTime(startMs,duration,rule) {
  if(!Number.isFinite(startMs)||!Number.isInteger(duration)||duration<1||duration>1440||
     !Number.isFinite(timeOfDay(rule.start))||!Number.isFinite(timeOfDay(rule.end))||rule.start===rule.end||
     !Array.isArray(rule.days)||!rule.days.length)return null;
  const finish=startMs+duration*minute;
  // At a clock transition, the start and end can both be in hours while the
  // intervening repeated hour is outside them. Check both sides of the jump.
  if(rule.zone==="UTC")return covered(startMs,finish,rule);
  return offsetSpans(startMs,finish,ms=>offsetAt(ms,rule.zone))
    .every(({a,b,offset})=>covered(a+offset,b+offset,rule));
}
export function localSpan(start,duration,zone){
  const end=start+duration*minute;
  return {start:wallString(start,zone),end:wallString(end,zone),startOffset:offsetAt(start,zone),endOffset:offsetAt(end,zone)};
}

// Find actual absolute work intervals on a bounded calendar span. Intersect
// each projected local working window with its own offset segment, then
// coalesce adjacent allowed instants (including a clock transition).
function workIntervals(rule,spans) {
  const intervals=[];
  const start=timeOfDay(rule.start),end=timeOfDay(rule.end);
  for(const {a,b,offset} of spans){
    for(let d=Math.floor((a+offset)/day)-1;d<=Math.floor((b+offset)/day);d++){
      if(!rule.days.includes(new Date(d*day).getUTCDay()))continue;
      const lo=Math.max(a,d*day+start*minute-offset);
      const hi=Math.min(b,d*day+end*minute+(end<start?day:0)-offset);
      if(lo>=hi)continue;
      const prev=intervals.at(-1);
      if(prev&&lo<=prev.b)prev.b=Math.max(prev.b,hi);
      else intervals.push({a:lo,b:hi});
    }
  }
  return intervals;
}
function intersect(left,right){
  const out=[];
  for(let i=0,j=0;i<left.length&&j<right.length;){
    const l=left[i],r=right[j],a=Math.max(l.a,r.a),b=Math.min(l.b,r.b);
    if(a<b)out.push({a,b});
    if(l.b<r.b)i++;
    else j++;
  }
  return out;
}
const steps=new Set([5,15,30,60]);
const hhmm=minutes=>String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0");
/** All unique wall-clock starts on the chosen event-local calendar date.
 * Rules express only planned working hours, not anyone's real availability.
 * Offset work is shared for all starts; gaps/folds in the creation zone are
 * excluded rather than silently picking an instant the existing editor
 * cannot represent. Other regions can have transitions during the meeting.
 */
export function commonWorkingStarts({date,timezone,duration,rules,stepMinutes=15}={}){
  const fail=reason=>({reason,starts:[]});
  if(typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
    date<"1000-01-01"||date>"9998-12-31")return fail("invalid_date");
  const civil=Date.parse(date+"T00:00:00Z");
  if(!Number.isFinite(civil)||new Date(civil).toISOString().slice(0,10)!==date)return fail("invalid_date");
  if(!steps.has(stepMinutes)||!Number.isInteger(duration)||duration<1||duration>1440)return fail("invalid_context");
  if(!Array.isArray(rules)||rules.length<2||rules.length>8)return fail("regions_required");
  if(rules.some(r=>!r||!Number.isFinite(timeOfDay(r.start))||!Number.isFinite(timeOfDay(r.end))||
    r.start===r.end||!Array.isArray(r.days)||!r.days.length||r.days.some(d=>!Number.isInteger(d)||d<0||d>6)))
    return fail("invalid_rules");
  const endMargin=duration*minute, begin=civil-2*day, finish=civil+3*day+endMargin;
  const calendars=new Map();
  const geometry=z=>{
    if(typeof z!=="string"||!z||z.length>80||/^[+-]/.test(z))throw Error("zone");
    if(!calendars.has(z))calendars.set(z,offsetSpans(begin,finish,ms=>offsetAt(ms,z)));
    return calendars.get(z);
  };
  let host,common=[{a:begin,b:finish}];
  try{
    host=geometry(timezone);
    for(const rule of rules)common=intersect(common,workIntervals(rule,geometry(rule.zone)));
  }catch{return fail("invalid_rules");}
  const starts=[];
  for(let m=0;m<1440;m+=stepMinutes){
    const wall=civil+m*minute,instants=[];
    for(const span of host){
      const ms=wall-span.offset;
      if(ms>=span.a&&ms<span.b)instants.push(ms);
    }
    if(instants.length!==1)continue;
    const ms=instants[0];
    if(common.some(v=>ms>=v.a&&ms+endMargin<=v.b))
      starts.push({date,time:hhmm(m),start:new Date(ms).toISOString()});
  }
  return {reason:starts.length?"ok":"no_match",starts};
}

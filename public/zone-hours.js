import { offsetAt, offsetSpans, wallString } from "./iana-clock.js";

const day = 86400000, minute = 60000;
const timeOfDay = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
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

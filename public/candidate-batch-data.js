// Calendar arithmetic and candidate planning. No DOM, network or mutation of
// caller-owned data; date/time selections are interpreted in the event's zone.
import { canonicalZone } from "./iana-clock.js";
import { wallToISO } from "./ui.js";
import { dateShift } from "./lifecycle-ui.js";

const firstDate = "1000-01-01", lastDate = "9998-12-31";
const firstMonth = 1000 * 12, lastMonth = 9998 * 12 + 11;
const pad2 = n => String(n).padStart(2, "0");
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const instantPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validTime = value => typeof value === "string" && timePattern.test(value);

export function isCandidateDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date) ||
      date < firstDate || date > lastDate) return false;
  const ms = Date.parse(date + "T00:00:00Z");
  // Date.parse alone normalizes February 30 and similar nonexistent dates.
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === date;
}
const validMonth = month => typeof month === "string" &&
  /^\d{4}-\d\d$/.test(month) && isCandidateDate(month + "-01");
function monthDays(month) {
  const [y,m] = month.split("-").map(Number);
  return new Date(Date.UTC(y,m,0)).getUTCDate();
}
export function shiftCalendarMonth(month,delta) {
  if (!validMonth(month) || !Number.isSafeInteger(delta)) return null;
  const [year,m] = month.split("-").map(Number), index = year*12+m-1+delta;
  if (!Number.isSafeInteger(index) || index < firstMonth || index > lastMonth) return null;
  return Math.floor(index/12) + "-" + pad2(index%12+1);
}
// Flat, Monday-first rows with exactly the required number of weeks (4–6).
// Out-of-range leading/trailing cells are null; other adjacent dates retain
// their proper identity so the caller can mark whether each is in this month.
export function monthCells(month) {
  if (!validMonth(month)) return [];
  const first = month + "-01";
  const leading = (new Date(first+"T00:00:00Z").getUTCDay()+6)%7;
  const size = Math.ceil((leading+monthDays(month))/7)*7;
  return Array.from({length:size},(_,i)=>{
    const date = dateShift(first,i-leading);
    return isCandidateDate(date) ? date : null;
  });
}
// Same Monday-first keyboard semantics as the personal calendar:
// PgUp/PgDn preserve the day when possible, Shift changes the year.
export function keyboardCalendarDate(date,key,shift=false) {
  if (!isCandidateDate(date)) return null;
  const weekday = (new Date(date+"T00:00:00Z").getUTCDay()+6)%7;
  const deltas = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-weekday,End:6-weekday};
  if (Object.hasOwn(deltas,key)) {
    const next=dateShift(date,deltas[key]);
    return isCandidateDate(next) ? next : null;
  }
  if (key!=="PageUp" && key!=="PageDown") return null;
  const month=shiftCalendarMonth(date.slice(0,7),(key==="PageUp"?-1:1)*(shift?12:1));
  if (!month) return null;
  return month+"-"+pad2(Math.min(Number(date.slice(8)),monthDays(month)));
}

function canonicalEpoch(value) {
  if (typeof value !== "string" || !instantPattern.test(value) ||
      !isCandidateDate(value.slice(0,10)) || !validTime(value.slice(11,16))) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
function zoneIsValid(zone) {
  if (typeof zone !== "string" || !zone || zone.length>80 || /^[+-]/.test(zone)) return false;
  try { canonicalZone(zone); return true; }
  catch { return false; }
}
const stableWallErrors = new Set(["invalid_wall_format","invalid_wall_date","ambiguous_wall_time","nonexistent_wall_time"]);
/**
 * dates/times: selected civil YYYY-MM-DD / HH:mm strings in timezone.
 * existing: canonical ISO strings or {start,id}; null start counts as a
 * retained incomplete input, but cannot match a newly generated instant.
 * removalIds: only actual matching IDs are excluded from append occupancy.
 * mode: append preserves existing rows; replace is an explicit creation-only
 * selection and is checked against min. published=true disallows replace.
 * Result: complete ordered additions only when ok; no partial or truncated
 * output. finalCount reflects retained rows plus distinct valid additions,
 * including on normal validation/size failure. If the proposed civil
 * combinations alone exceed max, the final union cannot fit; finalCount
 * is null (not fabricated) and requestedCount is available without
 * expensive timezone conversion.
 */
export function planCandidateBatch(options={}) {
  const input=isRecord(options)?options:{};
  const {dates,times,timezone,existing=[],removalIds=[],mode="append",published=false,
    min=2,max=32,now=Date.now(),replyDeadline=null}=input;
  const errors=[];
  const original=Array.isArray(existing)?existing:[];
  const validRemovalId=id=>typeof id==="string"&&id.length>0;
  const idSet=new Set(Array.isArray(removalIds)?removalIds.filter(validRemovalId):[]);
  const retained=mode==="replace"?[]:original.filter(item=>!isRecord(item)||!validRemovalId(item.id)||!idSet.has(item.id));
  const result={
    ok:false,add:[],existingCount:original.length,retainedCount:retained.length,
    removedCount:mode==="append"?original.length-retained.length:0,
    requestedCount:0,inputDuplicateCount:0,duplicateCount:0,retainedDuplicateCount:0,
    additionalCount:0,finalCount:retained.length,errors,
  };
  const problem=(code,params={})=>errors.push({code,...params});
  if (!Array.isArray(existing) || !Array.isArray(removalIds) || !removalIds.every(validRemovalId) ||
      !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min<1 || max>32 || min>max ||
      !Number.isFinite(now)) problem("invalid_batch_context");
  if (mode!=="append" && mode!=="replace" || (mode==="replace"&&(published||idSet.size)))
    problem("invalid_batch_mode");
  if (!zoneIsValid(timezone)) problem("invalid_timezone");
  const deadline=replyDeadline===null || replyDeadline==="" ? null : canonicalEpoch(replyDeadline);
  if (replyDeadline!==null && replyDeadline!=="" && deadline===null) problem("invalid_deadline");

  const occupied=new Set();
  for (const row of retained) {
    const ms=canonicalEpoch(isRecord(row)?row.start:row);
    if (ms===null) continue;
    if (occupied.has(ms)) result.retainedDuplicateCount++;
    occupied.add(ms);
  }
  const uniqueValues=(values,validator,field)=>{
    if (!Array.isArray(values) || !values.length) {
      problem(field==="date"?"dates_required":"times_required");
      return [];
    }
    const unique=[...new Set(values)];
    result.inputDuplicateCount+=values.length-unique.length;
    const valid=[];
    for (const value of unique) {
      if (validator(value)) valid.push(value);
      else problem(field==="date"?"invalid_date":"invalid_time",{[field]:typeof value==="string"?value:null});
    }
    return valid.sort();
  };
  const selectedDates=uniqueValues(dates,isCandidateDate,"date");
  const selectedTimes=uniqueValues(times,validTime,"time");
  result.requestedCount=selectedDates.length*selectedTimes.length;
  // Invalid context or zone prevents meaningful conversion; invalid civil
  // fields have already been recorded.
  if (errors.some(e=>["invalid_batch_context","invalid_batch_mode","invalid_timezone","invalid_deadline"].includes(e.code)))
    return result;
  // Distinct valid civil date/time pairs in one timezone cannot resolve to
  // the same instant. A larger selection cannot fit even if every existing
  // time is a duplicate. Do not spend hundreds of formatter calls resolving
  // a selection the user must reduce before it can be applied.
  if (result.requestedCount>max) {
    problem("candidate_limit",{min,max,requestedCount:result.requestedCount,finalCount:null});
    result.finalCount=null;
    return result;
  }
  const additions=[];
  for (const date of selectedDates) for (const time of selectedTimes) {
    let start;
    try { start=wallToISO(date,time,timezone); }
    catch (error) {
      const code=stableWallErrors.has(error?.code)?error.code:"invalid_wall_time";
      problem(code,{date,time,...(stableWallErrors.has(error?.code)?{message:error.message}:{})});
      continue;
    }
    // A valid local date at the far supported edge can normalize to a UTC
    // year outside the event API's accepted range.
    if (!isCandidateDate(start.slice(0,10))) { problem("invalid_date",{date,time}); continue; }
    const ms=Date.parse(start);
    if (ms<=now) { problem("past_time",{date,time}); continue; }
    if (occupied.has(ms)) { result.duplicateCount++; continue; }
    if (deadline!==null && deadline>now && ms<deadline) {
      problem("before_deadline",{date,time}); continue;
    }
    occupied.add(ms); additions.push({date,time,start});
  }
  result.additionalCount=additions.length;
  result.finalCount=retained.length+additions.length;
  if (result.finalCount>max || (mode==="replace" && result.finalCount<min))
    problem("candidate_limit",{min,max,finalCount:result.finalCount});
  if (!errors.length) {
    additions.sort((a,b)=>a.start.localeCompare(b.start));
    result.ok=true; result.add=additions;
  }
  return result;
}

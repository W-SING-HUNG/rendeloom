// Day keys belong to the schedule's local calendar, not the browser's clock.
// UTC arithmetic steps through civil dates without a DST-length assumption.
const dayMS = 86_400_000;
const validDate = key => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < "1000-01-01" || key > "9998-12-31") return NaN;
  const ms = Date.parse(key + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === key ? ms : NaN;
};
const same = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
  a.every(([x,y],i) => x === b[i]?.[0] && y === b[i]?.[1]);
const clone = windows => windows.map(pair => [...pair]);
function windowList(value) {
  if (!Array.isArray(value) || value.length > 8) return false;
  let last = "";
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) return false;
    const [from,to] = pair, re = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!re.test(from) || (!re.test(to) && to !== "24:00") || from >= to || from < last) return false;
    last = to;
  }
  return true;
}
function indexDates(exceptions) {
  const index = new Map();
  for (const x of exceptions) {
    if (!Number.isFinite(validDate(x.date)) || index.has(x.date)) return null;
    index.set(x.date,x.windows);
  }
  return index;
}
export function planDateRange(exceptions, {start,end,weekdaysOnly=false,mode="off",windows=[],replace=false}) {
  const lo=validDate(start),hi=validDate(end);
  if (!Number.isFinite(lo)) return {error:"start"};
  if (!Number.isFinite(hi)) return {error:"end"};
  if (hi < lo) return {error:"order"};
  if ((hi-lo)/dayMS >= 366) return {error:"span"};
  if (!["off","hours","regular"].includes(mode)) return {error:"mode"};
  if (mode==="hours" && (!windowList(windows) || !windows.length)) return {error:"hours"};
  const index=indexDates(exceptions);
  if (!index) return {error:"existing"};
  const changes=[], counts={added:0,replaced:0,removed:0,kept:0,unchanged:0};
  let dates=0;
  for(let tick=lo; tick<=hi; tick+=dayMS) {
    const day=new Date(tick);
    if (weekdaysOnly && [0,6].includes(day.getUTCDay())) continue;
    dates++;
    const date=day.toISOString().slice(0,10), before=index.get(date)??null, after=mode==="regular"?null:mode==="off"?[]:windows;
    if (before===null && after===null || same(before,after)){counts.unchanged++;continue;}
    if (before!==null && after!==null && !replace){counts.kept++;continue;}
    changes.push({date,before:before===null?null:clone(before),after:after===null?null:clone(after)});
    counts[after===null?"removed":before===null?"added":"replaced"]++;
  }
  if (!dates) return {error:"emptyWeek"};
  if(index.size+counts.added-counts.removed > 366) return {error:"capacity"};
  return {dates,counts,changes};
}
// Undo only values that still match the applied change; preserve later edits.
export function applyDateChanges(exceptions, changes, undo=false) {
  const current=indexDates(exceptions);
  if(!current) return {error:"existing"};
  let edited=0,skipped=0;
  for(const {date,before,after} of changes){
    const expected=undo?after:before, target=undo?before:after, value=current.get(date)??null;
    if (!(expected===null && value===null) && !same(expected,value)){skipped++;continue;}
    if(target===null)current.delete(date);else current.set(date,clone(target));
    edited++;
  }
  if(current.size>366) return {error:"capacity"};
  return {exceptions:[...current].map(([date,windows])=>({date,windows})),edited,skipped};
}

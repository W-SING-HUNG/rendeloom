import test from "node:test";
import assert from "node:assert/strict";
import {planDateRange,applyDateChanges} from "../public/availability-range.js";

const hours=[["09:00","12:00"],["13:00","24:00"]];
const d=(date,windows=[])=>({date,windows});
const plan=(old,opts={})=>planDateRange(old,{start:"2028-02-28",end:"2028-03-01",...opts});
test("civil ranges are inclusive, including leap day, year transitions and single dates",()=>{
  const p=plan([]);assert.deepEqual(p.changes.map(c=>c.date),["2028-02-28","2028-02-29","2028-03-01"]);
  assert.deepEqual(plan([],{start:"2027-12-31",end:"2028-01-01"}).changes.map(c=>c.date),["2027-12-31","2028-01-01"]);
  assert.equal(plan([],{end:"2028-02-28"}).dates,1);
  assert.equal(plan([],{start:"2028-03-05",end:"2028-03-13",weekdaysOnly:true}).dates,6);
});
test("invalid dates, backwards ranges, workdays without matches and excessive spans are rejected",()=>{
  for(const [opts,error] of [[{start:"2027-02-29"},"start"],[{start:"0001-01-01"},"start"],[{end:""},"end"],[{end:"2027-01-01"},"order"],[{end:"2030-03-01"},"span"],[{start:"2028-03-04",end:"2028-03-05",weekdaysOnly:true},"emptyWeek"]])assert.equal(plan([],opts).error,error);
});
test("keep existing periods by default; explicit overwrite applies independent slices",()=>{
  const old=[d("2028-02-29",[["10:00","11:00"]]),d("2028-03-01",hours)],original=structuredClone(old);
  const keep=plan(old,{mode:"hours",windows:hours});assert.deepEqual(keep.counts,{added:1,replaced:0,removed:0,kept:1,unchanged:1});
  const replace=plan(old,{mode:"hours",windows:hours,replace:true});const result=applyDateChanges(old,replace.changes);
  assert.equal(replace.counts.replaced,1);assert.deepEqual(old,original);
  result.exceptions[0].windows[0][0]="08:00";assert.deepEqual(old,original);assert.deepEqual(hours[0],["09:00","12:00"]);
});
test("restore weekly hours removes overrides; undo skips subsequent edits but restores unmodified dates",()=>{
  const old=[d("2028-02-28",hours),d("2028-02-29"),d("2030-07-12",hours)],p=plan(old,{mode:"regular"});
  const next=applyDateChanges(old,p.changes);assert.deepEqual(next.exceptions,[old[2]]);
  const undo=applyDateChanges([...next.exceptions,d("2028-02-28",[["10:00","11:00"]])],p.changes,true);
  assert.equal(undo.skipped,1);assert.deepEqual(undo.exceptions.at(-1),old[1]);assert.deepEqual(undo.exceptions[1].windows,[["10:00","11:00"]]);
});
test("the complete exception budget is enforced atomically, including undo after later additions",()=>{
  const annual=plan([],{start:"2028-01-01",end:"2028-12-31"});const full=applyDateChanges([],annual.changes).exceptions;
  assert.equal(full.length,366);assert.equal(plan(full,{end:"2029-01-01",start:"2028-12-31"}).error,"capacity");
  const single=plan(full,{end:"2028-02-28",mode:"regular"});let one=applyDateChanges(full,single.changes);
  assert.equal(one.exceptions.length,365);one.exceptions.push(d("2029-01-01"));assert.equal(applyDateChanges(one.exceptions,single.changes,true).error,"capacity");
});
test("invalid or duplicate dates are not silently discarded; split shifts and midnight end retained",()=>{
  assert.equal(plan([d(""),d("2028-02-29")]).error,"existing");assert.equal(plan([d("2028-02-29"),d("2028-02-29")]).error,"existing");
  for(const windows of [[],[["25:00","26:00"]],[["09:00","09:00"]],[["09:00","12:00"],["11:30","16:00"]]])assert.equal(plan([],{mode:"hours",windows}).error,"hours");
  assert.equal(plan([],{mode:"hours",windows:hours}).changes.length,3);
});

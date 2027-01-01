import test from "node:test";
import assert from "node:assert/strict";
import { agendaInterval,indexCalendarDays } from "../public/calendar-ui.js";
import { setLocale } from "../public/i18n.js";
import { personalDateRanges } from "../src/personal-calendar.mjs";

const iso=s=>new Date(s).toISOString();
function display(start,end,day,zone) {
  const next=iso(Date.parse(day+"T00:00:00Z")+86400000).slice(0,10);
  const dates=personalDateRanges(day,next,zone).dates;
  const event={id:"one",start:iso(start),end:iso(end)};
  if(!indexCalendarDays([event],dates).get(day)?.length) return null;
  const ranges=dates[0].ranges.map(r=>[Date.parse(r.start),Date.parse(r.end)]);
  return agendaInterval(event,ranges,zone);
}
test("the chosen day describes a timed interval, including year boundaries and exclusive midnight",()=>{
  setLocale("en");
  const start="2028-12-30T09:00Z",end="2029-01-02T17:00Z",day=d=>display(start,end,d,"UTC");
  assert.match(day("2028-12-30").rail,/Starts/);
  assert.match(day("2028-12-31").rail,/Full day/);
  assert.match(day("2029-01-01").rail,/Full day/);
  assert.match(day("2029-01-02").rail,/Ends/);
  assert.match(day("2029-01-02").detail,/Dec 30, 2028/);
  assert.match(day("2029-01-02").detail,/Jan 2, 2029/);
  assert.match(display("2029-01-05T20:00Z","2029-01-06T00:00Z","2029-01-05","UTC").detail,/Jan 6, 00:00/);
  assert.equal(display("2029-01-05T20:00Z","2029-01-06T00:00Z","2029-01-06","UTC"),null);
  const ordinary=display("2029-01-05T13:00Z","2029-01-05T15:00Z","2029-01-05","UTC");
  assert.equal(ordinary.detail,"");assert.doesNotMatch(ordinary.rail,/calendar-event-offset/);
  assert.equal((ordinary.rail.match(/<time datetime=/g)||[]).length,2);
});
test("full coverage follows the actual civil day, not a 24-hour duration",()=>{
  setLocale("zh-CN");
  for(const [a,b,d,z] of [
    ["2027-03-14T05:00Z","2027-03-15T04:00Z","2027-03-14","America/New_York"],
    ["2027-11-07T04:00Z","2027-11-08T05:00Z","2027-11-07","America/New_York"],
    ["2027-04-03T13:00Z","2027-04-04T13:30Z","2027-04-04","Australia/Lord_Howe"],
  ])assert.match(display(a,b,d,z).rail,/覆盖全天/);
  assert.equal(display("2011-12-29T20:00Z","2011-12-31T00:00Z","2011-12-30","Pacific/Apia"),null);
});
test("repeated wall-clock hours show which occurrence, even when neither appointment crosses the clock change",()=>{
  setLocale("en");
  const day="2027-11-07",zone="America/New_York";
  assert.match(display(day+"T05:05Z",day+"T05:25Z",day,zone).rail,/UTC−4/);
  assert.match(display(day+"T06:05Z",day+"T06:25Z",day,zone).rail,/UTC−5/);
  const crossing=display(day+"T05:30Z",day+"T06:30Z",day,zone).rail;
  assert.match(crossing,/01:30[\s\S]*UTC−4[\s\S]*01:30[\s\S]*UTC−5/);
  const half=display("2027-04-03T14:45Z","2027-04-03T15:15Z","2027-04-04","Australia/Lord_Howe").rail;
  assert.match(half,/UTC\+11[\s\S]*UTC\+10:30/);
});

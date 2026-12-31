import test from "node:test";
import assert from "node:assert/strict";
import {createCivilCalendar, plusDate} from "../src/civil-time.mjs";
import {createAvailability, defaultSchedule} from "../src/availability-engine.mjs";
import {personalDateRanges} from "../src/personal-calendar.mjs";

test("shared civil dates keep offset geometry immutable and never share account availability", () => {
  const date = "2032-11-07", zone = "America/New_York";
  const cal = createCivilCalendar(zone), entry = cal(date);
  assert.equal(createCivilCalendar(zone)(date), entry);
  assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.segments) && Object.isFrozen(entry.full));
  assert.throws(() => { entry.full[0][0] = 0; }, TypeError);
  assert.throws(() => { entry.segments[0].offset = 0; }, TypeError);
  const profile = windows => ({...defaultSchedule(), timezone: zone, exceptions: [{date, windows}]});
  const options = {duration: 30, step: 30, bufferBefore: 0, bufferAfter: 0};
  const closed = createAvailability(profile([])), open = createAvailability(profile([["00:00","04:00"]]));
  assert.deepEqual(closed.getCandidates(date, options), []);
  assert.equal(open.getCandidates(date, options).length, 10);
  assert.equal(closed.dateRanges(date), open.dateRanges(date));
  assert.deepEqual(Object.keys(entry).sort(), ["full","segments","start"]);
});

test("civil date queries retain complete, missing and repeated days when the cache is warm", () => {
  const cases = [["America/New_York","2027-03-14",23*3600],["America/New_York","2027-11-07",25*3600],
    ["Australia/Lord_Howe","2027-04-04",24.5*3600],["Pacific/Apia","2011-12-30",0],
    ["Pacific/Kwajalein","1969-09-30",47*3600],["Europe/Paris","1911-03-10",86400+561]];
  for (const [zone, date, seconds] of cases) for (let i=0; i<2; i++) {
    const {dates,ranges} = personalDateRanges(date, plusDate(date,1), zone);
    assert.equal(ranges.reduce((sum,[start,end]) => sum + (end-start)/1000, 0), seconds, zone);
    assert.deepEqual(dates[0].ranges.map(r=>[Date.parse(r.start),Date.parse(r.end)]),ranges);
  }
});

test("a long-running calendar process releases old geometry and retains the current range", () => {
  const calendar = createCivilCalendar("UTC"), first=calendar("2040-01-01");
  let last;
  for(let n=1;n<=300;n++)last=calendar(plusDate("2040-01-01", n));
  assert.equal(createCivilCalendar("UTC")(plusDate("2040-01-01",300)),last);
  const reloaded=calendar("2040-01-01");
  assert.notEqual(reloaded,first);
  assert.deepEqual(reloaded,first);
});

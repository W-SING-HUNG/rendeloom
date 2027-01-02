import assert from "node:assert/strict";
import test from "node:test";
import { clockOccurrence, wallInstants, wallString } from "../public/iana-clock.js";
import { occurrenceClock, occurrenceDateTime, clock, dt } from "../public/ui.js";
import { readOnlyResponses, shareText } from "../public/lifecycle-ui.js";
import { setLocale } from "../public/i18n.js";

const ms = Date.parse;
const h = 3600000;
test("a repeated wall-clock instant is identified independently of the offered candidates", () => {
  for (const [zone,instant,first,second] of [
    ["Australia/Lord_Howe","2027-04-03T15:00:00Z",11,10.5],
    ["America/New_York","2027-11-07T06:00:00Z",-4,-5],
    ["Pacific/Chatham","2027-04-03T14:00:00Z",13.75,12.75],
  ]) {
    const change=ms(instant), duration=(first-second)*h;
    for (const delta of [-2*duration,-duration-1,-duration,-1,0,duration-1,duration,2*duration]) {
      const t=change+delta, {offset,repeated}=clockOccurrence(t,zone);
      assert.equal(offset,(t<change?first:second)*h);
      assert.equal(repeated,delta>=-duration && delta<duration);
      assert.equal(repeated,wallInstants(wallString(t,zone),zone).length===2);
    }
  }
  for(const [zone,instant] of [
    ["Australia/Lord_Howe","2027-10-02T15:30:00Z"],
    ["America/New_York","2027-03-14T07:00:00Z"],
    ["Asia/Shanghai","2027-04-03T15:15:00Z"],
    ["Pacific/Apia","2011-12-30T10:00:00Z"],
  ]) for(const delta of [-h,-1,0,1,h])
    assert.equal(clockOccurrence(ms(instant)+delta,zone).repeated,false);
});

test("shared and saved invitation text identifies the occurrence, without adding noise to ordinary dates", () => {
  for (const lang of ["zh","en"]) {
    setLocale(lang);
    const z="Australia/Lord_Howe",a="2027-04-03T14:45:00Z",b="2027-04-03T15:15:00Z";
    const event={title:"Tea",status:"final",timezone:z,finalSlotId:"b",slots:[{id:"a",start:a},{id:"b",start:b}]};
    assert.match(occurrenceClock(a,z),/GMT\+11\b/);
    assert.match(occurrenceClock(b,z),/GMT\+10:30\b/);
    assert.match(shareText(event,"https://example.test/p/tea"),/GMT\+10:30/);
    const text=readOnlyResponses(event,{choices:{a:"no",b:"yes"}},z);
    assert.match(text,/GMT\+11\b/);assert.match(text,/GMT\+10:30\b/);
    for (const value of [a,b]) {
      assert.equal(occurrenceClock(value,"Asia/Shanghai"),clock(value,"Asia/Shanghai"));
      assert.equal(occurrenceDateTime(value,"Asia/Shanghai"),dt(value,"Asia/Shanghai"));
    }
  }
});


test("older native time-zone data cannot invalidate supported instants at either bundled boundary", t => {
  const zone="America/Coyhaique", Native=Intl.DateTimeFormat;
  t.mock.method(Intl,"DateTimeFormat",function(locale,opts) {
    if([zone,"Asia/Calcutta"].includes(opts?.timeZone)) throw new RangeError("Unrecognized time zone");
    return new Native(locale,opts);
  });
  for(const [start,time] of [
    ["2020-01-01T00:00:00Z","21:00"],["2039-12-30T12:00:00Z","09:00"],
    ["2039-12-31T23:59:59Z","20:59"],
  ]) {
    assert.deepEqual(clockOccurrence(ms(start),zone),{offset:-3*h,repeated:false});
    assert.equal(occurrenceClock(start,zone),time);
  }
  // The same fallback works when only an older spelling is known to the caller.
  assert.deepEqual(clockOccurrence(ms("2039-12-31T22:30:00Z"),"Asia/Calcutta"),{offset:5.5*h,repeated:false});
  for(const start of ["2019-12-31T23:59:59Z","2040-01-01T00:00:00Z"])
    assert.throws(()=>clockOccurrence(ms(start),zone),RangeError);
  assert.throws(()=>clockOccurrence(ms("2027-01-01T00:00:00Z"),"No/Such_Zone"),RangeError);
});

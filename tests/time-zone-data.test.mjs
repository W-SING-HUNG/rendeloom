import test from "node:test";
import assert from "node:assert/strict";
import { wallString, wallInstants, offsetAt, zonedFormatter, canonicalZone } from "../public/iana-clock.js";
import { recordedOffset, rangeStart, rangeEnd } from "../public/zone-data.js";
import { bookingRange, describeBookingSlots } from "../public/booking-ui.js";
import { clock, localDate, wallToISO } from "../public/ui.js";
import { sessionTime } from "../public/series-calendar-ui.js";
import { compareCalendar } from "../public/busy-calendar.js";
import { createCivilCalendar } from "../src/civil-time.mjs";
import { createAvailability } from "../src/availability-engine.mjs";
import { openDatabase } from "../server/database.mjs";
import { bookings } from "../src/bookings.mjs";

const HAV = "America/Havana", ms = Date.parse, iso = x => new Date(x).toISOString();
const wall = (instant, zone) => wallString(ms(instant), zone);
const instants = (s, zone) => wallInstants(s, zone).map(iso);

test("IANA 2026f: named zones and aliases share civil times across current scheduling rules", () => {
  // The statutory winter change is not a permanent fixed offset.
  for (const [day, hour] of [["2026-10-31", "09"], ["2026-11-02", "09"],
      ["2027-01-15", "09"], ["2027-07-15", "09"], ["2027-11-08", "08"]]) {
    for (const zone of [HAV, "Cuba", "america/havana"]) {
      const at = day+"T13:00:00Z", local = day+"T"+hour+":00:00";
      assert.equal(wall(at, zone), local);
      assert.deepEqual(instants(local, zone), [iso(at)]);
    }
  }
  assert.equal(wall("2027-01-15T16:00:00Z", "America/Vancouver"), "2027-01-15T09:00:00");
  assert.equal(wall("2027-01-15T16:00:00Z", "America/Los_Angeles"), "2027-01-15T08:00:00");
  assert.equal(wall("2027-01-15T16:00:00Z", "Asia/Shanghai"), "2027-01-16T00:00:00");
  assert.equal(wall("2027-01-15T13:00:00Z", "America/New_York"), "2027-01-15T08:00:00");
  assert.deepEqual(instants("2027-11-07T00:30:00", HAV),
    ["2027-11-07T04:30:00.000Z", "2027-11-07T05:30:00.000Z"]);
  assert.deepEqual(instants("2026-11-01T00:30:00", HAV), ["2026-11-01T04:30:00.000Z"]);
  assert.equal(recordedOffset(rangeStart-1, HAV), undefined);
  assert.equal(recordedOffset(rangeEnd, HAV), undefined);
  assert.equal(recordedOffset(rangeStart, HAV), -5*3600000);
  assert.equal(offsetAt(ms("1911-03-10T12:00:00Z"), "Europe/Paris"), 561000);
  assert.throws(() => wall("2027-01-15T13:00:00Z","No/Such_Zone"), RangeError);
});

test("quarter hours, half-hour DST and date-line boundaries retain their own clocks", () => {
  const instant = "2027-01-15T13:00:00Z";
  for (const [zone,local] of [
    ["Pacific/Chatham","2027-01-16T02:45:00"], ["Australia/Lord_Howe","2027-01-16T00:00:00"],
    ["Pacific/Kiritimati","2027-01-16T03:00:00"], ["Asia/Kathmandu","2027-01-15T18:45:00"]
  ]) {
    assert.equal(wall(instant,zone),local);
    assert.deepEqual(instants(local,zone),[iso(instant)]);
  }
  assert.deepEqual(instants("2011-12-30T12:00:00","Pacific/Apia"),[]);
  for (const boundary of [rangeStart-1,rangeEnd,rangeEnd+1]) {
    assert.equal(wallString(boundary,"UTC"),iso(boundary).slice(0,19));
  }
});

test("local days crossing either UTC coverage boundary keep both sides in the same calendar day", () => {
  // Kathmandu's local New Year begins on the previous UTC date, so its January
  // 1 itinerary must use each side of the coverage boundary for the same day.
  const zone="Asia/Kathmandu", civil=createCivilCalendar(zone);
  for (const year of [2020,2040]) {
    const date=year+"-01-01", fence=ms(date+"T00:00:00Z");
    const entry=civil(date), start=fence-(5*60+45)*60000;
    assert.deepEqual(entry.full,[[start,start+86400000]]);
    for (const m of [fence-3600000,fence-1000,fence,fence+1000,fence+3600000]) {
      const wall=iso(m+(5*60+45)*60000).slice(0,19);
      assert.equal(wallString(m,zone),wall);
      assert.deepEqual(wallInstants(wall,zone),[m]);
      assert.equal(localDate(iso(m),zone),date);
      assert.equal(clock(iso(m),zone),wall.slice(11,16));
    }
  }
});

test("a named zone introduced after an engine's data still formats within the rule window", t => {
  const zone="America/Coyhaique", native=Intl.DateTimeFormat;
  t.mock.method(Intl,"DateTimeFormat",function (locale,options) {
    if (options?.timeZone === zone) throw new RangeError("Unrecognized time zone");
    return new native(locale,options);
  });
  assert.equal(canonicalZone(zone),zone);
  const at=ms("2027-01-15T13:00:00Z");
  const f=zonedFormatter("en-US",{timeZone:zone,hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZoneName:"shortOffset"});
  assert.match(f.format(at),/10:00.*GMT-3/);
  assert.throws(()=>f.format(rangeEnd),RangeError);
  assert.throws(()=>zonedFormatter("en-US",{timeZone:"No/Such_Zone"}),RangeError);
});

test("booking windows, formatted labels, day grouping and offset badges use the same rule", () => {
  const date="2027-01-15";
  const schedule=timezone => ({timezone, weekly:Array.from({length:7}, (_,i) => i===5?[["09:00","10:00"]]:[]), exceptions:[]});
  const type={step:30, duration:30, bufferBefore:0, bufferAfter:0};
  const candidate = (zone) => createAvailability(schedule(zone)).getCandidates(date,type);
  const slots=candidate(HAV).map(c=>({start:iso(c.start),end:iso(c.end)}));
  assert.deepEqual(slots.map(c=>c.start), ["2027-01-15T13:00:00.000Z","2027-01-15T13:30:00.000Z"]);
  assert.deepEqual(candidate("America/New_York").map(c=>iso(c.start)), ["2027-01-15T14:00:00.000Z","2027-01-15T14:30:00.000Z"]);
  assert.equal(localDate("2027-01-15T04:30:00Z",HAV), date);
  assert.equal(clock(slots[0].start,HAV),"09:00");
  assert.equal(clock(slots[0].start,"Asia/Shanghai"),"21:00");
  assert.equal(wallToISO(date,"09:00",HAV),slots[0].start);
  const display=describeBookingSlots(slots,HAV);
  assert.equal(display.options[0].range,"09:00—09:30");
  assert.match(display.commonOffset,/GMT-4/);
  assert.match(bookingRange(slots[0].start,slots[0].end,HAV),/09:00/);
  assert.match(sessionTime(slots[0],30,HAV).time,/09:00.*09:30.*GMT-4/);
  for(const language of ["zh-CN","en-US"]){
    const formatter=zonedFormatter(language,{timeZone:HAV,timeZoneName:"shortOffset",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    assert.equal(formatter.formatToParts(ms(slots[0].start)).find(p=>p.type==="hour").value,"09");
    assert.match(formatter.format(ms(slots[0].start)),/GMT-4/);
  }
});

test("local calendar comparisons prefer embedded VTIMEZONE, then resolve a named-only fallback consistently", () => {
  const slots=["13","14"].map(h=>({id:h,start:"2027-01-15T"+h+":00:00Z"})),config={duration:30,timezone:HAV,slots};
  const named="DTSTART;TZID=America/Havana:20270115T090000\r\nDURATION:PT30M";
  const declared=(observance) => "BEGIN:VTIMEZONE\r\nTZID:America/Havana\r\n"+observance+"\r\nEND:VTIMEZONE";
  const custom=declared("BEGIN:STANDARD\r\nDTSTART:20000101T000000\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0500\r\nEND:STANDARD");
  const result=(event,zone="")=>compareCalendar(["BEGIN:VCALENDAR","VERSION:2.0",zone,"BEGIN:VEVENT","UID:test",event,"END:VEVENT","END:VCALENDAR"].filter(Boolean).join("\r\n"),config).slots.map(x=>x.status);
  assert.deepEqual(result("DTSTART:20270115T130000Z\r\nDURATION:PT30M"),["busy","clear"]);
  assert.deepEqual(result(named), ["busy","clear"]);
  assert.deepEqual(result(named,custom),["clear","busy"]);
  assert.deepEqual(result(named,declared("BEGIN:DAYLIGHT\r\nDTSTART:bad\r\nEND:DAYLIGHT")),["unknown","unknown"]);
});

test("a Havana guest books the intended instant and the receipt and UTC calendar retain it", async t => {
  const db=openDatabase(":memory:");t.after(()=>db.close());
  t.mock.method(Date,"now",()=>ms("2027-01-01T12:00:00Z"));
  const owner="host", id="0".repeat(32), weekly=Array.from({length:7}, (_,i)=>i===5?[["09:00","10:00"]]:[]);
  await db.prepare("INSERT INTO users (id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .bind(owner,"test@example.invalid","Host","fixture","fixture",1,"fixture",0).run();
  await db.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id,owner,"Session",30,30,0,0,0,30,0,"2027-01-01T12:00:00.000Z").run();
  await db.prepare("INSERT INTO availability_profiles(owner_id,timezone,weekly,exceptions) VALUES(?,?,?,?)")
    .bind(owner,HAV,JSON.stringify(weekly),"[]").run();
  const request=async (path,body) => bookings(new Request("https://example.invalid"+path,body ? {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)} : {}),{DB:db, CLIENT_IP:"192.0.2.1"},{user:null});
  const route="/api/book/"+id, day="?from=2027-01-15&days=1", key="c".repeat(64);
  const slots=(await (await request(route+day)).json()).slots;
  assert.deepEqual(slots.map(s=>s.start),["2027-01-15T13:00:00.000Z","2027-01-15T13:30:00.000Z"]);
  const saved=await request(route,{key,start:slots[0].start,name:"Guest",contact:"guest@example.invalid",note:""});
  assert.equal(saved.status,201);const {booking}=await saved.json();
  assert.equal(booking.start,slots[0].start);assert.equal(booking.end,slots[0].end);
  const row=await db.prepare("SELECT start_ms,end_ms FROM bookings WHERE id=?").bind(booking.id).first();
  assert.deepEqual([iso(row.start_ms),iso(row.end_ms)],[slots[0].start,slots[0].end]);
  // Changing the host profile must not reinterpret any stored UTC appointment.
  await db.prepare("UPDATE availability_profiles SET timezone=? WHERE owner_id=?").bind("America/New_York",owner).run();
  const receipt=await (await request(route+"/receipt",{key})).json();assert.equal(receipt.booking.start,slots[0].start);
  const ics=await (await request("/api/bookings/"+booking.id+"/calendar.ics",{key})).text();
  assert.match(ics,/DTSTART:20270115T130000Z\r\n/);assert.match(ics,/DTEND:20270115T133000Z\r\n/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { bookings } from "../src/bookings.mjs";

test("booking availability only reads per-type starts when a daily cap needs them", async t => {
  const base = openDatabase(":memory:");
  t.after(() => base.close());
  let dailyCapReads = 0;
  const db = {
    prepare(sql) {
      if (/^SELECT start_ms FROM bookings WHERE type_id=/i.test(sql.trim())) dailyCapReads++;
      return base.prepare(sql);
    },
    batch: statements => base.batch(statements),
  };
  const owner = "synthetic-owner", id = "0".repeat(32);
  await base.prepare("INSERT INTO users (id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .bind(owner, "owner@example.invalid", "Scheduling fixture", "fixture", "fixture", 1, "fixture", 0).run();
  await base.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, owner, "Office hours", 30, 30, 0, 0, 0, 14, 0, new Date().toISOString()).run();
  await base.prepare("INSERT INTO availability_profiles(owner_id,timezone,weekly,exceptions) VALUES(?,?,?,?)")
    .bind(owner, "UTC", JSON.stringify(Array.from({length:7}, () => [["09:00","11:00"]])), "[]").run();
  const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0,10);
  const start = Date.parse(date + "T09:00:00Z"), end = start + 30 * 60000;
  await base.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind("booked", id, owner, "fixture", "Office hours", "UTC", start, end, start, end, "Guest", "guest@example.invalid", new Date().toISOString()).run();
  const read = async () => {
    const res = await bookings(new Request("https://example.invalid/api/book/" + id + "?from=" + date + "&days=1"), { DB:db, CLIENT_IP:"192.0.2.1" }, {user:null});
    assert.equal(res.status, 200);
    return (await res.json()).slots.map(s => s.start);
  };
  const available = await read();
  assert.deepEqual(available, ["09:30","10:00","10:30"].map(at => date+"T"+at+":00.000Z"));
  assert.equal(dailyCapReads, 0);
  await base.prepare("UPDATE appointment_types SET daily_limit=1 WHERE id=?").bind(id).run();
  assert.deepEqual(await read(), []);
  assert.equal(dailyCapReads, 1);
});

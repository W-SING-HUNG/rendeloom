import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

test("streamed account history keeps each reservation exactly once if its time changes between pages", async t => {
  const db = openDatabase();
  t.after(() => db.close());
  const app = createWorker(async () => null), origin = "https://export.example.invalid";
  const env = { DB:db, CLIENT_IP:"192.0.2.1" }, password = "Sample Calendar Phrase 2040!";
  const request = (path, body, cookie = "") => app.fetch(new Request(origin + path, {
    method:"POST", headers:{origin, cookie, "Content-Type":"application/json"}, body:JSON.stringify(body),
  }), env);
  const signUp = await request("/api/auth/register", { name:"Test host", email:"calendar@example.invalid", password });
  assert.equal(signUp.status, 201);
  const { user } = await signUp.json();
  const cookie = signUp.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
  const base = Date.UTC(2030, 0, 1), slotWidth = 3600000;
  const idAt = i => i.toString(16).padStart(32, "0"), count = 400;
  const typeAt = i => (i+4000).toString(16).padStart(32, "0");
  // First type spans multiple pages; ten historical and empty types span
  // multiple batch groups. Archived links must not hide their past bookings.
  for (let i=0;i<12;i++) await db.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at,archived,active) VALUES(?,?,?,30,30,0,0,0,14,0,?,?,?)")
    .bind(typeAt(i), user.id, "Consultation", new Date(base).toISOString(), i%2, 1-i%2).run();
  const reserved = i => {
    const a = base+i*slotWidth, b = a+1800000;
    return db.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at) VALUES(?,?,?,?,'Visit','UTC',?,?,?,?,'Guest','guest@example.invalid',?)")
      .bind(idAt(i), typeAt(i<300?0:1+i%10), user.id, "key-"+i, a, b, a, b, new Date(base).toISOString());
  };
  for (let i=0;i<count;i+=50) await db.batch(Array.from({length:50},(_,j)=>reserved(i+j)));
  const changeTime = (id, start) => db.prepare("UPDATE bookings SET start_ms=?,end_ms=?,busy_start=?,busy_end=?,sequence=sequence+1 WHERE id=?")
    .bind(start,start+1800000,start,start+1800000,id);
  const response = await request("/api/account/export", {password}, cookie);
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let json="", changed=false;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    json += decoder.decode(value,{stream:true});
    if (!changed && json.includes('"id":"'+idAt(0)+'"') && json.includes('"start_ms":')) {
      // Move an already-emitted reservation forward, and a later reservation
      // before the cursor. Neither logical identity has been created or removed.
      await db.batch([
        changeTime(idAt(0), base+(count+1)*slotWidth),
        changeTime(idAt(count-1), base-slotWidth),
        changeTime(idAt(299), base-2*slotWidth),
      ]);
      changed=true;
    }
  }
  json += decoder.decode();
  assert.equal(changed,true);
  assert.ok(!json.includes('"key_hash"'), "the private cursor must not be exported");
  assert.ok(!json.includes('"key-0"'), "receipt digests must never occur in downloads");
  const ids = JSON.parse(json).appointments.map(row => row.id);
  assert.equal(ids.length,count);
  assert.equal(new Set(ids).size,count,"rescheduling must not duplicate a reservation");
  assert.deepEqual(new Set(ids),new Set(Array.from({length:count},(_,i)=>idAt(i))));
});

test("account export can seek within a booking type using the existing receipt index", async () => {
  const db = openDatabase();
  try {
    const first = await db.prepare("EXPLAIN QUERY PLAN SELECT id,key_hash FROM bookings WHERE type_id=? AND owner_id=? ORDER BY key_hash LIMIT ?")
      .bind("sample-type", "sample-owner", 128).all();
    assert.match(first.results.map(row => row.detail).join("\n"), /sqlite_autoindex_bookings_2 \(type_id=\?\)/);
    const plans = await db.prepare("EXPLAIN QUERY PLAN SELECT id,key_hash FROM bookings WHERE type_id=? AND owner_id=? AND key_hash>? ORDER BY key_hash LIMIT ?")
      .bind("sample-type", "sample-owner", "", 128).all();
    const details = plans.results.map(row => row.detail).join("\n");
    assert.match(details, /sqlite_autoindex_bookings_2 \(type_id=\? AND key_hash>\?\)/);
    assert.doesNotMatch(details, /TEMP B-TREE|SCAN bookings/);
  } finally {
    db.close();
  }
});

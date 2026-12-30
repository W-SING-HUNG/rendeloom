import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";
import { enoughFutureSlots, futureScheduleSQL } from "../src/lifecycle.mjs";

test("expired series cannot collect replies or reopen when remaining slots overlap; endpoints can touch", async (t) => {
  const db = openDatabase();
  t.after(() => db.close());
  const origin = "https://schedule.example.test",
    worker = createWorker(() => null),
    env = { DB: db };
  const jar = new Map();
  const call = async (path, method = "GET", body) => {
    const r = await worker.fetch(
      new Request(origin + path, {
        method,
        headers: {
          origin,
          "content-type": "application/json",
          cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
      {},
    );
    for (const c of r.headers.getSetCookie()) {
      const p = c.split(";")[0],
        i = p.indexOf("=");
      jar.set(p.slice(0, i), p.slice(i + 1));
    }
    return { status: r.status, data: await r.json() };
  };
  assert.equal(
    (
      await call("/api/auth/register", "POST", {
        name: "Organizer",
        email: "feasibility@example.test",
        password: "example-test-password",
      })
    ).status,
    201,
  );
  const now = Date.now(),
    iso = (n) => new Date(now + n * 60000).toISOString();
  const created = await call("/api/series", "POST", {
    title: "Series",
    timezone: "UTC",
    duration: 60,
    sessionCount: 2,
    slots: [iso(120), iso(240), iso(255)],
  });
  assert.equal(created.status, 201);
  const id = created.data.id,
    path = "/api/series/" + id;
  let row = await db
    .prepare("SELECT * FROM series WHERE id=?")
    .bind(id)
    .first();
  const slots = JSON.parse(row.slots);
  slots[0].start = iso(-120);
  await db
    .prepare("UPDATE series SET slots=? WHERE id=?")
    .bind(JSON.stringify(slots), id)
    .run();
  row = await db.prepare("SELECT * FROM series WHERE id=?").bind(id).first();
  assert.equal(enoughFutureSlots(row), false);
  assert.equal(
    (
      await db
        .prepare(
          "SELECT " +
            futureScheduleSQL("series") +
            " AS possible FROM series WHERE id=?",
        )
        .bind(id)
        .first()
    ).possible,
    0,
  );
  const view = await call(path);
  assert.equal(view.data.series.replyClosedReason, "expired");
  const voted = await call(path + "/ballot", "PUT", {
    name: "Visitor", responseId:view.data.mine?.id??null,
    choices: Object.fromEntries(slots.map((s) => [s.id, "yes"])),
  });
  assert.equal(voted.status, 409);
  await db
    .prepare(
      "UPDATE series SET status='final',final_slots=?,finalized_at=? WHERE id=?",
    )
    .bind(JSON.stringify(slots.slice(0, 2).map((s) => s.id)), iso(-60), id)
    .run();
  assert.equal((await call(path + "/reopen", "POST", {})).status, 409);
  slots[2].start = iso(300);
  await db
    .prepare("UPDATE series SET slots=? WHERE id=?")
    .bind(JSON.stringify(slots), id)
    .run();
  row = await db.prepare("SELECT * FROM series WHERE id=?").bind(id).first();
  assert.equal(enoughFutureSlots(row), true);
  assert.equal(
    (
      await db
        .prepare(
          "SELECT " +
            futureScheduleSQL("series") +
            " AS possible FROM series WHERE id=?",
        )
        .bind(id)
        .first()
    ).possible,
    1,
  );
  assert.equal((await call(path + "/reopen", "POST", {})).status, 200);
  assert.equal((await call(path)).data.series.repliesOpen, true);
});

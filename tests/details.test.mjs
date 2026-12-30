import {modernBallotBody} from "./modern-response.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

test("host corrects event details on the same invitation; ballots and calendar identity survive, retries are idempotent", async (t) => {
  const DB = openDatabase(":memory:");
  t.after(() => DB.close());
  const app = createWorker(async () => null),
    origin = "https://schedule.example.test",
    env = { DB };
  function client() {
    const jar = new Map();
    return async function send(path, method = "GET", data, expected = 200) {
  data=await modernBallotBody(path,method,data,event=>send(event));
      const r = await app.fetch(
        new Request(origin + path, {
          method,
          headers: {
            origin,
            "content-type": "application/json",
            cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
          },
          ...(method === "GET" ? {} : { body: JSON.stringify(data || {}) }),
        }),
        env,
        {},
      );
      for (const c of r.headers.getSetCookie()) {
        const pair = c.split(";")[0],
          i = pair.indexOf("=");
        jar.set(pair.slice(0, i), pair.slice(i + 1));
      }
      assert.equal(r.status, expected, path);
      return r.headers.get("content-type")?.includes("text/calendar")
        ? (await r.text()).replace(/\r\n[ \t]/g, "")
        : r.json();
    };
  }
  const host = client(),
    other = client(),
    guest = client();
  for (const [user, mail] of [
    [host, "admin"],
    [other, "other"],
  ])
    await user(
      "/api/auth/register",
      "POST",
      {
        email: mail + "@example.test",
        name: mail,
        password: "a-test-password-123",
      },
      201,
    );
  const original = {
    title: "午餐",
    description: "周末见",
    location: "长街12号",
  };
  const fixtureYear = new Date().getUTCFullYear()+1;
  const { poll } = await host(
    "/api/polls",
    "POST",
    {
      ...original,
      timezone: "Asia/Shanghai",
      duration: 60,
      slots: [fixtureYear+"-01-10T03:30:00Z", fixtureYear+"-01-11T03:30:00Z"],
    },
    201,
  );
  const route = "/api/polls/" + poll.id,
    edit = route + "/details";
  const newer = { ...original, location: "长街21号" },
    latest = { ...newer, title: "周末午餐", description: "大厅集合" };
  await guest(edit, "PUT", newer, 401);
  await other(edit, "PUT", newer, 403);
  await guest(route);
  await guest(route + "/ballot", "PUT", {
    name: "客人",
    choices: Object.fromEntries(poll.slots.map((s) => [s.id, "yes"])),
  });
  assert.equal(
    (await host(edit, "PUT", { ...newer, previous: original })).changed,
    true,
  );
  assert.equal((await guest(route)).poll.location, newer.location);
  await host(route + "/finalize", "POST", { slotId: poll.slots[0].id });
  const before = await guest(route + "/calendar.ics");
  assert.match(before, /SEQUENCE:1/);
  await host(edit, "PUT", { ...latest, previous: newer });
  const after = await guest(route + "/calendar.ics");
  assert.equal(before.match(/^UID:.+$/m)[0], after.match(/^UID:.+$/m)[0]);
  assert.match(after, /SEQUENCE:2/);
  assert.match(after, /SUMMARY:周末午餐/);
  assert.match(after, /DESCRIPTION:大厅集合/);
  assert.match(after, /LOCATION:长街21号/);
  assert.equal(
    (await host(edit, "PUT", { ...latest, previous: newer })).changed,
    false,
  );
  await host(edit, "PUT", { ...original, previous: newer }, 409);
  const end = await guest(route);
  assert.equal(end.poll.id, poll.id);
  assert.equal(end.poll.responseCount, 1);
  assert.equal(end.mine.name, "客人");
  assert.equal(end.poll.status, "final");
  assert.match(await guest(route + "/calendar.ics"), /SEQUENCE:2/);
  await host(edit, "PUT", { ...latest, title: " " }, 400);
});

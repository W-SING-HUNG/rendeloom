import {modernBallotBody} from "./modern-response.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openDatabase } from "../server/database.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
test("portable build: Worker serves assets and runs a complete D1-backed scheduling session", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rendeloom-worker-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: root,
    env: { ...process.env, RENDELOOM_BUILD_DIR: dir },
    stdio: "pipe",
  });
  const worker = (
    await import(pathToFileURL(join(dir, "server/index.js")).href)
  ).default;
  const store = openDatabase(":memory:");
  t.after(() => store.close());
  const base = "https://schedule.example.test",
    env = { DB: store },
    browser = () => {
      const jar = new Map();
      return async function send(path, method = "GET", body) {
  body=await modernBallotBody(path,method,body,async event=>await (await send(event)).json());
        const headers = {
          "content-type": "application/json",
          origin: base,
          cookie: [...jar].map(([k, v]) => k + "=" + v).join("; "),
        };
        const r = await worker.fetch(
          new Request(base + path, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
          env,
          {},
        );
        for (const c of r.headers.getSetCookie()) {
          const pair = c.split(";")[0],
            i = pair.indexOf("=");
          jar.set(pair.slice(0, i), pair.slice(i + 1));
        }
        return r;
      };
    };
  const owner = browser(),
    guest = browser();
  const home = await guest("/");
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.ok(html.includes("RendeLoom"));
  assert.ok(html.includes('content="' + base + '/share-card.png"'));
  const preview = await guest("/share-card.png");
  assert.equal(preview.headers.get("content-type"), "image/png");
  const img = new Uint8Array(await preview.arrayBuffer());
  assert.deepEqual([...img.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const png = new DataView(img.buffer);
  assert.equal(png.getUint32(16), 1200);
  assert.equal(png.getUint32(20), 630);
  assert.equal(home.headers.get("Referrer-Policy"), "no-referrer");
  assert.match(
    home.headers.get("Content-Security-Policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal((await guest("/healthz")).status, 200);
  assert.equal((await guest("/missing-page")).status, 404);
  for (const path of ["/privacy", "/terms", "/guide", "/opensource"]) {
    const r = await guest(path);
    assert.equal(r.status, 200, path);
  }
  const account = await owner("/api/auth/register", "POST", {
    name: "林",
    email: "r@example.test",
    password: "long-secret-for-tests",
  });
  assert.equal(account.status, 201);
  assert.match(account.headers.get("set-cookie"), /Secure/);
  const fixtureYear = new Date().getUTCFullYear() + 1;
  const created = await owner("/api/polls", "POST", {
    title: "周六午餐",
    slots: [fixtureYear + "-11-02T12:00:00Z", fixtureYear + "-11-03T12:00:00Z"],
    timezone: "Asia/Shanghai",
    duration: 45,
  });
  assert.equal(created.status, 201);
  const p = (await created.json()).poll,
    path = "/api/polls/" + p.id;
  const invitation = await guest("/p/" + p.id);
  assert.match(invitation.headers.get("X-Robots-Tag"), /noindex/);
  assert.ok(!(await invitation.text()).includes(p.title));
  await guest(path);
  const vote = await guest(path + "/ballot", "PUT", {
    name: "陈",
    choices: { [p.slots[0].id]: "yes", [p.slots[1].id]: "no" },
  });
  assert.equal(vote.status, 200);
  const read = await (await owner(path)).json();
  assert.equal(read.poll.responseCount, 1);
  assert.equal(read.ranking[0].slotId, p.slots[0].id);
  assert.equal(
    (await owner(path + "/finalize", "POST", { slotId: p.slots[0].id })).status,
    200,
  );
  const ics = await guest(path + "/calendar.ics");
  assert.equal(ics.status, 200);
  assert.ok(
    (await ics.text()).includes("DTEND:" + fixtureYear + "1102T124500Z"),
  );
  const denied = await worker.fetch(
    new Request(base + path + "/ballot", {
      method: "PUT",
      headers: {
        origin: "https://other.example.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({responseId:null}),
    }),
    env,
    {},
  );
  assert.equal(denied.status, 403);

  // The same bundled Worker must execute the newer modules, not just resolve their imports.
  const okJson = async (client, url, method = "GET", body, status = 200) => {
    const response = await client(url, method, body);
    assert.equal(response.status, status, url);
    return response.json();
  };
  const { workspace } = await okJson(
    owner,
    "/api/workspaces",
    "POST",
    { name: "Reading group" },
    201,
  );
  const teamInvite = await okJson(
    owner,
    "/api/workspaces/" + workspace.id + "/invites",
    "POST",
    { role: "editor" },
    201,
  );
  const editor = browser();
  await okJson(
    editor,
    "/api/auth/register",
    "POST",
    {
      name: "Editor",
      email: "editor@example.test",
      password: "fictional-test-password",
    },
    201,
  );
  await okJson(
    editor,
    "/api/workspaces/accept",
    "POST",
    { token: teamInvite.token },
    201,
  );
  const nextYear = new Date().getUTCFullYear() + 1;
  const plan = await okJson(
    owner,
    "/api/series",
    "POST",
    {
      title: "Series",
      timezone: "UTC",
      duration: 60,
      sessionCount: 2,
      workspaceId: workspace.id,
      slots: [
        nextYear + "-05-01T12:00:00Z",
        nextYear + "-05-02T12:00:00Z",
        nextYear + "-05-03T12:00:00Z",
      ],
    },
    201,
  );
  const seriesPath = "/api/series/" + plan.id;
  const offered = await okJson(guest, seriesPath);
  await okJson(guest, seriesPath + "/ballot", "PUT", {
    name: "Participant",
    choices: Object.fromEntries(offered.series.slots.map((x) => [x.id, "yes"])),
  });
  const management = await okJson(editor, seriesPath);
  assert.equal(management.isOwner, true);
  assert.equal(management.result.slotIds.length, 2);
  await okJson(editor, seriesPath + "/finalize", "POST", {
    slotIds: management.result.slotIds,
    revision: management.series.revision,
  });
  assert.equal(
    (await (await guest(seriesPath + "/calendar.ics")).text()).split(
      "BEGIN:VEVENT",
    ).length - 1,
    2,
  );
  const profile = await okJson(owner, "/api/availability", "PUT", {
    timezone: "UTC",
    weekly: Array.from({ length: 7 }, () => [["00:00", "24:00"]]),
    exceptions: [],
    version: 0,
  });
  assert.equal(profile.schedule.timezone, "UTC");
  const { type } = await okJson(
    owner,
    "/api/appointment-types",
    "POST",
    {
      title: "Appointment",
      description: "",
      location: "",
      duration: 30,
      step: 60,
      bufferBefore: 0,
      bufferAfter: 0,
      minNotice: 0,
      horizonDays: 7,
      dailyLimit: 0,
      active: true,
    },
    201,
  );
  const open = "/api/book/" + type.id;
  const slots = await okJson(guest, open);
  assert(slots.slots.length > 0);
  const key = "ab".repeat(32);
  const receipt = await okJson(
    guest,
    open,
    "POST",
    {
      start: slots.slots[0].start,
      key,
      name: "Guest",
      contact: "guest@example.test",
      note: "",
    },
    201,
  );
  assert.equal(
    (await okJson(guest, open + "/receipt", "POST", { key })).booking.id,
    receipt.booking.id,
  );
  const day = receipt.booking.start.slice(0, 10);
  const next = new Date(Date.parse(day + "T00:00:00Z") + 86400000)
    .toISOString()
    .slice(0, 10);
  const myCalendar = await okJson(
    owner,
    "/api/calendar?from=" + day + "&to=" + next,
  );
  assert(myCalendar.events.some((e) => e.kind === "booking"));
  const accountData = await okJson(owner, "/api/account/export", "POST", {
    password: "long-secret-for-tests",
  });
  assert(accountData.series.some((s) => s.id === plan.id));
  assert(accountData.appointments.some((b) => b.id === receipt.booking.id));
  assert(!JSON.stringify(accountData).includes("guest@example.test"));

  // Exercise the release's newest SQL and modules through the compiled Worker too.
  const existing = (await okJson(owner, path)).poll;
  const archived = await okJson(owner, path + "/lifecycle", "PUT", {
    replyDeadline: existing.replyDeadline,
    paused: existing.repliesPaused,
    archived: true,
    revision: existing.lifecycleRevision,
  });
  assert.equal(archived.lifecycle.archived, true);
  const clone = await okJson(
    owner,
    path + "/duplicate",
    "POST",
    {
      slots: [
        fixtureYear + "-12-01T12:00:00Z",
        fixtureYear + "-12-02T12:00:00Z",
      ],
    },
    201,
  );
  assert.equal(
    (await okJson(owner, "/api/polls/" + clone.id)).poll.responseCount,
    0,
  );
  const privateSlot = slots.slots.find(
    (s) => s.start !== receipt.booking.start,
  );
  const busy = await okJson(
    owner,
    "/api/busy-blocks",
    "POST",
    {
      title: "Private time",
      timezone: "UTC",
      start: privateSlot.start,
      end: privateSlot.end,
      repeatWeeks: 1,
      repeatCount: 1,
    },
    201,
  );
  assert(busy.block.id);
  const refreshedSlots = await okJson(guest, open);
  assert(!refreshedSlots.slots.some((s) => s.start === privateSlot.start));
  const bookingPath = "/api/bookings/" + receipt.booking.id;
  const moveOptions = await okJson(guest, bookingPath + "/options", "POST", {
    key,
    days: 7,
  });
  const move = moveOptions.slots.find(
    (s) => s.start !== receipt.booking.start && s.start !== privateSlot.start,
  );
  assert(move);
  const moved = await okJson(guest, bookingPath + "/reschedule", "POST", {
    key,
    start: move.start,
    sequence: receipt.booking.sequence,
  });
  assert.equal(moved.booking.id, receipt.booking.id);
  assert.equal(moved.booking.start, move.start);
  const updates = await okJson(owner, "/api/inbox");
  assert(updates.unreadCount > 0);
  assert(
    updates.items.some(
      (i) => i.kind === "booking" && i.action === "rescheduled",
    ),
  );
  await okJson(owner, "/api/inbox/read-all", "PUT", {});
  assert.equal((await okJson(owner, "/api/inbox")).unreadCount, 0);
  const rangeStart = privateSlot.start.slice(0, 10),
    rangeEnd = new Date(Date.parse(rangeStart + "T00:00:00Z") + 8 * 86400000)
      .toISOString()
      .slice(0, 10);
  assert(
    (
      await okJson(
        owner,
        "/api/calendar?from=" + rangeStart + "&to=" + rangeEnd,
      )
    ).events.some((e) => e.kind === "busy"),
  );
  await okJson(guest, bookingPath + "/cancel", "POST", { key });
  const erased = await okJson(owner, bookingPath + "/guest", "DELETE", {});
  assert(erased.booking.anonymizedAt);
  assert.equal(erased.booking.contact, "");
  assert.equal(
    (await guest(bookingPath + "/access", "POST", { key })).status,
    410,
  );
  const updatedData = await okJson(owner, "/api/account/export", "POST", {
    password: "long-secret-for-tests",
  });
  assert(updatedData.busyBlocks.some((b) => b.id === busy.block.id));
  assert(updatedData.polls.find((row) => row.id === p.id).archived === true);
  for (const route of [
    "/calendar",
    "/availability",
    "/series",
    "/workspaces",
    "/appointment-types",
    "/bookings",
    "/busy",
    "/inbox",
    "/s/" + plan.id,
    "/book/" + type.id,
  ]) {
    const page = await guest(route);
    assert.equal(page.status, 200, route);
    assert.match(page.headers.get("X-Robots-Tag"), /noindex/i, route);
  }
});

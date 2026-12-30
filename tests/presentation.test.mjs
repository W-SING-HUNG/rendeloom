import test from "node:test";
import assert from "node:assert/strict";
import {
  wallToISO,
  clock,
  localDate,
  day,
  zoneLabel,
  esc,
  durationLabel,
  api,
  accountApi,
  setAuthenticatedUser,
  state,
  safeNext,
} from "../public/ui.js";
function mockVerifiedAccount() {
  const previous=globalThis.location, oldUser=state.user, oldKnown=state.identityKnown, oldEpoch=state.accountEpoch;
  const id="a".repeat(32);
  globalThis.location={href:"https://rendeloom.example/",origin:"https://rendeloom.example"};
  setAuthenticatedUser({id,name:"Reader"},{announce:false});
  return {id,request:accountApi(()=>true,id),restore(){
    if(previous===undefined)delete globalThis.location;else globalThis.location=previous;
    Object.assign(state,{user:oldUser,identityKnown:oldKnown,accountEpoch:oldEpoch});
  }};
}
test("wall clock selects the same instant across half-hour and quarter-hour zones", () => {
  for (const [ymd, t, z, iso] of [
    ["2027-01-01", "00:00", "Asia/Shanghai", "2026-12-31T16:00:00.000Z"],
    ["2027-01-01", "06:30", "Asia/Kathmandu", "2027-01-01T00:45:00.000Z"],
    ["2027-01-02", "00:30", "Pacific/Chatham", "2027-01-01T10:45:00.000Z"],
    ["2027-06-30", "17:30", "Australia/Lord_Howe", "2027-06-30T07:00:00.000Z"],
    ["2027-07-01", "22:30", "America/New_York", "2027-07-02T02:30:00.000Z"],
  ]) {
    assert.equal(wallToISO(ymd, t, z), iso);
    assert.equal(clock(iso, z), t);
    assert.equal(localDate(iso, z), ymd);
  }
});
test("DST gaps and folds require another unambiguous local time", () => {
  assert.throws(
    () => wallToISO("2027-03-14", "02:30", "America/New_York"),
    /不存在/,
  );
  assert.throws(
    () => wallToISO("2027-11-07", "01:30", "America/New_York"),
    /两次/,
  );
  assert.throws(
    () => wallToISO("2027-04-04", "01:45", "Australia/Lord_Howe"),
    /两次/,
  );
  assert.throws(() => wallToISO("2027-02-30", "11:00", "Asia/Shanghai"));
  assert.throws(() => wallToISO("2027-01-01", "25:00", "Asia/Shanghai"));
});
test("visitor content is escaped and meeting durations read naturally", () => {
  assert.equal(esc('<b title="A&B">'), "&lt;b title=&quot;A&amp;B&quot;&gt;");
  assert.equal(esc(null), "");
  assert.equal(durationLabel(90), "1 小时 30 分钟");
  assert.match(zoneLabel("Asia/Shanghai"), /北京/);
  assert.match(day("2099-05-05T00:00:00Z", "UTC"), /2099/);
});
test("frontend DELETE uses the same JSON request contract as other mutations", async () => {
  const original = globalThis.fetch, fixture=mockVerifiedAccount();
  let sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push(options);
    if(new URL(url).pathname==="/api/me")return Response.json({user:{id:fixture.id}});
    return Response.json({ ok: true },{headers:{"X-RL-Account":fixture.id}});
  };
  try {
    await fixture.request("/api/polls/"+"b".repeat(32), "DELETE");
    await api("/api/me");
    assert.equal(sent[0].headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(sent[0].body), {});
    assert.equal(sent[1].body, undefined);
    assert.equal(sent[1].credentials, "same-origin");
    assert.equal(sent[0].headers["X-RL-Context"],"1");
    assert.equal(sent[0].headers["X-RL-Expected-Account"],fixture.id);
    assert.equal(Object.hasOwn(sent[1].headers,"X-RL-Expected-Account"),false);
    assert.equal(sent.length,3);
    assert.equal(sent[2].credentials,"same-origin");
  } finally {
    globalThis.fetch = original;fixture.restore();
  }
});
test("post-login destination is restricted to internal product paths", () => {
  const prior = globalThis.location;
  try {
    for (const [q, expected] of [
      ["/new", "/new"],
      ["/p/s2f3", "/p/s2f3"],
      ["//bad.test", "/dashboard"],
      ["https://outside.test", "/dashboard"],
      ["/new?x=1", "/dashboard"],
    ]) {
      globalThis.location = {
        href: "https://test.invalid/login?next=" + encodeURIComponent(q),
      };
      assert.equal(safeNext(), expected);
    }
  } finally {
    if (prior === undefined) delete globalThis.location;
    else globalThis.location = prior;
  }
});
test("a native share sheet cancellation never copies or transmits; unsupported platforms offer copying", async () => {
  const { shareInvitation, canShareInvitation } = await import(
    "../public/ui.js"
  );
  const info = {
    title: "邀约",
    text: "一起约时间",
    url: "https://example.test/p/abcd",
  };
  let copied = [],
    sent = [];
  const copy = async (v) => copied.push(v);
  assert.equal(canShareInvitation(info, {}), false);
  assert.equal(
    await shareInvitation(info, { share: async (v) => sent.push(v) }, copy),
    "shared",
  );
  assert.deepEqual(sent, [info]);
  assert.deepEqual(copied, []);
  assert.equal(
    await shareInvitation(
      info,
      {
        share: async () => {
          throw new DOMException("cancel", "AbortError");
        },
      },
      copy,
    ),
    "cancelled",
  );
  assert.deepEqual(copied, []);
  assert.equal(
    await shareInvitation(
      info,
      { canShare: () => false, share: async () => {} },
      copy,
    ),
    "copied",
  );
  assert.equal(
    await shareInvitation(
      info,
      {
        share: async () => {
          throw Error("not available");
        },
      },
      copy,
    ),
    "copied",
  );
  assert.deepEqual(copied, [info.url, info.url]);
});
test("network timeouts preserve uncertainty about writes and do not retry them", async () => {
  const save = globalThis.fetch, fixture=mockVerifiedAccount();
  let attempts = 0;
  globalThis.fetch = (_, opt) =>
    new Promise((_, reject) => {
      attempts++;
      opt.signal.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  try {
    await assert.rejects(api("/api/me", "GET", undefined, 3), /连接超时/);
    await assert.rejects(
      fixture.request("/api/polls", "POST", {}, 3),
      /先刷新查看是否已保存/,
    );
    assert.equal(attempts, 2);
  } finally {
    globalThis.fetch = save;fixture.restore();
  }
});

test("event edits send only the editable fields and original values to detect conflicts", async () => {
  const { detailsPayload } = await import("../public/poll-ui.js");
  const original = {
    title: "原来的晚餐",
    description: "早些到",
    location: "甲餐厅",
    status: "final",
    finalSlotId: "slot-001",
  };
  const changed = {
    title: "  更新的晚餐 ",
    description: "",
    location: "乙餐厅",
    status: "open",
    finalSlotId: "hijack",
  };
  const payload = detailsPayload(changed, original);
  assert.deepEqual(payload, {
    title: "更新的晚餐",
    description: "",
    location: "乙餐厅",
    previous: {
      title: "原来的晚餐",
      description: "早些到",
      location: "甲餐厅",
    },
  });
  assert.equal(original.location, "甲餐厅");
  assert.throws(() => detailsPayload({ title: " " }, original), /邀约标题/);
  assert.throws(
    () => detailsPayload({ ...changed, location: "a".repeat(181) }, original),
    /180/,
  );
});

test("weekly availability validates all seven weekdays, sorts intervals and preserves a closed exception", async () => {
  const { cleanAvailability } = await import("../public/availability-ui.js");
  const draft = {
    timezone: "Asia/Shanghai",
    version: 2,
    weekly: [
      [],
      [
        ["14:00", "17:00"],
        ["09:00", "12:00"],
      ],
      [],
      [],
      [],
      [],
      [["23:00", "24:00"]],
    ],
    exceptions: [{ date: "2027-01-08", windows: [] }],
  };
  const clean = cleanAvailability(draft);
  assert.equal(clean.version, 2);
  assert.deepEqual(clean.weekly[1], [
    ["09:00", "12:00"],
    ["14:00", "17:00"],
  ]);
  assert.deepEqual(clean.exceptions, draft.exceptions);
  assert.deepEqual(clean.weekly[6], [["23:00", "24:00"]]);
  assert.throws(
    () =>
      cleanAvailability({
        ...draft,
        weekly: [
          [],
          [
            ["10:00", "13:00"],
            ["12:00", "14:00"],
          ],
          [],
          [],
          [],
          [],
          [],
        ],
      }),
    /重叠/,
  );
  assert.throws(
    () =>
      cleanAvailability({
        ...draft,
        exceptions: [{ date: "2027-02-30", windows: [] }],
      }),
    /正确日期/,
  );
  assert.throws(
    () =>
      cleanAvailability({
        ...draft,
        exceptions: [...draft.exceptions, ...draft.exceptions],
      }),
    /重复/,
  );
});
test("appointment rules serialize exactly as contract, including disabled and optimistic version", async () => {
  const { appointmentPayload, normalizeGuest, slotClock } = await import(
    "../public/booking-ui.js"
  );
  const f = new FormData();
  for (const [k, v] of Object.entries({
    title: "  30 分钟交流 ",
    description: "",
    location: "图书馆",
    duration: "30",
    step: "15",
    bufferBefore: "5",
    bufferAfter: "10",
    minNotice: "120",
    horizonDays: "45",
    dailyLimit: "0",
  }))
    f.set(k, v);
  const body = appointmentPayload(f, 4);
  assert.equal(body.title, "30 分钟交流");
  assert.equal(body.active, false);
  assert.equal(body.version, 4);
  assert.equal(body.bufferAfter, 10);
  assert.equal(body.dailyLimit, 0);
  f.set("duration", "481");
  assert.throws(() => appointmentPayload(f, 4), /预约时长/);
  const guest = new FormData();
  guest.set("name", " 小李 ");
  guest.set("contact", " 123 ");
  guest.set("note", " ");
  assert.deepEqual(normalizeGuest("2027-02-21T01:00:00.000Z", guest), {
    start: "2027-02-21T01:00:00.000Z",
    name: "小李",
    contact: "123",
    note: "",
  });
  assert.notEqual(
    slotClock("2027-11-07T05:30:00.000Z", "America/New_York"),
    slotClock("2027-11-07T06:30:00.000Z", "America/New_York"),
  );
});
test("login redirect accepts new app routes and an exact workspace creation context without general query or external navigation", () => {
  const prev = globalThis.location;
  const origin = "https://test.invalid";
  const id = "a".repeat(32);
  try {
    const cases = [
      ["/calendar", "/calendar"],
      ["/join/token", "/join/token"],
      ["/bookings", "/bookings"],
      ["/booking/" + id, "/booking/" + id],
      ["/new?workspace=" + id, "/new?workspace=" + id],
      ["/series/new?workspace=" + id, "/series/new?workspace=" + id],
      ["/new?workspace=" + id + "&next=https://bad.test", "/dashboard"],
      ["/booking/" + id + "#key=secret", "/dashboard"],
    ];
    for (const [value, expected] of cases) {
      globalThis.location = {
        origin,
        href: origin + "/login?next=" + encodeURIComponent(value),
      };
      assert.equal(safeNext(), expected);
    }
  } finally {
    if (prev === undefined) delete globalThis.location;
    else globalThis.location = prev;
  }
});

test("new appointment initialization validates an explicit timezone but existing edits cannot overwrite availability", async () => {
  const { appointmentPayload } = await import("../public/booking-ui.js");
  const data = new FormData();
  for (const [k, v] of Object.entries({
    title: "首次预约",
    active: "on",
    duration: "45",
    step: "15",
    bufferBefore: "0",
    bufferAfter: "0",
    minNotice: "60",
    horizonDays: "30",
    dailyLimit: "2",
    timezone: "Asia/Shanghai",
  }))
    data.set(k, v);
  assert.equal(appointmentPayload(data).timezone, "Asia/Shanghai");
  assert.equal(appointmentPayload(data, 4).timezone, undefined);
  data.set("timezone", "Bad/Zone");
  assert.throws(() => appointmentPayload(data), /时区/);
});
test("receipt recovery performs a read-only key lookup and refuses external or different-key redirects", async () => {
  const { lookupReceipt, receiptPath, canResetAttempt } = await import(
    "../public/booking-ui.js"
  );
  const id = "a".repeat(32),
    bookId = "b".repeat(32),
    key = "c".repeat(64),
    good = "/booking/" + bookId + "#key=" + key;
  assert.equal(receiptPath({ managePath: good }, key), good);
  assert.throws(() =>
    receiptPath({ managePath: "https://bad.test" + good }, key),
  );
  assert.throws(() => receiptPath({ managePath: good }, "f".repeat(64)));
  const original = globalThis.fetch, originalLocation=Object.getOwnPropertyDescriptor(globalThis,"location"),
    calls = [];
  Object.defineProperty(globalThis,"location",{value:new URL("https://booking.example.invalid/"),configurable:true});
  try {
    globalThis.fetch = async (url, opts) => {
      calls.push([url, opts]);
      return Response.json({ ok: true, managePath: good },{headers:{"X-RL-Account":"none"}});
    };
    assert.equal(await lookupReceipt(id, key), good);
    assert.equal(new URL(calls[0][0]).pathname, "/api/book/" + id + "/receipt");
    assert.equal(calls[0][1].headers["X-RL-Context"],"1");
    assert.equal(calls[0][1].headers["X-RL-Expected-Account"],"visitor");
    assert.equal(calls[0][1].method, "POST");
    assert.deepEqual(JSON.parse(calls[0][1].body), { key });
    globalThis.fetch = async () =>
      Response.json(
        { error: "not found", code: "receipt_not_found" },
        { status: 404 },
      );
    await assert.rejects(
      lookupReceipt(id, key),
      (error) => error.code === "receipt_not_found" && !canResetAttempt(error),
    );
    assert.equal(canResetAttempt({ status: 400 }), true);
    assert.equal(canResetAttempt({ code: "slot_unavailable" }), true);
    assert.equal(canResetAttempt({ code: "key_reused" }), false);
    assert.equal(canResetAttempt({ status: 500 }), false);
  } finally {
    globalThis.fetch = original;
    if(originalLocation)Object.defineProperty(globalThis,"location",originalLocation);else delete globalThis.location;
  }
});

test("ordinary booking slots show one shared offset and autumn DST folds stay distinguishable", async () => {
  const { describeBookingSlots, preferredBookingDate, bookingRange } =
    await import("../public/booking-ui.js");
  const ordinary = [
    {
      start: "2027-02-12T01:00:00Z",
      end: "2027-02-12T01:30:00Z",
      date: "2027-02-12",
    },
    {
      start: "2027-02-12T02:00:00Z",
      end: "2027-02-12T02:30:00Z",
      date: "2027-02-12",
    },
  ];
  const common = describeBookingSlots(ordinary, "Asia/Tokyo");
  assert.equal(common.commonOffset, "GMT+9");
  assert.equal(common.options[0].range, "10:00—10:30");
  assert.equal(common.options[0].range.includes("GMT"), false);
  const folded = describeBookingSlots(
    [
      { start: "2027-11-07T05:30:00Z", end: "2027-11-07T05:45:00Z" },
      { start: "2027-11-07T06:30:00Z", end: "2027-11-07T06:45:00Z" },
    ],
    "America/New_York",
  );
  assert.equal(folded.commonOffset, "");
  assert.equal(folded.options[0].range, folded.options[1].range);
  assert.notEqual(folded.options[0].offset, folded.options[1].offset);
  assert.equal(
    describeBookingSlots(
      [{ start: "2027-11-07T05:45:00Z", end: "2027-11-07T06:15:00Z" }],
      "America/New_York",
    ).options[0].offset,
    "GMT-4 → GMT-5",
  );
  assert.equal(
    preferredBookingDate({
      from: "2027-02-10",
      lastDate: "2027-02-16",
      slots: ordinary,
    }),
    "2027-02-12",
  );
  assert.equal(
    preferredBookingDate({
      from: "2027-02-10",
      lastDate: "2027-02-16",
      slots: [],
    }),
    "2027-02-10",
  );
  const cross = bookingRange(
    "2027-02-12T14:45:00Z",
    "2027-02-12T15:15:00Z",
    "Asia/Tokyo",
  );
  assert.match(cross, /2月12日/);
  assert.match(cross, /2月13日/);
  assert.match(cross, /23:45/);
  assert.match(cross, /00:15/);
  assert.doesNotMatch(
    bookingRange("2027-02-12T01:00:00Z", "2027-02-12T01:30:00Z", "Asia/Tokyo"),
    /GMT\+9.*GMT\+9/,
  );
});

test("booking lifecycle controls differ for a future guest, ended owner and cleared history", async () => {
  const { bookingActions, movePayload } = await import(
    "../public/booking-ui.js"
  );
  const now = Date.parse("2027-02-10T10:00:00Z");
  const future = {
    status: "confirmed",
    start: "2027-02-10T11:00:00Z",
    end: "2027-02-10T11:30:00Z",
    anonymizedAt: null,
  };
  assert.deepEqual(bookingActions(future, true, now), {
    canMove: true,
    canCancel: true,
    canErase: false,
    completed: false,
  });
  const ended = {
    ...future,
    start: "2027-02-10T09:00:00Z",
    end: "2027-02-10T09:30:00Z",
  };
  assert.deepEqual(bookingActions(ended, false, now), {
    canMove: false,
    canCancel: false,
    canErase: true,
    completed: true,
  });
  assert.equal(bookingActions(ended, true, now).canErase, false);
  assert.equal(
    bookingActions({ ...future, status: "cancelled" }, false, now).canErase,
    true,
  );
  assert.equal(
    bookingActions(
      { ...ended, anonymizedAt: "2027-02-10T09:45:00Z" },
      false,
      now,
    ).canErase,
    false,
  );
  const key = "f".repeat(64);
  assert.deepEqual(movePayload(key, future.start, 7), {
    key,
    start: future.start,
    sequence: 7,
  });
  assert.deepEqual(movePayload(null, future.start, 7), {
    start: future.start,
    sequence: 7,
  });
  assert.throws(() => movePayload(key, future.start, -1));
  assert.throws(() => movePayload("bad", future.start, 7));
});
test("new inbox and busy routes are safe post-login destinations and badge never invents a count", async () => {
  const { unreadBadgeLabel } = await import("../public/app-shell.js");
  assert.equal(unreadBadgeLabel(0), "");
  assert.equal(unreadBadgeLabel(null), "");
  assert.equal(unreadBadgeLabel(-1), "");
  assert.equal(unreadBadgeLabel(8), "8");
  assert.equal(unreadBadgeLabel(100), "99+");
  const prev = globalThis.location,
    origin = "https://test.invalid";
  try {
    for (const route of ["/inbox", "/busy"]) {
      globalThis.location = {
        origin,
        href: origin + "/login?next=" + encodeURIComponent(route),
      };
      assert.equal(safeNext(), route);
    }
  } finally {
    if (prev === undefined) delete globalThis.location;
    else globalThis.location = prev;
  }
});

test("locale selection is explicit, backwards compatible and keeps machine date/time values stable", async () => {
  const { resolveLocale, locale, setLocale, t, publicLink } = await import(
    "../public/i18n.js"
  );
  assert.equal(resolveLocale("", ""), "zh-CN");
  assert.equal(resolveLocale("?lang=en", "zh-CN"), "en");
  assert.equal(resolveLocale("?lang=zh", "en"), "zh-CN");
  assert.equal(resolveLocale("?lang=unknown", "en"), "en");
  const prior = globalThis.location;
  try {
    globalThis.location = {
      origin: "https://example.test",
      href:
        "https://example.test/login?next=" + encodeURIComponent("/new?lang=en"),
    };
    assert.equal(safeNext(), "/new?lang=en");
    setLocale("en");
    assert.equal(locale(), "en");
    assert.equal(t("中文", "English"), "English");
    const stamp = "2027-02-12T15:00:00Z";
    assert.equal(clock(stamp, "Asia/Tokyo"), "00:00");
    assert.equal(localDate(stamp, "Asia/Tokyo"), "2027-02-13");
    assert.match(day(stamp, "Asia/Tokyo"), /Feb/);
    const key = "a".repeat(64);
    const link = new URL(
      publicLink("/booking/" + "b".repeat(32) + "#key=" + key),
    );
    assert.equal(link.origin, "https://example.test");
    assert.equal(link.search, "?lang=en");
    assert.equal(link.hash, "#key=" + key);
    assert.equal(link.searchParams.has("key"), false);
    assert.throws(() => publicLink("//example.invalid"));
    assert.throws(() => publicLink("https://example.invalid"));
    setLocale("zh");
    assert.equal(locale(), "zh-CN");
    assert.equal(new URL(publicLink("/p/sample")).search, "");
  } finally {
    setLocale("zh");
    if (prior === undefined) delete globalThis.location;
    else globalThis.location = prior;
  }
});
test("API requests send the exact chosen language without altering request semantics", async () => {
  const { setLocale } = await import("../public/i18n.js");
  const saved = globalThis.fetch,
    requests = [], fixture=mockVerifiedAccount();
  try {
    globalThis.fetch = async (url, opts) => {
      requests.push(opts);
      if(new URL(url).pathname==="/api/me")return Response.json({user:{id:fixture.id}});
      return Response.json({ ok: true },{headers:{"X-RL-Account":fixture.id}});
    };
    setLocale("en");
    await api("/api/me");
    await fixture.request("/api/polls/"+"b".repeat(32), "DELETE", {});
    setLocale("zh");
    await api("/api/me");
    assert.equal(requests[0].headers["X-RL-Language"], "en");
    assert.equal(requests[0].body, undefined);
    assert.equal(requests[1].headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(requests[1].body), {});
    assert.equal(requests[2].headers["X-RL-Language"], "en");
    assert.equal(requests[3].headers["X-RL-Language"], "zh-CN");
    assert.equal(requests.length,4);
    assert.equal(requests[1].headers["X-RL-Expected-Account"],fixture.id);
  } finally {
    globalThis.fetch = saved;fixture.restore();
    setLocale("zh");
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../public/i18n.js";
import {
  shiftedSlots,
  deadlineFromForm,
  shareText,
  eventLabel,
  replyNotice,
} from "../public/lifecycle-ui.js";

test("copy preserves local weekdays, spacing, wall time and seconds across DST", () => {
  const slots = [
    { id: "a", start: "2026-02-25T14:15:12.250Z" },
    { id: "b", start: "2026-03-02T18:45:00.000Z" },
  ];
  assert.deepEqual(shiftedSlots(slots, "2027-03-17", "America/New_York"), [
    "2027-03-17T13:15:12.250Z",
    "2027-03-22T17:45:00.000Z",
  ]);
  assert.throws(
    () =>
      shiftedSlots(
        [{ id: "c", start: "2027-03-01T07:30:00.000Z" }],
        "2027-03-14",
        "America/New_York",
      ),
    /不存在/,
  );
  assert.throws(
    () =>
      shiftedSlots(
        [{ id: "d", start: "2027-11-01T05:30:00.000Z" }],
        "2027-11-07",
        "America/New_York",
      ),
    /出现两次/,
  );
  assert.throws(() => shiftedSlots(slots, "2027-02-29", "UTC"), /有效日期/);
});
test("deadline form requires both fields and treats blank as no automatic cutoff", () => {
  const f = new FormData();
  assert.equal(deadlineFromForm(f, "UTC"), null);
  f.set("deadlineDate", "2028-03-03");
  assert.throws(() => deadlineFromForm(f, "UTC"), /同时/);
  f.set("deadlineTime", "10:15");
  assert.equal(deadlineFromForm(f, "Asia/Tokyo"), "2028-03-03T01:15:00.000Z");
});
test("sharing text only uses provided public event metadata, and represents closed and finalized states accurately", () => {
  const e = {
    title: "Weekly tea",
    location: "Cafe",
    status: "open",
    timezone: "UTC",
    replyDeadline: "2028-02-29T09:00:00Z",
    repliesOpen: true,
    slots: [{ id: "x", start: "2028-03-01T16:00:00Z" }],
  };
  const url = "https://schedule.example/p/public-id";
  assert.match(shareText(e, url), /回应截止/);
  assert.equal(eventLabel(e), "征集中");
  const closed = { ...e, repliesOpen: false, repliesPaused: true };
  assert.match(shareText(closed, url), /回应已关闭/);
  assert.equal(eventLabel(closed), "回应已关闭");
  assert.match(replyNotice(closed, "UTC"), /暂停收集/);
  const final = {
    ...e,
    status: "final",
    finalSlotId: "x",
    mine: { name: "not public" },
  };
  assert.match(shareText(final, url), /时间已确定/);
  assert(!shareText(final, url).includes("not public"));
  assert.equal(shareText(final, url).split("\n").at(-1), url);
});

test("deadline sharing uses the selected language's parentheses", () => {
  const event = {
    title: "Weekly tea",
    status: "open",
    timezone: "UTC",
    replyDeadline: "2028-02-29T09:00:00Z",
    repliesOpen: true,
    slots: [{ id: "x", start: "2028-03-01T16:00:00Z" }],
  };
  const url = "https://schedule.example/p/public-id";
  try {
    setLocale("en");
    const en = shareText(event, url).split("\n").find((line) => line.startsWith("Response deadline: "));
    assert.match(en, / \(UTC\)$/);
    assert.doesNotMatch(en, /[（）]/);
    setLocale("zh");
    const zh = shareText(event, url).split("\n").find((line) => line.startsWith("回应截止："));
    assert.match(zh, /（UTC）$/);
  } finally {
    setLocale("zh");
  }
});

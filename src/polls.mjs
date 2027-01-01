import { canonicalZone } from "../public/iana-clock.js";
import { json, fail, readJSON, randomId, cookie } from "./http.mjs";
import { clientNetwork, rateLimit } from "./rate-limit.mjs";
import { handleResponseTransfer } from "./response-transfer.mjs";
import { pollConflictFree, blockedEventSlots } from "./event-occupancy.mjs";
import {
  activeVote, assertCandidateRevision, candidateConflict, candidateView,
  parseActiveChoices, slotTotals, voteSummary, futureVoteSQL, assertFutureVote,
  activeBallotsReadSQL,
} from "./candidates.mjs";
import {
  replyMetadata,
  publicLifecycle,
  requireReplies,
  replyOpenSQL,
  validateDeadline,
} from "./lifecycle.mjs";
import {
  eventAccess,
  eventPermission,
  visibleEventList,
  accessArgs,
  assertManage,
  assertExpectedAccount,
  workspaceField,
  destinationPermission,
  destinationArgs,
  assertDestination,
  moveEvent,
} from "./event-access.mjs";

const CAPACITY = 500,
  POLL_LIMIT = 250,
  encoder = new TextEncoder();
const oneDay = 86400;
export function responseChanged() {
  fail(409, "此浏览器的回应状态已改变，请查看最新回应后再操作。", "response_changed");
}
export function assertExpectedResponse(data, row) {
  // A stale pre-transfer form without identity could otherwise overwrite a
  // newly transferred response or silently create a duplicate on the old device.
  if (!Object.hasOwn(data, "responseId"))
    fail(409, "请刷新邀约页面，再提交或撤回回应。", "response_client_outdated");
  const expected = data.responseId;
  if (expected !== null && (typeof expected !== "string" || !/^[a-f0-9]{32}$/.test(expected)))
    fail(400, "回应标识不正确。", "invalid_response_id");
  if ((row?.id ?? null) !== expected) responseChanged();
}
const guestCookie = (id) => "rl_v_" + id;
const chars = (s) => Array.from(s).length;
export const field = (
  s,
  { label, max, required = false, multiline = false },
) => {
  if (s == null && !required) return "";
  if (typeof s !== "string") fail(400, label + "格式不正确");
  s = s.trim().replace(/\r\n?/g, "\n").normalize("NFC");
  if (
    (required && !s) ||
    chars(s) > max ||
    (multiline ? /[\x00-\x08\x0B-\x1F\x7F]/ : /[\x00-\x1F\x7F]/).test(s)
  )
    fail(400, label + "格式不正确");
  return s;
};
const now = () => new Date().toISOString();
const ch = (r) => Number(r?.meta?.changes ?? r?.changes ?? 0);
const allEntries = (r) => r?.results ?? [];
const missing = () => fail(404, "找不到这个活动");
function requireOpen(p) {
  if (p.status !== "open") fail(409, "时间已确定，请发起人重新开放后再修改");
}
function tz(s) {
  if (typeof s !== "string" || s.length > 80 || !s.trim() || /^[+\-]/.test(s))
    fail(400, "请选择有效时区");
  try {
    return canonicalZone(s);
  } catch {
    fail(400, "请选择有效时区");
  }
}
function utc(s) {
  if (typeof s !== "string" || s.length > 40) fail(400, "候选时间需要包含时区");
  const m =
    /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.exec(
      s,
    );
  if (
    !m ||
    +m[1] < 1000 ||
    +m[1] > 9998 ||
    +m[2] < 1 ||
    +m[2] > 12 ||
    +m[3] < 1 ||
    +m[3] > new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate() ||
    +m[4] > 23 ||
    +m[5] > 59 ||
    +(m[6] || 0) > 59 ||
    !Number.isFinite(Date.parse(s))
  )
    fail(400, "候选时间无效");
  return new Date(s).toISOString();
}
export function rankSlots(slots, ballots) {
  const scores = slotTotals(slots, ballots);
  const time = Object.fromEntries(slots.map((s) => [s.id, s.start]));
  return scores.sort(
    (a, b) =>
      Number(a.unanswered > 0) - Number(b.unanswered > 0) ||
      a.requiredNo - b.requiredNo ||
      a.requiredUnanswered - b.requiredUnanswered ||
      a.requiredMaybe - b.requiredMaybe ||
      a.unanswered - b.unanswered ||
      a.no - b.no ||
      b.yes - a.yes ||
      time[a.slotId].localeCompare(time[b.slotId]) ||
      a.slotId.localeCompare(b.slotId),
  );
}
const esc = (v) =>
  String(v)
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
const stamp = (s) =>
  new Date(s)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
function foldLine(s) {
  let str = "",
    bytes = 0;
  for (const c of s) {
    const n = encoder.encode(c).length;
    if (bytes + n > 75) {
      str += "\r\n ";
      bytes = 1;
    }
    str += c;
    bytes += n;
  }
  return str;
}
export async function calendarDocument(p, slot) {
  const uid = await digest("calendar:rende-loom:" + p.id);
  return (
    [
      "BEGIN:VCALENDAR",
      "PRODID:-//RendeLoom//Scheduling//ZH-CN",
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      "UID:" + uid + "@rendeloom",
      "DTSTAMP:" + stamp(p.finalized_at),
      "SEQUENCE:" + p.sequence,
      "DTSTART:" + stamp(slot.start),
      "DTEND:" + stamp(Date.parse(slot.start) + p.duration * 60000),
      "SUMMARY:" + esc(p.title),
      ...(p.location ? ["LOCATION:" + esc(p.location)] : []),
      ...(p.description ? ["DESCRIPTION:" + esc(p.description)] : []),
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(foldLine)
      .join("\r\n") + "\r\n"
  );
}
const digest = async (s) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(s))),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
function identify(req, id) {
  const prior = cookie(req, guestCookie(id));
  if (typeof prior === "string" && /^[A-Za-z0-9_-]{30,128}$/.test(prior))
    return { key: prior, headers: {} };
  const key = randomId(32);
  return {
    key,
    headers: {
      "Set-Cookie":
        guestCookie(id) +
        "=" +
        key +
        "; Path=/api/polls/" +
        id +
        "; Max-Age=" +
        365 * oneDay +
        "; HttpOnly; SameSite=Lax" +
        (new URL(req.url).protocol === "https:" ? "; Secure" : ""),
    },
  };
}
function summary(p) {
  return {
    id: p.id,
    title: p.title,
    description: p.description,
    location: p.location,
    timezone: p.timezone,
    duration: p.duration,
    createdAt: p.created_at,
    status: p.status,
    finalSlotId: p.final_slot_id,
    responseCount: Number(p.response_count ?? 0),
    candidateRevision: Number(p.candidate_revision ?? 1),
  };
}
function options(p) {
  return JSON.parse(p.slots);
}
function ballotData(x) {
  return { id: x.id, name: x.name, choices: JSON.parse(x.choices) };
}
const body = async (req) => {
  const data = await readJSON(req);
  if (!data || Array.isArray(data) || typeof data !== "object")
    fail(400, "请输入有效内容");
  return data;
};

export async function polls(req, env, ctx) {
  const path = new URL(req.url).pathname;
  if (path !== "/api/polls" && !path.startsWith("/api/polls/")) return null;
  const db = env.DB,
    user = ctx.user,
    method = req.method,
    query = (sql, ...params) => db.prepare(sql).bind(...params);
  if (path === "/api/polls") {
    if (!user) fail(401, "请先登录");
    if (method === "GET") {
      const rows = allEntries(
        await query(
          `SELECT p.*,(SELECT count(*) FROM ballots b WHERE b.poll_id=p.id) AS response_count, (SELECT name FROM workspaces w WHERE w.id=p.workspace_id) AS workspace_name FROM polls p WHERE ${visibleEventList("p")} ORDER BY created_at DESC,id`,
          ...accessArgs(user),
        ).all(),
      );
      return json({
        polls: rows.map((p) => ({
          ...summary(p),
          ...replyMetadata(p),
          workspaceId: p.workspace_id,
          workspaceName: p.workspace_name,
        })),
      });
    }
    if (method !== "POST") fail(405, "不支持此操作");
    const a = await body(req);
    assertExpectedAccount(a,user);
    const id = randomId(16),
      title = field(a.title, { label: "活动名称", max: 120, required: true }),
      description = field(a.description, {
        label: "活动说明",
        max: 1000,
        multiline: true,
      }),
      location = field(a.location, { label: "地点", max: 180 });
    const zone = tz(a.timezone),
      duration = a.duration,
      wid = workspaceField(a.workspaceId);
    await assertDestination(db, wid, user);
    if (!Number.isInteger(duration) || duration < 5 || duration > 1440)
      fail(400, "活动时长应为 5 至 1440 分钟");
    if (!Array.isArray(a.slots) || a.slots.length < 2 || a.slots.length > 32)
      fail(400, "请添加 2 至 32 个候选时间");
    const times = a.slots.map(utc).sort();
    if (
      new Set(times).size !== times.length ||
      times.some((t) => Date.parse(t) <= Date.now())
    )
      fail(400, "请选择不重复的未来候选时段");
    const deadline = validateDeadline(a.replyDeadline, times);
    const slots = times.map((start) => ({ id: randomId(8), start })),
      created = now();
    const row = {
      id,
      owner_id: user.id,
      title,
      description,
      location,
      timezone: zone,
      duration,
      created_at: created,
      status: "open",
      final_slot_id: null,
      slots: slots,
      reply_deadline: deadline,
      replies_paused: 0,
      archived: 0,
      lifecycle_revision: 1,
    };
    const result = await query(
      `INSERT INTO polls(id,owner_id,title,description,location,timezone,duration,slots,created_at,workspace_id,reply_deadline) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM polls WHERE owner_id=?) < ? AND ${destinationPermission}`,
      id,
      user.id,
      title,
      description,
      location,
      zone,
      duration,
      JSON.stringify(slots),
      created,
      wid,
      deadline,
      user.id,
      POLL_LIMIT,
      ...destinationArgs(wid, user),
    ).run();
    if (!ch(result))
      fail(429, "活动数量已达上限（含归档），请删除不再需要的活动");
    return json(
      { poll: { ...summary(row), ...replyMetadata(row), ...voteSummary(row, slots, []), ...candidateView(row,true), slots } },
      201,
    );
  }
  const route =
    /^\/api\/polls\/([\w-]{16,64})(?:\/(ballot|people\/([\w-]{8,64})|finalize|reopen|workspace|calendar\.ics|response-transfer|response-claim))?$/.exec(
      path,
    );
  if (!route) missing();
  const [, id, action, pid] = route;
  if (action === "response-transfer" || action === "response-claim")
    return handleResponseTransfer(req, env, {kind:"poll", id, operation:action === "response-transfer" ? "issue" : "redeem"});
  const p = await query("SELECT * FROM polls WHERE id=?", id).first();
  if (!p) missing();
  const slots = options(p),
    access = await eventAccess(db, p, user),
    guard = eventPermission("polls");
  if (!action && method === "GET") {
    const visitor = identify(req, id),
      ek = await digest(id + ":" + visitor.key);
    // Read poll and ballots in one snapshot, including a concurrent deletion or declaration.
    const [pr, br] = await db.batch([
      query("SELECT * FROM polls WHERE id=?", id),
      query(
        activeBallotsReadSQL("polls"),
        id,
        ek,
        id,
      ),
    ]);
    const live = allEntries(pr)[0];
    if (!live) missing();
    const slots = options(live);
    const list = allEntries(br).map((r) => ({
        ...ballotData(r),
        required: !!r.required,
        mine: !!r.mine,
      })),
      mine = list.find((r) => r.mine);
    const liveAccess = await eventAccess(db, live, user);
    const blockedSlots =
      liveAccess.manage && live.status === "open"
        ? await blockedEventSlots(db, "polls", id)
        : [];
    return json(
      {
        poll: {
          ...summary(live),
          ...(liveAccess.manage ? replyMetadata(live) : publicLifecycle(live)),
          slots,
          responseCount: list.length,
          ...voteSummary(live, slots, list),
          ...candidateView(live, liveAccess.manage),
        },
        isOwner: liveAccess.manage,
        canMove: liveAccess.manage && live.owner_id === user?.id,
        workspace: liveAccess.workspace,
        ranking: rankSlots(slots, list),
        mine: mine
          ? { id: mine.id, name: mine.name, choices: activeVote(mine.choices, slots) }
          : null,
        ...(liveAccess.manage
          ? {
              blockedSlots,
              people: list.map(({ id, name, required }) => ({
                id,
                name,
                required,
              })),
            }
          : {}),
      },
      200,
      visitor.headers,
    );
  }
  if (!action && method === "DELETE") {
    assertManage(access, user);
    const r = await query(
      `DELETE FROM polls WHERE id=? AND ${guard}`,
      id,
      ...accessArgs(user),
    ).run();
    if (!ch(r)) missing();
    return json({ ok: true });
  }
  if (action === "workspace" && method === "PUT")
    return moveEvent(db, "polls", p, access, user, req);
  if (action === "ballot" && (method === "PUT" || method === "DELETE")) {
    requireReplies(p);
    const v = identify(req, id),
      ek = await digest(id + ":" + v.key);
    if (method === "DELETE") {
      const exists = await query(
        "SELECT id FROM ballots WHERE poll_id=? AND editor_key=?",
        id,
        ek,
      ).first();
      const requested = await readJSON(req, {allowEmpty:true});
      assertExpectedResponse(requested, exists);
      if (!exists) return json({ ok: true }, 200, v.headers);
      await rateLimit(
        env,
        [{ scope: "poll:edit", identity: [id, ek], window: 600, max: 30 }],
        "操作过于频繁，请稍后再试。",
      );
      const r = await query(
        `DELETE FROM ballots WHERE poll_id=? AND editor_key=? AND id=? AND EXISTS(SELECT 1 FROM polls WHERE id=? AND ${replyOpenSQL("polls")})`,
        id,
        ek,
        exists.id,
        id,
      ).run();
      if (!ch(r)) {
        const l = await query("SELECT * FROM polls WHERE id=?", id).first();
        if (!l) missing();
        requireReplies(l);
        assertExpectedResponse(requested, await query("SELECT id FROM ballots WHERE poll_id=? AND editor_key=?", id, ek).first());
      }
      return json({ ok: true }, 200, v.headers);
    }
    const a = await body(req);
    const prior = await query(
      "SELECT id FROM ballots WHERE poll_id=? AND editor_key=?",
      id,
      ek,
    ).first();
    assertExpectedResponse(a, prior);
    assertCandidateRevision(a,p);
    const name = field(a.name, { label: "称呼", max: 60, required: true }),
      choices = parseActiveChoices(a.choices, slots, p, a.candidateRevision),
      candidateRevision = Number(p.candidate_revision ?? 1),
      futureIds=JSON.stringify(Object.keys(choices));
    if (prior) {
      await rateLimit(
        env,
        [{ scope: "poll:edit", identity: [id, ek], window: 600, max: 30 }],
        "操作过于频繁，请稍后再试。",
      );
      // Do not turn a concurrently deleted vote into a new vote on the editing path.
      const r = await query(
        `UPDATE ballots SET name=?,choices=json_patch(choices,?) WHERE poll_id=? AND editor_key=? AND id=? AND EXISTS(SELECT 1 FROM polls WHERE id=? AND candidate_revision=? AND ${futureVoteSQL("polls")} AND ${replyOpenSQL("polls")})`,
        name,
        JSON.stringify(choices),
        id,
        ek,
        prior.id,
        id,
        candidateRevision,
        futureIds,
      ).run();
      if (!ch(r)) {
        const live = await query("SELECT * FROM polls WHERE id=?", id).first();
        if (!live) missing();
        assertExpectedResponse(a, await query("SELECT id FROM ballots WHERE poll_id=? AND editor_key=?", id, ek).first());
        if(Number(live.candidate_revision??1)!==candidateRevision)candidateConflict();
        await assertFutureVote(db,"polls",id,futureIds);
        requireReplies(live);
        fail(409, "这份回复已被移除，请重新打开邀约后提交。");
      }
      return json({ ok: true }, 200, v.headers);
    }
    const network = clientNetwork(req, env);
    await rateLimit(
      env,
      [
        {
          scope: "poll:new:network",
          identity: network,
          window: 3600,
          max: 240,
        },
        {
          scope: "poll:new:event-network",
          identity: [id, network],
          window: 3600,
          max: 60,
        },
      ],
      "这个网络提交的新回复较多，请稍后再试。",
    );
    const r = await query(
      `INSERT INTO ballots(id,poll_id,editor_key,name,choices)
       SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM polls WHERE id=? AND candidate_revision=? AND ${futureVoteSQL("polls")} AND ${replyOpenSQL("polls")})
       AND (EXISTS(SELECT 1 FROM ballots WHERE poll_id=? AND editor_key=?) OR (SELECT count(*) FROM ballots WHERE poll_id=?)<?)
       ON CONFLICT(poll_id,editor_key) DO NOTHING`,
      randomId(16),
      id,
      ek,
      name,
      JSON.stringify(choices),
      id,
      candidateRevision,
      futureIds,
      id,
      ek,
      id,
      CAPACITY,
    ).run();
    if (!ch(r)) {
      const l = await query("SELECT * FROM polls WHERE id=?", id).first();
      if (!l) missing();
      assertExpectedResponse(a, await query("SELECT id FROM ballots WHERE poll_id=? AND editor_key=?", id, ek).first());
      if(Number(l.candidate_revision??1)!==candidateRevision)candidateConflict();
      await assertFutureVote(db,"polls",id,futureIds);
      requireReplies(l);
      fail(409, "此活动的参与人数已满");
    }
    return json({ ok: true }, 200, v.headers);
  }
  if (pid && method === "DELETE") {
    assertManage(access, user);
    requireOpen(p);
    const r = await query(
      `DELETE FROM ballots WHERE poll_id=? AND id=? AND EXISTS(SELECT 1 FROM polls WHERE id=? AND ${guard} AND status='open')`,
      id,
      pid,
      id,
      ...accessArgs(user),
    ).run();
    if (!ch(r)) {
      const live = await query("SELECT * FROM polls WHERE id=?", id).first();
      if (!live) missing();
      assertManage(await eventAccess(db, live, user), user);
      requireOpen(live);
    }
    return json({ ok: true });
  }
  if (pid && method === "PUT") {
    assertManage(access, user);
    requireOpen(p);
    const data = await body(req);
    if (typeof data.required !== "boolean") fail(400, "请选择是否为必要参与者");
    const r = await query(
      `UPDATE ballots SET required=? WHERE poll_id=? AND id=? AND EXISTS(SELECT 1 FROM polls WHERE id=? AND ${guard} AND status='open')`,
      data.required ? 1 : 0,
      id,
      pid,
      id,
      ...accessArgs(user),
    ).run();
    if (!ch(r)) {
      const live = await query("SELECT * FROM polls WHERE id=?", id).first();
      if (!live) missing();
      assertManage(await eventAccess(db, live, user), user);
      requireOpen(live);
      fail(404, "找不到这份回复");
    }
    return json({ ok: true });
  }
  if (action === "finalize" && method === "POST") {
    assertManage(access, user);
    const data = await body(req);
    assertCandidateRevision(data,p,true);
    const {slotId}=data, candidateRevision=Number(p.candidate_revision??1);
    const chosen = slots.find((s) => s.id === slotId);
    if(!chosen&&JSON.parse(p.withdrawn_slots??"[]").some(s=>s.id===slotId))candidateConflict();
    if (!chosen) fail(400, "请选择本活动的候选时间");
    if (p.status === "open" && Date.parse(chosen.start) <= Date.now())
      fail(
        400,
        "不能确定已经开始的时段，请复制活动重新选择时间。",
        "past_time",
      );
    const res = await query(
      `UPDATE polls SET status='final',final_slot_id=?,sequence=sequence+1,finalized_at=? WHERE id=? AND ${guard}
       AND status='open' AND candidate_revision=?
       AND EXISTS(SELECT 1 FROM json_each(polls.slots) c WHERE json_extract(c.value,'$.id')=? AND julianday(json_extract(c.value,'$.start'))>julianday('now'))
       AND ${pollConflictFree()}`,
      slotId,
      now(),
      id,
      ...accessArgs(user),
      candidateRevision,
      slotId,
      slotId,
    ).run();
    if (!ch(res)) {
      const live = await query("SELECT * FROM polls WHERE id=?", id).first();
      if (!live) missing();
      assertManage(await eventAccess(db, live, user), user);
      if(Number(live.candidate_revision??1)!==candidateRevision)candidateConflict();
      if (live.status === "open" && Date.parse(chosen.start) <= Date.now())
        fail(
          400,
          "不能确定已经开始的时段，请复制活动重新选择时间。",
          "past_time",
        );
      if (live.status === "open")
        fail(
          409,
          "此时段与创建者的其他已定活动、预约或忙时冲突，请选择另一个时间。",
          "schedule_conflict",
        );
      if (live.final_slot_id !== slotId)
        fail(409, "时间已经确定；如要更改，请先重新开放");
    }
    return json({ ok: true });
  }
  if (action === "reopen" && method === "POST") {
    assertManage(access, user);
    if (
      p.status === "final" &&
      !slots.some((s) => Date.parse(s.start) > Date.now())
    )
      fail(409, "原候选时间已经过去，请复制活动选择新日期。", "past_time");
    const r = await query(
      `UPDATE polls SET status='open',final_slot_id=NULL,finalized_at=NULL,reply_deadline=NULL,replies_paused=0,lifecycle_revision=lifecycle_revision+1 WHERE id=? AND status='final' AND EXISTS(SELECT 1 FROM json_each(polls.slots) c WHERE julianday(json_extract(c.value,'$.start'))>julianday('now')) AND ${guard}`,
      id,
      ...accessArgs(user),
    ).run();
    if (!ch(r)) {
      const live = await query("SELECT * FROM polls WHERE id=?", id).first();
      if (!live) missing();
      assertManage(await eventAccess(db, live, user), user);
      if (live.status !== "open") fail(409, "活动或权限已经改变。");
    }
    return json({ ok: true });
  }
  if (action === "calendar.ics" && method === "GET") {
    if (p.status !== "final") fail(409, "时间确定后即可添加到日历");
    const slot = slots.find((s) => s.id === p.final_slot_id);
    return new Response(await calendarDocument(p, slot), {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'attachment; filename="rendeloom.ics"',
      },
    });
  }
  fail(405, "不支持此操作");
}

import { canonicalZone } from "../public/iana-clock.js";
import { json, fail, readJSON, randomId, cookie } from "./http.mjs";
import { clientNetwork, rateLimit } from "./rate-limit.mjs";
import { field, assertExpectedResponse } from "./polls.mjs";
import { handleResponseTransfer } from "./response-transfer.mjs";
import { candidateConflict, candidateView, voteSummary, activeVote, assertCandidateRevision, parseActiveChoices, slotTotals, futureVoteSQL, assertFutureVote, activeBallotsReadSQL } from "./candidates.mjs";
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
import { chooseSeries, seriesStats } from "./series-engine.mjs";
import { seriesConflictFree, blockedEventSlots } from "./event-occupancy.mjs";
import {
  replyMetadata,
  publicLifecycle,
  requireReplies,
  replyOpenSQL,
  validateDeadline,
  futureScheduleSQL,
  enoughFutureSlots,
} from "./lifecycle.mjs";
const textEncoder = new TextEncoder(),
  current = () => new Date().toISOString();
const list = (r) => r.results ?? [],
  changed = (r) => Number(r.meta?.changes ?? 0);
const missing = () => fail(404, "找不到这个系列计划。");
const requireOpen = (s) => {
  if (s.status !== "open") fail(409, "系列日期已经确定，请联系组织者。");
};
const zoneOf = (v) => {
  try {
    if (typeof v !== "string" || v.length > 80 || /^[+-]/.test(v)) throw 0;
    return canonicalZone(v);
  } catch {
    fail(400, "请选择有效时区。");
  }
};
const utc = (v) => {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(
      v,
    ) ||
    !Number.isFinite(Date.parse(v))
  )
    fail(400, "请选择有效候选日期。");
  const [y, m, d] = v.slice(0, 10).split("-").map(Number);
  if (
    y < 1000 ||
    y > 9998 ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > new Date(Date.UTC(y, m, 0)).getUTCDate() ||
    +v.slice(11, 13) > 23 ||
    +v.slice(14, 16) > 59
  )
    fail(400, "请选择有效候选日期。");
  return new Date(v).toISOString();
};
const getSummary = (p) => ({
  id: p.id,
  title: p.title,
  description: p.description,
  location: p.location,
  timezone: p.timezone,
  duration: p.duration,
  sessionCount: p.session_count,
  status: p.status,
  createdAt: p.created_at,
  responseCount: Number(p.response_count ?? 0),
  revision: p.revision,
  finalSlots: p.final_slots ? JSON.parse(p.final_slots) : [],
  workspaceId: p.workspace_id ?? null,
});
const dig = async (v) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", textEncoder.encode(v)),
    ),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
function visitor(req, id) {
  const label = "rl_s_" + id,
    old = cookie(req, label);
  if (/^[a-f0-9]{64}$/.test(old)) return { token: old, headers: {} };
  const token = randomId(32);
  return {
    token,
    headers: {
      "Set-Cookie":
        label +
        "=" +
        token +
        "; Path=/api/series/" +
        id +
        "; Max-Age=31536000; HttpOnly; SameSite=Lax" +
        (new URL(req.url).protocol === "https:" ? "; Secure" : ""),
    },
  };
}
function publicStats(result, manage, mine) {
  if (!result) return null;
  const { coverage, ...rest } = result;
  return {
    ...rest,
    ...(manage
      ? { coverage }
      : mine
        ? { mine: coverage.find((b) => b.id === mine.id) }
        : {}),
  };
}
const esc = (v) =>
  String(v)
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
const stamp = (v) =>
  new Date(v)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
function fold(s) {
  let r = "",
    b = 0;
  for (const c of s) {
    const n = textEncoder.encode(c).length;
    if (b + n > 75) {
      r += "\r\n ";
      b = 1;
    }
    r += c;
    b += n;
  }
  return r;
}
async function seriesICS(s, slots) {
  const ids = JSON.parse(s.final_slots),
    selected = ids
      .map((id) => slots.find((x) => x.id === id))
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const rows = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//RendeLoom//Series//ZH-CN",
    "CALSCALE:GREGORIAN",
  ];
  // Ordinal identifiers persist even if the same series is reopened and retimed.
  for (let i = 0; i < selected.length; i++) {
    const slot = selected[i];
    rows.push(
      "BEGIN:VEVENT",
      "UID:" + (await dig("series:" + s.id + ":" + i)) + "@rendeloom",
      "DTSTAMP:" + stamp(s.finalized_at),
      "SEQUENCE:" + s.generation,
      "DTSTART:" + stamp(slot.start),
      "DTEND:" + stamp(Date.parse(slot.start) + s.duration * 60000),
      "SUMMARY:" + esc(s.title + " · " + (i + 1) + "/" + selected.length),
      ...(s.location ? ["LOCATION:" + esc(s.location)] : []),
      ...(s.description ? ["DESCRIPTION:" + esc(s.description)] : []),
      "STATUS:CONFIRMED",
      "END:VEVENT",
    );
  }
  rows.push("END:VCALENDAR");
  return rows.map(fold).join("\r\n") + "\r\n";
}
export async function series(req, env, ctx) {
  const path = new URL(req.url).pathname,
    method = req.method,
    db = env.DB,
    u = ctx.user,
    q = (sql, ...a) => db.prepare(sql).bind(...a);
  if (path !== "/api/series" && !path.startsWith("/api/series/")) return null;
  if (path === "/api/series") {
    if (!u) fail(401, "请先登录");
    if (method === "GET")
      return json({
        series: list(
          await q(
            `SELECT s.*,(SELECT count(*) FROM series_ballots b WHERE b.series_id=s.id) AS response_count, (SELECT name FROM workspaces w WHERE w.id=s.workspace_id) AS workspace_name FROM series s WHERE ${visibleEventList("s")} ORDER BY created_at DESC,id`,
            ...accessArgs(u),
          ).all(),
        ).map((s) => ({
          ...getSummary(s),
          ...replyMetadata(s),
          workspaceName: s.workspace_name,
        })),
      });
    if (method !== "POST") fail(405, "不支持此操作。");
    const a = await readJSON(req);
    assertExpectedAccount(a,u);
    const id = randomId(16),
      title = field(a.title, { label: "系列名称", max: 120, required: true }),
      location = field(a.location, { label: "地点", max: 180 }),
      description = field(a.description, {
        label: "说明",
        max: 1000,
        multiline: true,
      });
    const timezone = zoneOf(a.timezone),
      count = a.sessionCount,
      duration = a.duration,
      wid = workspaceField(a.workspaceId);
    if (!Number.isInteger(count) || count < 2 || count > 5)
      fail(400, "请选择 2 至 5 场活动。");
    if (!Number.isInteger(duration) || duration < 5 || duration > 1440)
      fail(400, "每场活动时长应为 5 至 1440 分钟。");
    if (
      !Array.isArray(a.slots) ||
      a.slots.length < Math.max(count, 3) ||
      a.slots.length > 18
    )
      fail(400, "请填写 3 至 18 个候选时间，不少于计划场次。");
    const dates = a.slots.map(utc).sort();
    if (
      new Set(dates).size !== dates.length ||
      dates.some((d) => Date.parse(d) <= Date.now())
    )
      fail(400, "候选时段应为不重复的未来时间。");
    const deadline = validateDeadline(a.replyDeadline, dates);
    const slots = dates.map((start) => ({ id: randomId(8), start }));
    if (!chooseSeries(slots, [], count, duration))
      fail(400, "可选时段相互重叠，无法排成所选场次。");
    await assertDestination(db, wid, u);
    const r = await q(
      `INSERT INTO series(id,owner_id,workspace_id,title,description,location,timezone,duration,session_count,slots,created_at,reply_deadline)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM series WHERE owner_id=?)<150 AND ${destinationPermission}`,
      id,
      u.id,
      wid,
      title,
      description,
      location,
      timezone,
      duration,
      count,
      JSON.stringify(slots),
      current(),
      deadline,
      u.id,
      ...destinationArgs(wid, u),
    ).run();
    if (!changed(r))
      fail(409, "计划数量已达上限（含归档），或工作区权限已改变。");
    return json({ id }, 201);
  }
  const m =
    /^\/api\/series\/([\w-]{16,64})(?:\/(ballot|people\/([\w-]{16,64})|finalize|reopen|workspace|details|calendar\.ics|response-transfer|response-claim))?$/.exec(
      path,
    );
  if (!m) missing();
  const [, id, action, pid] = m;
  if (action === "response-transfer" || action === "response-claim")
    return handleResponseTransfer(req, env, {kind:"series", id, operation:action === "response-transfer" ? "issue" : "redeem"});
  const s = await q("SELECT * FROM series WHERE id=?", id).first();
  if (!s) missing();
  const slots = JSON.parse(s.slots),
    access = await eventAccess(db, s, u);
  const guard = eventPermission("series");
  if (!action && method === "GET") {
    const v = visitor(req, id),
      key = await dig(id + ":" + v.token);
    const [a, b] = await db.batch([
      q("SELECT * FROM series WHERE id=?", id),
      q(
        activeBallotsReadSQL("series"),
        id,
        key,
        id,
      ),
    ]);
    const p = list(a)[0];
    if (!p) missing();
    const slots = JSON.parse(p.slots);
    const people = list(b).map((x) => ({
        ...x,
        choices: JSON.parse(x.choices),
        required: !!x.required,
      })),
      mine = people.find((x) => x.mine);
    const liveAccess = await eventAccess(db, p, u);
    const blockedSlots =
      liveAccess.manage && p.status === "open"
        ? await blockedEventSlots(db, "series", id)
        : [];
    const viable = slots.filter(
      (s) =>
        Date.parse(s.start) > Date.now() &&
        (!liveAccess.manage || !blockedSlots.includes(s.id)),
    );
    const result =
      p.status === "final"
        ? seriesStats(slots, people, JSON.parse(p.final_slots), p.duration)
        : people.length
          ? chooseSeries(viable, people, p.session_count, p.duration)
          : null;
    return json(
      {
        series: {
          ...getSummary(p),
          ...(liveAccess.manage ? replyMetadata(p) : publicLifecycle(p)),
          workspaceId: liveAccess.view ? p.workspace_id : null,
          responseCount: people.length,
          ...candidateView(p, liveAccess.manage),
          ...voteSummary(p, slots, people),
          slots,
        },
        isOwner: liveAccess.manage,
        canMove: liveAccess.manage && p.owner_id === u?.id,
        workspace: liveAccess.workspace,
        mine: mine
          ? { id: mine.id, name: mine.name, choices: activeVote(mine.choices, slots) }
          : null,
        ...(liveAccess.manage ? { blockedSlots } : {}),
        people: liveAccess.manage
          ? people.map((x) => ({
              id: x.id,
              name: x.name,
              required: x.required,
            }))
          : undefined,
        ranking: slotTotals(slots, people),
        result: publicStats(result, liveAccess.manage, mine),
      },
      200,
      v.headers,
    );
  }
  if (!action && method === "DELETE") {
    assertManage(access, u);
    const r = await q(
      `DELETE FROM series WHERE id=? AND ${guard}`,
      id,
      ...accessArgs(u),
    ).run();
    if (!changed(r)) fail(409, "活动或权限已经改变。");
    return json({ ok: true });
  }
  if (action === "workspace" && method === "PUT")
    return moveEvent(db, "series", s, access, u, req);
  if (action === "details" && method === "PUT") {
    assertManage(access, u);
    const a = await readJSON(req),
      title = field(a.title, { label: "系列名称", max: 120, required: true }),
      location = field(a.location, { label: "地点", max: 180 }),
      description = field(a.description, {
        label: "说明",
        max: 1000,
        multiline: true,
      });
    if (!Number.isInteger(a.revision)) fail(400, "缺少计划的修订版本。");
    if (s.revision !== a.revision)
      fail(409, "计划刚刚更新，请刷新后再编辑。", "update_conflict");
    if (
      s.title === title &&
      s.location === location &&
      s.description === description
    )
      return json({ ok: true, changed: false });
    const r = await q(
      `UPDATE series SET title=?,location=?,description=?,revision=revision+1,generation=generation+CASE WHEN status='final' THEN 1 ELSE 0 END,finalized_at=CASE WHEN status='final' THEN ? ELSE finalized_at END WHERE id=? AND revision=? AND ${guard}`,
      title,
      location,
      description,
      current(),
      id,
      a.revision,
      ...accessArgs(u),
    ).run();
    if (!changed(r))
      fail(409, "计划或权限已更新，请刷新后再编辑。", "update_conflict");
    return json({ ok: true, changed: true });
  }

  if (action === "ballot" && (method === "PUT" || method === "DELETE")) {
    requireReplies(s);
    const v = visitor(req, id),
      key = await dig(id + ":" + v.token);
    const old = await q(
      "SELECT id FROM series_ballots WHERE series_id=? AND editor_key=?",
      id,
      key,
    ).first();
    const a = await readJSON(req, {allowEmpty:method === "DELETE"});
    assertExpectedResponse(a, old);
    if (old)
      await rateLimit(env, [
        { scope: "series:edit", identity: [id, key], window: 600, max: 30 },
      ]);
    if (method === "DELETE") {
      if (old) {
        const r = await q(
          `DELETE FROM series_ballots WHERE series_id=? AND editor_key=? AND id=? AND EXISTS(SELECT 1 FROM series WHERE id=? AND ${replyOpenSQL("series")})`,
          id,
          key,
          old.id,
          id,
        ).run();
        // A successful commit stays successful even when a later operation closes replies.
        if (changed(r)) return json({ ok: true }, 200, v.headers);
      }
      const live = await q("SELECT * FROM series WHERE id=?", id).first();
      if (!live) missing();
      requireReplies(live);
      assertExpectedResponse(a, await q("SELECT id FROM series_ballots WHERE series_id=? AND editor_key=?", id, key).first());
      return json({ ok: true }, 200, v.headers);
    }
    assertCandidateRevision(a, s);
    const name = field(a.name, { label: "称呼", max: 60, required: true }),
      newChoices = parseActiveChoices(a.choices, slots, s, a.candidateRevision),
      choices = JSON.stringify(newChoices),
      futureIds = JSON.stringify(Object.keys(newChoices));
    if (!old)
      await rateLimit(env, [
        {
          scope: "series:new:net",
          identity: clientNetwork(req, env),
          window: 3600,
          max: 120,
        },
        {
          scope: "series:new:per",
          identity: [id, clientNetwork(req, env)],
          window: 3600,
          max: 60,
        },
      ]);
    const r = old
      ? await q(
          `UPDATE series_ballots SET name=?,choices=json_patch(choices,?) WHERE series_id=? AND editor_key=? AND id=? AND EXISTS(SELECT 1 FROM series WHERE id=? AND candidate_revision=? AND ${futureVoteSQL("series")} AND ${replyOpenSQL("series")})`,
          name,
          choices,
          id,
          key,
          old.id,
          id,
          s.candidate_revision,
          futureIds,
        ).run()
      : await q(
          `INSERT INTO series_ballots(id,series_id,editor_key,name,choices)
     SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM series WHERE id=? AND candidate_revision=? AND ${futureVoteSQL("series")} AND ${replyOpenSQL("series")}) AND ((SELECT COUNT(*) FROM series_ballots WHERE series_id=?)<80 OR EXISTS(SELECT 1 FROM series_ballots WHERE series_id=? AND editor_key=?))
     ON CONFLICT(series_id,editor_key) DO NOTHING`,
          randomId(16),
          id,
          key,
          name,
          choices,
          id,
          s.candidate_revision,
          futureIds,
          id,
          id,
          key,
        ).run();
    if (!changed(r)) {
      const live = await q("SELECT * FROM series WHERE id=?", id).first();
      if (!live) missing();
      assertExpectedResponse(a, await q("SELECT id FROM series_ballots WHERE series_id=? AND editor_key=?", id, key).first());
      if (live.candidate_revision !== s.candidate_revision) candidateConflict();
      await assertFutureVote(db,"series",id,futureIds);
      requireReplies(live);
      fail(409, "回复已改变或达到参与人数上限。");
    }
    return json({ ok: true }, 200, v.headers);
  }
  if (action === "calendar.ics" && method === "GET") {
    if (s.status !== "final") fail(409, "日期确定后即可添加日历。");
    return new Response(await seriesICS(s, slots), {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'attachment; filename="rendeloom-series.ics"',
        "Cache-Control": "private, no-store",
      },
    });
  }
  assertManage(access, u);
  if (pid && ["PUT", "DELETE"].includes(method)) {
    requireOpen(s);
    let r;
    if (method === "PUT") {
      const { required } = await readJSON(req);
      if (typeof required !== "boolean") fail(400, "请选择是否必到。");
      r = await q(
        `UPDATE series_ballots SET required=? WHERE series_id=? AND id=? AND EXISTS(SELECT 1 FROM series WHERE id=? AND status='open' AND ${guard})`,
        Number(required),
        id,
        pid,
        id,
        ...accessArgs(u),
      ).run();
    } else
      r = await q(
        `DELETE FROM series_ballots WHERE series_id=? AND id=? AND EXISTS(SELECT 1 FROM series WHERE id=? AND status='open' AND ${guard})`,
        id,
        pid,
        id,
        ...accessArgs(u),
      ).run();
    if (!changed(r)) fail(409, "回复已改变或管理权限已经变化。");
    return json({ ok: true });
  }
  if (action === "reopen" && method === "POST") {
    if (s.status === "final" && !enoughFutureSlots(s))
      fail(409, "剩余候选时间不足，请复制系列选择新日期。", "past_time");
    const r = await q(
      `UPDATE series SET status='open',final_slots=NULL,finalized_at=NULL,revision=revision+1,reply_deadline=NULL,replies_paused=0,lifecycle_revision=lifecycle_revision+1 WHERE id=? AND status='final' AND ${futureScheduleSQL("series")} AND ${guard}`,
      id,
      ...accessArgs(u),
    ).run();
    if (!changed(r)) {
      const latest = await q("SELECT * FROM series WHERE id=?", id).first();
      if (!latest) missing();
      assertManage(await eventAccess(db, latest, u), u);
      if (latest.status !== "open")
        fail(409, "剩余候选时间不足或权限已改变，请刷新后操作。");
    }
    return json({ ok: true });
  }
  if (action === "finalize" && method === "POST") {
    const decision = await readJSON(req);
    assertCandidateRevision(decision, s, true);
    const { slotIds, revision } = decision;
    if (
      !Number.isInteger(revision) ||
      !Array.isArray(slotIds) ||
      slotIds.length !== s.session_count ||
      new Set(slotIds).size !== slotIds.length ||
      slotIds.some((id) => !slots.some((x) => x.id === id))
    )
      fail(400, "请选择正确场次数量的候选时间。");
    const sameDecision = (row) =>
      row.status === "final" &&
      JSON.stringify([...JSON.parse(row.final_slots)].sort()) ===
        JSON.stringify([...slotIds].sort());
    if (sameDecision(s)) return json({ ok: true });
    requireOpen(s);
    const stat = seriesStats(slots, [], slotIds, s.duration);
    if (
      !stat.nonOverlapping ||
      slotIds.some(
        (i) => Date.parse(slots.find((x) => x.id === i).start) <= Date.now(),
      )
    )
      fail(400, "选中的日期不能相互重叠，也不能早于现在。");
    const r = await q(
      `UPDATE series SET status='final',final_slots=?,finalized_at=?,generation=generation+1,revision=revision+1 WHERE id=? AND status='open' AND revision=? AND candidate_revision=? AND ${guard} AND NOT EXISTS(SELECT 1 FROM json_each(series.slots) c JOIN json_each(?) chosen ON chosen.value=json_extract(c.value,'$.id') WHERE julianday(json_extract(c.value,'$.start'))<=julianday('now')) AND ${seriesConflictFree()}`,
      JSON.stringify(stat.slotIds),
      current(),
      id,
      revision,
      s.candidate_revision,
      ...accessArgs(u),
      JSON.stringify(stat.slotIds),
      JSON.stringify(stat.slotIds),
    ).run();
    if (!changed(r)) {
      const latest = await q("SELECT * FROM series WHERE id=?", id).first();
      if (!latest) missing();
      assertManage(await eventAccess(db, latest, u), u);
      if (sameDecision(latest)) return json({ ok: true });
      if (latest.candidate_revision !== s.candidate_revision) candidateConflict();
      if (latest.status === "open" && latest.revision === revision)
        fail(
          409,
          "选中的日期与创建者其他已定活动、预约或忙时冲突，请选择其他时段。",
          "schedule_conflict",
        );
      fail(409, "参与者回应或管理权限已经改变，请刷新后定案。");
    }
    return json({ ok: true });
  }
  fail(405, "不支持此操作。");
}

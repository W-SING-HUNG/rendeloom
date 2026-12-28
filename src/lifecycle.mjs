import { json, fail, readJSON, randomId } from "./http.mjs";
import {
  eventPermission,
  eventAccess,
  accessArgs,
  assertManage,
  workspaceField,
  destinationPermission,
  destinationArgs,
  assertDestination,
} from "./event-access.mjs";
import { chooseSeries } from "./series-engine.mjs";
const now = () => new Date().toISOString(),
  count = (r) => Number(r?.meta?.changes ?? 0);
// Equal-duration sessions can be packed optimally by choosing the earliest
// available start, then the earliest start at or after that session's end.
export function futureScheduleSQL(table) {
  if (table === "polls")
    return "EXISTS(SELECT 1 FROM json_each(polls.slots) c WHERE julianday(json_extract(c.value,'$.start'))>julianday('now'))";
  if (table !== "series") throw Error("Unsupported lifecycle table");
  return `(WITH RECURSIVE future(start_ms) AS (
    SELECT CAST(ROUND((julianday(json_extract(c.value,'$.start'))-2440587.5)*86400000) AS INTEGER)
    FROM json_each(series.slots) c WHERE julianday(json_extract(c.value,'$.start'))>julianday('now')
   ), greedy(start_ms,n) AS (
    SELECT min(start_ms),1 FROM future
    UNION ALL SELECT (SELECT min(start_ms) FROM future WHERE start_ms>=g.start_ms+series.duration*60000),g.n+1
    FROM greedy g WHERE g.start_ms IS NOT NULL AND g.n<series.session_count
   ) SELECT count(*) FROM greedy WHERE start_ms IS NOT NULL)>=series.session_count`;
}
export const replyOpenSQL = (table) =>
  "status='open' AND replies_paused=0 AND (reply_deadline IS NULL OR julianday(reply_deadline)>julianday('now')) AND " +
  futureScheduleSQL(table);
export function enoughFutureSlots(row, time = Date.now()) {
  const slots =
    typeof row.slots === "string" ? JSON.parse(row.slots) : row.slots;
  if (!slots) return true;
  const times = slots
    .map((s) => Date.parse(s.start))
    .filter((v) => v > time)
    .sort((a, b) => a - b);
  if (!row.session_count) return times.length > 0;
  const duration = row.duration * 60000;
  let end = -Infinity,
    count = 0;
  for (const t of times)
    if (t >= end) {
      count++;
      end = t + duration;
      if (count >= row.session_count) return true;
    }
  return false;
}
export function instant(v) {
  if (
    typeof v !== "string" ||
    v.length > 40 ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(
      v,
    ) ||
    !Number.isFinite(Date.parse(v))
  )
    fail(400, "请选择有效日期和时间。");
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
    fail(400, "请选择有效日期和时间。");
  return new Date(v).toISOString();
}
function replyReason(row) {
  if (row.status !== "open") return "final";
  if (row.replies_paused) return "paused";
  if (row.reply_deadline && Date.parse(row.reply_deadline) <= Date.now())
    return "deadline";
  if (!enoughFutureSlots(row)) return "expired";
  return null;
}
export function replyMetadata(row) {
  const reason = replyReason(row);
  return {
    replyDeadline: row.reply_deadline || null,
    repliesPaused: !!row.replies_paused,
    repliesOpen: !reason,
    replyClosedReason: reason,
    archived: !!row.archived,
    lifecycleRevision: Number(row.lifecycle_revision ?? 1),
  };
}
export function publicLifecycle(row) {
  const { archived, lifecycleRevision, ...m } = replyMetadata(row);
  return m;
}
export function requireReplies(row) {
  const reason = replyReason(row);
  const text = {
    final: "时间已确定，请组织者重新开放后再修改。",
    paused: "组织者已暂停收集回应。",
    deadline: "回应截止时间已过。",
    expired: "剩余候选时间不足，请组织者创建新的安排。",
  };
  if (reason) fail(409, text[reason], "replies_closed");
}
export function validateDeadline(input, slots, existing = null) {
  if (input == null || input === "") return null;
  const v = instant(input);
  if (v === existing) return v;
  const time = Date.parse(v),
    future = slots
      .map((s) => Date.parse(typeof s === "string" ? s : s.start))
      .filter((t) => t > Date.now());
  if (time <= Date.now() || !future.length || time > Math.min(...future))
    fail(
      400,
      "回应截止必须在当前时间之后、最早一个未来候选开始前。",
      "invalid_deadline",
    );
  return v;
}
export async function lifecycle(req, env, ctx) {
  const path = new URL(req.url).pathname,
    m = /^\/api\/(polls|series)\/([\w-]{16,64})\/(lifecycle|duplicate)$/.exec(
      path,
    );
  if (!m) return null;
  const [, table, id, op] = m,
    u = ctx.user,
    db = env.DB,
    q = (sql, ...a) => db.prepare(sql).bind(...a);
  if (!u) fail(401, "请先登录。");
  const row = await q("SELECT * FROM " + table + " WHERE id=?", id).first();
  if (!row) fail(404, "找不到这个活动。");
  assertManage(await eventAccess(db, row, u), u);
  const rule = eventPermission(table);
  if (op === "lifecycle" && req.method === "PUT") {
    const a = await readJSON(req);
    if (
      typeof a.paused !== "boolean" ||
      typeof a.archived !== "boolean" ||
      !Number.isInteger(a.revision) ||
      !Object.hasOwn(a, "replyDeadline")
    )
      fail(400, "请填写完整的管理设置。");
    const deadline = validateDeadline(
      a.replyDeadline,
      JSON.parse(row.slots),
      row.reply_deadline,
    );
    if (
      row.status === "final" &&
      (deadline !== row.reply_deadline ||
        Number(a.paused) !== row.replies_paused)
    )
      fail(409, "已定档活动仅可整理归档；如需重新征集，请先开放。");
    if (row.lifecycle_revision !== a.revision)
      fail(409, "管理设置已在另一页面更新，请刷新后操作。", "update_conflict");
    if (
      deadline === row.reply_deadline &&
      Number(a.paused) === row.replies_paused &&
      Number(a.archived) === row.archived
    )
      return json({ ok: true, lifecycle: replyMetadata(row) });
    const r = await q(
      `UPDATE ${table} SET reply_deadline=?,replies_paused=?,archived=?,lifecycle_revision=lifecycle_revision+1
   WHERE id=? AND lifecycle_revision=? AND status=? AND ${rule} RETURNING *`,
      deadline,
      Number(a.paused),
      Number(a.archived),
      id,
      a.revision,
      row.status,
      ...accessArgs(u),
    ).first();
    if (!r)
      fail(
        409,
        "管理设置、活动状态或权限已更新，请刷新后再操作。",
        "update_conflict",
      );
    return json({ ok: true, lifecycle: replyMetadata(r) });
  }
  if (op === "duplicate" && req.method === "POST") {
    const a = await readJSON(req),
      oldSlots = JSON.parse(row.slots);
    const workspace = Object.hasOwn(a, "workspaceId")
      ? workspaceField(a.workspaceId)
      : row.workspace_id;
    await assertDestination(db, workspace, u);
    if (!Array.isArray(a.slots) || a.slots.length !== oldSlots.length)
      fail(400, "新计划需要与原计划同样数量的候选时段。");
    const times = a.slots.map(instant).sort();
    if (
      new Set(times).size !== times.length ||
      times.some((t) => Date.parse(t) <= Date.now())
    )
      fail(400, "请为新活动选择不重复的未来时间。");
    const nextSlots = times.map((start) => ({ id: randomId(8), start }));
    if (
      table === "series" &&
      !chooseSeries(nextSlots, [], row.session_count, row.duration)
    )
      fail(400, "新时间相互重叠，无法安排全部场次。");
    const newId = randomId(16),
      limit = table === "polls" ? 250 : 150;
    // Only copy plan metadata and newly submitted times. Never copy ballots, IDs,
    // archive/deadline, private editor keys, date decisions or calendar sequences.
    const hasSessions = table === "series";
    const r = await q(
      `INSERT INTO ${table}(id,owner_id,workspace_id,title,description,location,timezone,duration,${hasSessions ? "session_count," : ""}slots,created_at)
    SELECT ?,?,?,title,description,location,timezone,duration,${hasSessions ? "session_count," : ""}?,? FROM ${table}
    WHERE id=? AND ${rule} AND (SELECT count(*) FROM ${table} e WHERE e.owner_id=?)<? AND ${destinationPermission}`,
      newId,
      u.id,
      workspace,
      JSON.stringify(nextSlots),
      now(),
      id,
      ...accessArgs(u),
      u.id,
      limit,
      ...destinationArgs(workspace, u),
    ).run();
    if (!count(r)) fail(409, "计划数量或权限已经改变，无法复制。");
    return json({ id: newId }, 201);
  }
  fail(405, "不支持此操作。");
}

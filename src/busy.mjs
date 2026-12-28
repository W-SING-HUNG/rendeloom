import { json, fail, readJSON, randomId } from "./http.mjs";
import { field } from "./polls.mjs";
import {
  dateAt,
  plusDate,
  readSlotStart,
  zoneName,
  localWall,
  wallInstants,
} from "./availability-engine.mjs";
import { ownerConflictFree } from "./event-occupancy.mjs";
const DAY = 86400000,
  MIN = 60000,
  iso = (ms) => new Date(ms).toISOString();
const invalid = (msg) => fail(400, msg, "validation");
const missing = () => fail(404, "找不到这段忙时段。", "not_found");
const conflict = () =>
  fail(
    409,
    "忙时段与已有预约或安排重叠，请先调整相关安排。",
    "schedule_conflict",
  );
const stale = () =>
  fail(409, "忙时段已经被更新，请刷新后再编辑。", "update_conflict");
const ints = (n, a, b, label) => {
  if (!Number.isSafeInteger(n) || n < a || n > b)
    invalid(label + "需为 " + a + " 至 " + b + " 的整数。");
  return n;
};
const claim = (x) => ({
  id: x.id,
  title: x.title,
  timezone: x.timezone,
  start: iso(x.start_ms),
  end: iso(x.end_ms),
  repeatWeeks: x.repeat_weeks,
  repeatCount: x.repeat_count,
  version: x.version,
  createdAt: x.created_at,
  updatedAt: x.updated_at,
  lastEnd: iso(x.last_end ?? x.end_ms),
});
export function busyInput(input, now = Date.now()) {
  const title = field(input.title, {
      label: "忙时段名称",
      max: 120,
      required: true,
    }),
    timezone = zoneName(input.timezone);
  const start = readSlotStart(input.start),
    end = readSlotStart(input.end);
  if (start % MIN || end % MIN || end <= start || end - start > 31 * DAY)
    invalid("时段需精确到分钟，结束时间晚于开始且最多 31 天。");
  const repeatWeeks = ints(input.repeatWeeks ?? 1, 1, 12, "重复间隔周数"),
    repeatCount = ints(input.repeatCount ?? 1, 1, 53, "总次数");
  const s = localWall(start, timezone),
    e = localWall(end, timezone),
    intervals = [];
  if (
    repeatCount > 1 &&
    (wallInstants(s, timezone).length !== 1 ||
      wallInstants(e, timezone).length !== 1)
  )
    invalid("重复时段的首次起止时间遇到时区歧义，请重新选择。");
  for (let n = 0; n < repeatCount; n++) {
    if (!n) {
      intervals.push({ start, end });
      continue;
    }
    const shift = n * repeatWeeks * 7,
      a = plusDate(s.slice(0, 10), shift) + s.slice(10),
      b = plusDate(e.slice(0, 10), shift) + e.slice(10);
    const as = wallInstants(a, timezone),
      bs = wallInstants(b, timezone);
    if (as.length !== 1 || bs.length !== 1)
      invalid(
        "重复时段 " +
          a.slice(0, 10) +
          " 遇到时区切换中的重复或不存在时间，请调整时段。",
      );
    if (bs[0] <= as[0]) invalid("重复时段结束时间不正确。");
    intervals.push({ start: as[0], end: bs[0] });
  }
  if (
    intervals.at(-1).end <= now ||
    start < now - 366 * DAY ||
    intervals.at(-1).end > now + 366 * DAY
  )
    invalid("请选择包含未来时间、且全部在前后 366 天内的忙时段。");
  if (intervals.some((v, i) => i && v.start < intervals[i - 1].end))
    invalid("重复时段彼此重叠，请增加重复间隔或缩短时长。");
  return { title, timezone, start, end, repeatWeeks, repeatCount, intervals };
}
const plannedStart = "CAST(json_extract(proposed.value,'$.start') AS INTEGER)",
  plannedEnd = "CAST(json_extract(proposed.value,'$.end') AS INTEGER)";
const noCollision = (owner, ignore = null) =>
  `NOT EXISTS(SELECT 1 FROM json_each(?) proposed WHERE NOT(${ownerConflictFree(owner, plannedStart, plannedEnd, ignore)}))`;
export async function busy(req, env, ctx) {
  const path = new URL(req.url).pathname,
    method = req.method;
  if (path !== "/api/busy-blocks" && !path.startsWith("/api/busy-blocks/"))
    return null;
  if (!ctx.user) fail(401, "请先登录。");
  const owner = ctx.user.id,
    db = env.DB,
    q = (s, ...v) => db.prepare(s).bind(...v);
  const get = (id) =>
    q(
      "SELECT b.*,(SELECT MAX(end_ms) FROM busy_intervals WHERE block_id=b.id) AS last_end FROM busy_blocks b WHERE b.id=? AND b.owner_id=?",
      id,
      owner,
    ).first();
  const insertIntervals = (id, token, serialized) =>
    q(
      `INSERT INTO busy_intervals(block_id,owner_id,ordinal,start_ms,end_ms)
   SELECT b.id,b.owner_id,CAST(x.key AS INTEGER),CAST(json_extract(x.value,'$.start') AS INTEGER),CAST(json_extract(x.value,'$.end') AS INTEGER)
   FROM busy_blocks b JOIN json_each(?) x WHERE b.id=? AND b.owner_id=? AND b.write_token=?`,
      serialized,
      id,
      owner,
      token,
    );
  if (path === "/api/busy-blocks") {
    if (method === "GET") {
      const all = await q(
        "SELECT b.*,(SELECT MAX(end_ms) FROM busy_intervals WHERE block_id=b.id) AS last_end FROM busy_blocks b WHERE owner_id=? ORDER BY start_ms DESC,id",
        owner,
      ).all();
      return json({ blocks: (all.results || []).map(claim) });
    }
    if (method !== "POST") fail(405, "不支持此操作。");
    const value = busyInput(await readJSON(req)),
      id = randomId(),
      token = randomId(),
      at = new Date().toISOString(),
      serialized = JSON.stringify(value.intervals);
    const result = await db.batch([
      q(
        `INSERT INTO busy_blocks(id,owner_id,title,timezone,start_ms,end_ms,repeat_weeks,repeat_count,write_token,created_at,updated_at)
       SELECT ?,u.id,?,?,?,?,?,?,?,?,? FROM users u WHERE u.id=? AND
       (SELECT count(*) FROM busy_blocks WHERE owner_id=u.id)<300 AND ${noCollision("u.id")}`,
        id,
        value.title,
        value.timezone,
        value.start,
        value.end,
        value.repeatWeeks,
        value.repeatCount,
        token,
        at,
        at,
        owner,
        serialized,
      ),
      insertIntervals(id, token, serialized),
    ]);
    if (!result[0].meta.changes) {
      const count = await q(
        "SELECT count(*) AS n FROM busy_blocks WHERE owner_id=?",
        owner,
      ).first();
      if (count?.n >= 300)
        fail(409, "忙时段数量已达上限，请整理已有记录。", "capacity");
      conflict();
    }
    return json({ block: claim(await get(id)) }, 201);
  }
  const m = /^\/api\/busy-blocks\/([a-f0-9]{32})$/.exec(path);
  if (!m) missing();
  const id = m[1],
    old = await get(id);
  if (!old) missing();
  if (method === "GET") {
    const r = await q(
      "SELECT start_ms,end_ms FROM busy_intervals WHERE block_id=? AND owner_id=? ORDER BY ordinal",
      id,
      owner,
    ).all();
    return json({
      block: {
        ...claim(old),
        occurrences: (r.results || []).map((x) => ({
          start: iso(x.start_ms),
          end: iso(x.end_ms),
        })),
      },
    });
  }
  if (method === "DELETE") {
    const { version } = await readJSON(req),
      v = ints(version, 1, Number.MAX_SAFE_INTEGER - 1, "规则版本");
    const r = await q(
      "DELETE FROM busy_blocks WHERE id=? AND owner_id=? AND version=?",
      id,
      owner,
      v,
    ).run();
    if (!r.meta.changes) {
      if (!(await get(id))) missing();
      stale();
    }
    return json({ ok: true });
  }
  if (method !== "PUT") fail(405, "不支持此操作。");
  const input = await readJSON(req),
    version = ints(input.version, 1, Number.MAX_SAFE_INTEGER - 1, "规则版本"),
    value = busyInput(input),
    token = randomId(),
    serialized = JSON.stringify(value.intervals),
    at = new Date().toISOString();
  const result = await db.batch([
    q(
      `UPDATE busy_blocks SET title=?,timezone=?,start_ms=?,end_ms=?,repeat_weeks=?,repeat_count=?,version=version+1,write_token=?,updated_at=?
      WHERE id=? AND owner_id=? AND version=? AND ${noCollision("busy_blocks.owner_id", "busy_blocks.id")}`,
      value.title,
      value.timezone,
      value.start,
      value.end,
      value.repeatWeeks,
      value.repeatCount,
      token,
      at,
      id,
      owner,
      version,
      serialized,
    ),
    q(
      "DELETE FROM busy_intervals WHERE block_id=? AND owner_id=? AND EXISTS(SELECT 1 FROM busy_blocks b WHERE b.id=? AND b.owner_id=? AND b.write_token=?)",
      id,
      owner,
      id,
      owner,
      token,
    ),
    insertIntervals(id, token, serialized),
  ]);
  if (!result[0].meta.changes) {
    const latest = await get(id);
    if (!latest) missing();
    if (latest.version !== version) stale();
    conflict();
  }
  return json({ block: claim(await get(id)) });
}

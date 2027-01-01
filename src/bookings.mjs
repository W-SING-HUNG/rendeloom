import { appointmentCreationId,appointmentCreationValues,matchesAppointmentCreationKey } from "../public/appointment-creation-key.js";
import { accountContextRequired } from "./account-context.mjs";
import { readJSON, json, fail, randomId } from "./http.mjs";
import { field } from "./polls.mjs";
import { createCivilCalendar, mapWall, mergeIntervals } from "./civil-time.mjs";
import { clientNetwork, rateLimit } from "./rate-limit.mjs";
import {
  defaultSchedule,
  validateSchedule,
  dateEpoch,
  dateAt,
  plusDate,
  readSlotStart,
  bookingBounds,
  createAvailability,
  availableSlots,
  zoneName,
} from "./availability-engine.mjs";

const MIN = 60000,
  DAY = 86400000,
  enc = new TextEncoder();
const iso = (ms) => new Date(ms).toISOString(),
  stamp = (s) =>
    iso(Date.parse(s))
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
const created = () => new Date().toISOString(),
  rows = (x) => x?.results ?? [];
const hash = async (value) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
const invalid = (msg) => fail(400, msg, "validation");
const missing = () => fail(404, "找不到此预约链接。", "not_found");
const conflict = () =>
  fail(409, "设置已由另一页面更新，请刷新后再保存。", "update_conflict");
const creationConflict = () =>
  fail(409,"这次创建对应的链接已更改或归档，请核对预约链接。","appointment_creation_conflict");
const creationMismatch = () =>
  fail(409,"创建请求与原设置不一致，请核对后再新建。","appointment_creation_mismatch");
const unavailable = () =>
  fail(409, "这个时间已不可约，请重新选择。", "slot_unavailable");
const removed = () =>
  fail(410, "这份预约的来宾资料及私人访问凭据已清除。", "receipt_removed");
const notMovable = () =>
  fail(409, "只有尚未开始的已确认预约可以改期。", "booking_not_movable");
const keyInput = (value) => {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
    invalid("预约凭据格式不正确。");
  return value;
};
const bookingKey = (key) => hash("rendeloom:booking-key:v1:" + key);
const assertUser = (u) => {
  if (!u) fail(401, "请先登录。", "authentication_required");
  return u;
};
const integer = (x, min, max, label) => {
  if (!Number.isSafeInteger(x) || x < min || x > max)
    invalid(label + "应为 " + min + " 至 " + max + " 的整数。");
  return x;
};
const queryInteger = (params, key, defaultValue, min, max) => {
  if (!params.has(key)) return defaultValue;
  const raw = params.get(key);
  if (!/^\d{1,5}$/.test(raw)) invalid("分页或查询范围不正确。");
  return integer(+raw, min, max, "查询范围");
};
// The selected dates describe local start dates, inclusive at both ends.
export function bookingDateRanges(from, to, zone) {
  const low=dateEpoch(from), last=dateEpoch(to), high=last+DAY;
  if (last<low) invalid("日期范围不正确。");
  const calendar=createCivilCalendar(zone);
  const first=calendar(from).segments, end=from===to?first:calendar(to).segments;
  // The two civil-day envelopes span 36h on either side of their local day.
  // Between non-overlapping envelopes, all IANA offsets are safely inside
  // the requested date interval. Only the boundaries need transition mapping.
  const spans=mapWall(first,low,high);
  if(end!==first){
    spans.push(...mapWall(end,low,high));
    const left=first.at(-1).b, right=end[0].a;
    if(left<right)spans.push([left,right]);
  }
  return mergeIntervals(spans);
}
const typeView = (t) => ({
  id: t.id,
  title: t.title,
  description: t.description,
  location: t.location,
  duration: t.duration,
  step: t.step,
  bufferBefore: t.buffer_before,
  bufferAfter: t.buffer_after,
  minNotice: t.min_notice,
  horizonDays: t.horizon_days,
  dailyLimit: t.daily_limit,
  active: !!t.active,
  version: t.version,
  createdAt: t.created_at,
});
const publicType = (t) => {
  const { active, version, createdAt, ...rest } = typeView(t);
  return rest;
};
const scheduleView = (s) =>
  s
    ? {
        timezone: s.timezone,
        weekly: JSON.parse(s.weekly),
        exceptions: JSON.parse(s.exceptions),
        version: s.version,
      }
    : defaultSchedule();
const bookingView = (b) => ({
  id: b.id,
  typeId: b.type_id,
  title: b.title,
  description: b.description,
  location: b.location,
  timezone: b.timezone,
  start: iso(b.start_ms),
  end: iso(b.end_ms),
  name: b.anonymized_at ? "" : b.guest_name,
  contact: b.anonymized_at ? "" : b.guest_contact,
  note: b.anonymized_at ? "" : b.guest_note,
  status: b.status,
  createdAt: b.created_at,
  cancelledAt: b.cancelled_at,
  sequence: b.sequence,
  updatedAt: b.updated_at || b.cancelled_at || b.created_at,
  anonymizedAt: b.anonymized_at ?? null,
});
function typeInput(x) {
  if (typeof x.active !== "boolean") invalid("请选择预约链接是否开放。");
  return {
    title: field(x.title, { label: "预约名称", max: 120, required: true }),
    description: field(x.description, {
      label: "预约说明",
      max: 1000,
      multiline: true,
    }),
    location: field(x.location, { label: "地点", max: 180 }),
    duration: integer(x.duration, 5, 480, "预约时长"),
    step: integer(x.step, 5, 120, "预约间隔"),
    bufferBefore: integer(x.bufferBefore, 0, 180, "开始前缓冲"),
    bufferAfter: integer(x.bufferAfter, 0, 180, "结束后缓冲"),
    minNotice: integer(x.minNotice, 0, 10080, "最短预约提前时间"),
    horizonDays: integer(x.horizonDays, 1, 180, "开放日期范围"),
    dailyLimit: integer(x.dailyLimit, 0, 100, "每日预约上限"),
    active: x.active ? 1 : 0,
  };
}
const typeArgs = (a) => [
  a.title,
  a.description,
  a.location,
  a.duration,
  a.step,
  a.bufferBefore,
  a.bufferAfter,
  a.minNotice,
  a.horizonDays,
  a.dailyLimit,
  a.active,
];
const utcSQL = (value) =>
  "CAST(ROUND((julianday(" + value + ")-2440587.5)*86400000) AS INTEGER)";
const startSQL = utcSQL("json_extract(candidate.value,'$.start')");
const nowSQL = utcSQL("'now'");
// Distinct team membership is not attendance. The creator's already finalized individual
// and workspace invitations are known commitments; unknown invitees aren't silently counted.
const groupBusy = `
 SELECT ${startSQL} AS start_ms, (${startSQL}+p.duration*60000) AS end_ms
 FROM polls p JOIN json_each(p.slots) candidate
 WHERE p.owner_id=? AND p.status='final' AND json_extract(candidate.value,'$.id')=p.final_slot_id
 UNION ALL
 SELECT ${startSQL} AS start_ms, (${startSQL}+s.duration*60000) AS end_ms
 FROM series s JOIN json_each(s.slots) candidate
 WHERE s.owner_id=? AND s.status='final'
 AND EXISTS(SELECT 1 FROM json_each(s.final_slots) chosen WHERE chosen.value=json_extract(candidate.value,'$.id'))
`;
const occupancy = (db, owner, lo, hi, exclude = null) =>
  db
    .prepare(
      `
 SELECT busy_start AS start_ms,busy_end AS end_ms FROM bookings
 WHERE owner_id=? AND status='confirmed' AND busy_start<? AND busy_end>? AND (? IS NULL OR id<>?)
 UNION ALL SELECT start_ms,end_ms FROM (${groupBusy}) WHERE start_ms<? AND end_ms>?
 UNION ALL SELECT start_ms,end_ms FROM busy_intervals WHERE owner_id=? AND start_ms<? AND end_ms>?
`,
    )
    .bind(owner, hi, lo, exclude, exclude, owner, owner, hi, lo, owner, hi, lo);
const bookingSame = (row, start, name, contact, note) =>
  (row.initial_start_ms ?? row.start_ms) === start &&
  row.guest_name === name &&
  row.guest_contact === contact &&
  row.guest_note === note;
const moveType = (t, b) => ({
  ...typeView(t),
  title: b.title,
  description: b.description,
  location: b.location,
  duration: (b.end_ms - b.start_ms) / MIN,
  bufferBefore: (b.start_ms - b.busy_start) / MIN,
  bufferAfter: (b.busy_end - b.end_ms) / MIN,
});
const publicModel = (type) => {
  const { active, version, createdAt, ...rest } = type;
  return rest;
};
const sameKey = () => fail(409, "这份预约凭据已用于另一份申请。", "key_reused");
const bookingResponse = (b, key, status = 200) =>
  json(
    {
      ok: true,
      booking: bookingView(b),
      managePath: "/booking/" + b.id + "#key=" + key,
    },
    status,
  );
const esc = (s) =>
  String(s)
    .replace(/\\/g, "\\\\")
    .replace(/\r\n?|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
function lineFold(s) {
  let result = "",
    bytes = 0;
  for (const c of s) {
    const n = enc.encode(c).length;
    if (bytes + n > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += c;
    bytes += n;
  }
  return result;
}
export async function bookingCalendar(b) {
  const uid = await hash("rendeloom:booking-calendar:v1:" + b.id);
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "PRODID:-//RendeLoom//Appointment//ZH-CN",
      "BEGIN:VEVENT",
      "UID:" + uid + "@rendeloom",
      "SEQUENCE:" + b.sequence,
      "DTSTAMP:" + stamp(b.updated_at || b.cancelled_at || b.created_at),
      "DTSTART:" + stamp(iso(b.start_ms)),
      "DTEND:" + stamp(iso(b.end_ms)),
      "SUMMARY:" + esc(b.title),
      ...(b.location ? ["LOCATION:" + esc(b.location)] : []),
      ...(b.description ? ["DESCRIPTION:" + esc(b.description)] : []),
      "STATUS:" + (b.status === "cancelled" ? "CANCELLED" : "CONFIRMED"),
      "TRANSP:" + (b.status === "cancelled" ? "TRANSPARENT" : "OPAQUE"),
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(lineFold)
      .join("\r\n") + "\r\n"
  );
}
const calendarResponse = async (b) =>
  new Response(await bookingCalendar(b), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="rendeloom-appointment.ics"',
      "Cache-Control": "private, no-store",
    },
  });

export async function bookings(req, env, ctx) {
  const u = new URL(req.url),
    path = u.pathname,
    method = req.method,
    db = env.DB,
    user = ctx.user,
    q = (s, ...v) => db.prepare(s).bind(...v);
  const schedule = async (owner) =>
    scheduleView(
      await q(
        "SELECT * FROM availability_profiles WHERE owner_id=?",
        owner,
      ).first(),
    );
  const loadType = async (id, owner) =>
    owner === undefined
      ? q("SELECT * FROM appointment_types WHERE id=?", id).first()
      : q(
          "SELECT * FROM appointment_types WHERE id=? AND owner_id=? AND archived=0",
          id,
          owner,
        ).first();
  const loadBooking = (id) =>
    q("SELECT * FROM bookings WHERE id=?", id).first();
  const ensureSchedule = async (owner, initialZone = "UTC") => {
    const s = defaultSchedule();
    await q(
      "INSERT INTO availability_profiles(owner_id,timezone,weekly,exceptions) VALUES (?,?,?,?) ON CONFLICT(owner_id) DO NOTHING",
      owner,
      initialZone,
      JSON.stringify(s.weekly),
      JSON.stringify(s.exceptions),
    ).run();
  };
  const page = async (t, sc, type, from, days, exclude = null) => {
    const time = Date.now(),
      bounds = bookingBounds(sc, type, time);
    from = from ?? bounds.firstDate;
    dateEpoch(from);
    if (from < bounds.firstDate) from = bounds.firstDate;
    if (from > bounds.lastDate)
      return {
        type: publicModel(type),
        timezone: sc.timezone,
        from,
        days,
        firstDate: bounds.firstDate,
        lastDate: bounds.lastDate,
        slots: [],
      };
    const lo = dateEpoch(from) - 2 * DAY,
      hi = dateEpoch(plusDate(from, days)) + 2 * DAY;
    const occupied = occupancy(db, t.owner_id, lo, hi, exclude);
    // A daily cap needs the booking starts from the same snapshot as occupancy.
    // Without a cap, occupancy alone determines which slots are available.
    const [busyResult, countResult] = type.dailyLimit
      ? await db.batch([
          occupied,
          q(
            "SELECT start_ms FROM bookings WHERE type_id=? AND status='confirmed' AND start_ms>=? AND start_ms<? AND (? IS NULL OR id<>?)",
            t.id, lo, hi, exclude, exclude,
          ),
        ])
      : [await occupied.all()];
    const result = availableSlots({
      schedule: sc,
      type,
      now: time,
      from,
      days,
      busy: rows(busyResult).map((b) => ({ start: b.start_ms, end: b.end_ms })),
      priorStarts: rows(countResult).map((b) => b.start_ms),
    });
    return {
      type: publicModel(type),
      timezone: sc.timezone,
      from: result.from,
      days,
      firstDate: result.firstDate,
      lastDate: result.lastDate,
      slots: result.slots.map((s) => ({
        start: iso(s.start),
        end: iso(s.end),
        date: s.date,
      })),
    };
  };
  const selected = (sc, type, start) => {
    const now = Date.now(),
      bounds = bookingBounds(sc, type, now),
      date = dateAt(start, sc.timezone);
    if (
      date < bounds.firstDate ||
      date > bounds.lastDate ||
      start < bounds.earliest ||
      start <= now
    )
      unavailable();
    const engine = createAvailability(sc),
      slot = engine.getCandidates(date, type).find((s) => s.start === start);
    if (!slot) unavailable();
    const ranges = engine.dateRanges(date);
    if (!ranges.length) unavailable();
    return {
      slot,
      daySQL: ranges.map(() => "(start_ms>=? AND start_ms<?)").join(" OR "),
      dayArgs: ranges.flat(),
    };
  };

  if (path === "/api/availability") {
    const { id } = assertUser(user);
    if (method === "GET") return json({ schedule: await schedule(id) });
    if (method !== "PUT") fail(405, "不支持此操作。");
    const a = await readJSON(req,{maxBytes:128*1024}),
      next = validateSchedule(a),
      version = integer(a.version, 0, Number.MAX_SAFE_INTEGER - 1, "规则版本");
    const changed = await q(
      `INSERT INTO availability_profiles(owner_id,timezone,weekly,exceptions,version)
      SELECT ?,?,?,?,1 WHERE ?=0 OR EXISTS(SELECT 1 FROM availability_profiles WHERE owner_id=? AND version=?)
      ON CONFLICT(owner_id) DO UPDATE SET timezone=excluded.timezone,weekly=excluded.weekly,exceptions=excluded.exceptions,version=availability_profiles.version+1
      WHERE availability_profiles.version=? RETURNING *`,
      id,
      next.timezone,
      JSON.stringify(next.weekly),
      JSON.stringify(next.exceptions),
      version,
      id,
      version,
      version,
    ).first();
    if (!changed) conflict();
    return json({ schedule: scheduleView(changed) });
  }
  if (path === "/api/appointment-types") {
    const { id } = assertUser(user);
    if (method === "GET")
      return json({
        types: rows(
          await q(
            "SELECT * FROM appointment_types WHERE owner_id=? AND archived=0 ORDER BY created_at DESC,id",
            id,
          ).all(),
        ).map(typeView),
      });
    if (method !== "POST") fail(405, "不支持此操作。");
    const data = await readJSON(req),
      a = typeInput(data),
      initialZone =
        data.timezone === undefined ? "UTC" : zoneName(data.timezone),
      keyed=data.creationKey!==undefined;
    let typeId;
    if(keyed){
      if(typeof data.creationKey!=="string"||!/^[0-9a-f]{128}$/.test(data.creationKey))invalid("创建请求凭据格式不正确。");
      // Bind the operation key to the actual validated, normalized business
      // fields (including the explicitly supplied initial-zone string).
      // No raw key, payload fingerprint, or extra customer data is stored.
      const creation={...a,...(data.timezone===undefined?{}:{timezone:data.timezone})};
      if(!await matchesAppointmentCreationKey(data.creationKey,creation))creationMismatch();
      typeId=await appointmentCreationId(id,data.creationKey);
    }else typeId=randomId();
    const previous=()=>q("SELECT * FROM appointment_types WHERE id=? AND owner_id=?",typeId,id).first();
    const replay=row=>{
      if(row.archived||row.version!==1||
        JSON.stringify(appointmentCreationValues(typeView(row)))!==JSON.stringify(appointmentCreationValues(a)))creationConflict();
      return json({type:typeView(row),replayed:true});
    };
    // Replays do not initialize or modify the owner's availability, even if
    // a booking link has already been edited, archived, or the limit reached.
    if(keyed){const existing=await previous();if(existing)return replay(existing);}
    await ensureSchedule(id, initialZone);
    const r = await q(
      `INSERT INTO appointment_types(id,owner_id,title,description,location,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,active,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM appointment_types WHERE owner_id=? AND archived=0)<100
      ON CONFLICT(id) DO NOTHING RETURNING *`,
      typeId,
      id,
      ...typeArgs(a),
      created(),
      id,
    ).first();
    if (!r){
      if(keyed){const existing=await previous();if(existing)return replay(existing);}
      const count=await q("SELECT count(*) AS n FROM appointment_types WHERE owner_id=? AND archived=0",id).first("n");
      if(count>=100||!keyed)fail(409,"预约类型数量已达上限，请先整理旧链接。","capacity");
      // A collision can never read or return a link owned by another account.
      fail(409,"无法确认原创建结果，请核对预约链接。","appointment_creation_conflict");
    }
    return json({ type: typeView(r) }, 201);
  }
  let m = /^\/api\/appointment-types\/([a-f0-9]{32})$/.exec(path);
  if (m) {
    const { id } = assertUser(user),
      t = await loadType(m[1], id);
    if (!t) missing();
    if (method === "DELETE") {
      await q(
        "UPDATE appointment_types SET active=0,archived=1,version=version+1 WHERE id=? AND owner_id=? AND archived=0",
        t.id,
        id,
      ).run();
      return json({ ok: true });
    }
    if (method === "GET") return json({ type: typeView(t) });
    if (method !== "PUT") fail(405, "不支持此操作。");
    const raw = await readJSON(req),
      v = integer(raw.version, 1, Number.MAX_SAFE_INTEGER - 1, "规则版本"),
      a = typeInput(raw);
    const changed = await q(
      `UPDATE appointment_types SET title=?,description=?,location=?,duration=?,step=?,buffer_before=?,buffer_after=?,min_notice=?,horizon_days=?,daily_limit=?,active=?,version=version+1
        WHERE id=? AND owner_id=? AND version=? AND archived=0 RETURNING *`,
      ...typeArgs(a),
      t.id,
      id,
      v,
    ).first();
    if (!changed) conflict();
    return json({ type: typeView(changed) });
  }
  m = /^\/api\/book\/([a-f0-9]{32})\/receipt$/.exec(path);
  if (m) {
    if (method !== "POST") fail(405, "不支持此操作。");
    const id = m[1],
      { key: submitted } = await readJSON(req),
      key = keyInput(submitted),
      digest = await bookingKey(key);
    await rateLimit(
      env,
      [
        {
          scope: "booking:receipt:network",
          identity: clientNetwork(req, env),
          window: 60,
          max: 240,
        },
      ],
      "查询过于频繁，请稍后再试。",
    );
    const prior = await q(
      "SELECT * FROM bookings WHERE type_id=? AND key_hash=?",
      id,
      digest,
    ).first();
    if (!prior)
      fail(
        404,
        "暂未查询到这次预约，请保留原请求凭据后再核对。",
        "receipt_not_found",
      );
    if (prior.anonymized_at) removed();
    return bookingResponse(prior, key);
  }
  m = /^\/api\/book\/([a-f0-9]{32})$/.exec(path);
  if (m) {
    const id = m[1],
      network = clientNetwork(req, env);
    if (method === "GET") {
      const t = await loadType(id);
      if (!t || !t.active || t.archived) missing();
      const days = queryInteger(u.searchParams, "days", 7, 1, 14),
        sc = await schedule(t.owner_id);
      await rateLimit(
        env,
        [
          {
            scope: "booking:slots:network",
            identity: network,
            window: 60,
            max: 300,
          },
          {
            scope: "booking:slots:page",
            identity: [network, id],
            window: 60,
            max: 120,
          },
        ],
        "查询过于频繁，请稍后再试。",
      );
      return json(
        await page(
          t,
          sc,
          typeView(t),
          u.searchParams.has("from") ? u.searchParams.get("from") : undefined,
          days,
        ),
      );
    }
    if (method !== "POST") fail(405, "不支持此操作。");
    const a = await readJSON(req),
      key = keyInput(a.key),
      digest = await bookingKey(key),
      start = readSlotStart(a.start),
      name = field(a.name, { label: "你的称呼", max: 60, required: true }),
      contact = field(a.contact, {
        label: "联系方式",
        max: 128,
        required: true,
      }),
      note = field(a.note, { label: "预约备注", max: 500, multiline: true });
    const findReplay = () =>
      q(
        "SELECT * FROM bookings WHERE type_id=? AND key_hash=?",
        id,
        digest,
      ).first();
    const replay = await findReplay();
    if (replay) {
      if (replay.anonymized_at) removed();
      if (!bookingSame(replay, start, name, contact, note)) sameKey();
      return bookingResponse(replay, key);
    }
    const t = await loadType(id);
    if (!t || !t.active || t.archived) missing();
    await rateLimit(
      env,
      [
        {
          scope: "booking:new:network",
          identity: network,
          window: 3600,
          max: 80,
        },
        {
          scope: "booking:new:page",
          identity: [network, id],
          window: 3600,
          max: 24,
        },
      ],
      "此网络的预约较多，请稍后再试。",
    );
    const sc = await schedule(t.owner_id),
      type = typeView(t),
      { slot, daySQL, dayArgs } = selected(sc, type, start),
      at = created();
    // SQLite/D1 serializes writes; this statement validates the current rule versions,
    // every known occupied interval and the daily cap atomically with insertion.
    const booked = await q(
      `INSERT INTO bookings(id,type_id,owner_id,key_hash,title,description,location,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,guest_note,created_at,updated_at,initial_start_ms)
       SELECT ?,t.id,t.owner_id,?,t.title,t.description,t.location,a.timezone,?,?,?,?,?,?,?,?,?,?
       FROM appointment_types t JOIN availability_profiles a ON a.owner_id=t.owner_id
       WHERE t.id=? AND t.active=1 AND t.archived=0 AND t.version=? AND a.version=?
       AND ?>${nowSQL} AND ?>=${nowSQL}+t.min_notice*60000
       AND NOT EXISTS(SELECT 1 FROM bookings WHERE owner_id=t.owner_id AND status='confirmed' AND busy_start<? AND busy_end>?)
       AND NOT EXISTS(SELECT 1 FROM (${groupBusy}) WHERE start_ms<? AND end_ms>?)
       AND NOT EXISTS(SELECT 1 FROM busy_intervals WHERE owner_id=t.owner_id AND start_ms<? AND end_ms>?)
       AND (t.daily_limit=0 OR (SELECT count(*) FROM bookings WHERE type_id=t.id AND status='confirmed' AND (${daySQL}))<t.daily_limit)
       ON CONFLICT(type_id,key_hash) DO NOTHING RETURNING *`,
      randomId(),
      digest,
      slot.start,
      slot.end,
      slot.busyStart,
      slot.busyEnd,
      name,
      contact,
      note,
      at,
      at,
      slot.start,
      id,
      t.version,
      sc.version,
      slot.start,
      slot.start,
      slot.busyEnd,
      slot.busyStart,
      t.owner_id,
      t.owner_id,
      slot.busyEnd,
      slot.busyStart,
      slot.busyEnd,
      slot.busyStart,
      ...dayArgs,
    ).first();
    if (booked) return bookingResponse(booked, key, 201);
    const concurrent = await findReplay();
    if (concurrent) {
      if (concurrent.anonymized_at) removed();
      if (!bookingSame(concurrent, start, name, contact, note)) sameKey();
      return bookingResponse(concurrent, key);
    }
    const current = await loadType(id);
    if (!current || !current.active || current.archived) missing();
    unavailable();
  }
  if (path === "/api/bookings" || path === "/api/bookings/report") {
    const { id } = assertUser(user), report=path.endsWith("/report");
    const params=u.searchParams, view=params.get("view");
    if (method !== "GET" && !(method === "POST" && view!==null)) fail(405, "不支持此操作。");
    const limit=report?0:queryInteger(params, "limit", 100, 1, 200);
    if(view===null&&!report){
      // Keep the existing status/offset contract for earlier clients.
      const status=params.get("status")||"all";
      if(!["all","confirmed","cancelled"].includes(status))invalid("预约状态不正确。");
      const offset=queryInteger(params,"offset",0,0,99999);
      const r=await q(
        `SELECT * FROM bookings WHERE owner_id=? AND (?='all' OR status=?) ORDER BY start_ms DESC,id LIMIT ? OFFSET ?`,
        id,status,status,limit,offset,
      ).all();
      return json({bookings:rows(r).map(bookingView)});
    }
    const allowed=new Set(["view","asOf","typeId","from","to","timezone",...report?[]:["limit","cursor"]]);
    if(!["upcoming","past","cancelled","all"].includes(view)||
      [...params.keys()].some(key=>!allowed.has(key)||params.getAll(key).length!==1))
      invalid("预约筛选格式不正确。");
    const typeId=params.get("typeId"), from=params.get("from"),to=params.get("to"),
      zone=params.get("timezone"), at=params.get("asOf"), cursor=params.get("cursor");
    const asOf=at===null?Date.now():Number(at);
    if(at!==null&&(!/^\d{1,15}$/.test(at)||!Number.isSafeInteger(asOf)||asOf>253402300799999))
      invalid("预约筛选格式不正确。");
    if(typeId!==null&&!/^[a-f0-9]{32}$/.test(typeId))invalid("预约筛选格式不正确。");
    if((from!==null||to!==null||zone!==null)&&(!from||!to||!zone))
      invalid("请填写完整的预约日期范围。");
    const rules=["owner_id=?"], args=[id], ascending=view==="upcoming";
    if(method==="POST"){
      // Guest details belong in the request body, not in URLs or access logs.
      const body=await readJSON(req,{maxBytes:1024});
      if(Object.keys(body).length!==1||typeof body.guestSearch!=="string"||body.guestSearch.length>128)
        invalid("预约筛选格式不正确。");
      // Guest fields are stored in NFC. Validate the original query length
      // before normalizing so the input boundary and literal matching remain.
      const terms=[...new Set(body.guestSearch.normalize("NFC").trim().split(/\s+/u).filter(Boolean))];
      if(!terms.length)invalid("预约筛选格式不正确。");
      rules.push("anonymized_at IS NULL");
      // Match literal substrings, including %, _ and apostrophes. Every term
      // must occur in one of the two guest fields already visible to this owner.
      // Bind a single array for long queries to stay below D1 parameter limits.
      if(terms.length===1){
        rules.push("(instr(lower(guest_name),lower(?))>0 OR instr(lower(guest_contact),lower(?))>0)");
        args.push(terms[0],terms[0]);
      }else{
        rules.push("NOT EXISTS(SELECT 1 FROM json_each(?) AS term WHERE instr(lower(guest_name),lower(term.value))=0 AND instr(lower(guest_contact),lower(term.value))=0)");
        args.push(JSON.stringify(terms));
      }
    }
    if(view==="upcoming"||view==="past"){
      rules.push("status='confirmed'",ascending?"end_ms>?":"end_ms<=?");args.push(asOf);
    }else if(view==="cancelled")rules.push("status='cancelled'");
    if(typeId){rules.push("type_id=?");args.push(typeId);}
    if(from){
      const ranges=bookingDateRanges(from,to,zoneName(zone));
      rules.push(ranges.length?"("+ranges.map(()=>"(start_ms>=? AND start_ms<?)").join(" OR ")+")":"0");
      args.push(...ranges.flat());
    }
    if(report){
      // Both the whole-selection totals and the bounded type breakdown read
      // one committed snapshot. Neither selects the guest's private fields.
      const groupedLimit=1000;
      const aggregate=`count(*) AS total,
        COALESCE(sum(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) AS cancelled,
        COALESCE(sum(CASE WHEN status='confirmed' AND end_ms<=? THEN 1 ELSE 0 END),0) AS completed,
        COALESCE(sum(CASE WHEN status='confirmed' AND start_ms<=? AND end_ms>? THEN 1 ELSE 0 END),0) AS ongoing,
        COALESCE(sum(CASE WHEN status='confirmed' AND start_ms>? THEN 1 ELSE 0 END),0) AS upcoming,
        COALESCE(sum(CASE WHEN status='confirmed' THEN end_ms-start_ms ELSE 0 END),0) AS confirmedMs`;
      const values=[asOf,asOf,asOf,asOf,...args], where=rules.join(" AND ");
      const [total,types]=await db.batch([
        q(`SELECT ${aggregate} FROM bookings WHERE ${where}`,...values),
        q(`SELECT g.*,t.title,t.archived FROM (
          SELECT type_id,${aggregate} FROM bookings WHERE ${where}
          GROUP BY type_id ORDER BY type_id LIMIT ?
        ) g JOIN appointment_types t ON t.id=g.type_id AND t.owner_id=?
        ORDER BY t.title COLLATE NOCASE,g.type_id`,...values,groupedLimit+1,id),
      ]);
      const breakdown=rows(types);
      return json({asOf,generatedAt:created(),totals:rows(total)[0],groups:breakdown.length>groupedLimit?null:
        breakdown.map(({type_id,title,archived,...counts})=>({title,archived:!!archived,...counts}))});
    }
    if(cursor!==null){
      const match=/^(\d{1,15}):([a-f0-9]{32})$/.exec(cursor);
      if(!match||!Number.isSafeInteger(+match[1])||+match[1]>253402300799999)
        invalid("分页或查询范围不正确。");
      rules.push("(start_ms,id)"+(ascending?">":"<")+"(?,?)");args.push(+match[1],match[2]);
    }
    // The keyset order agrees with the existing owner/start/id index. A
    // stable as-of instant keeps 'upcoming' and 'past' from changing just
    // because a reader moves to the next page while a meeting finishes.
    const order=ascending?"start_ms ASC,id ASC":"start_ms DESC,id DESC";
    const [r,types]=await db.batch([
      q(`SELECT * FROM bookings WHERE ${rules.join(" AND ")} ORDER BY ${order} LIMIT ?`,...args,limit),
      q(`SELECT t.id,t.title,t.archived FROM appointment_types t WHERE t.owner_id=? AND
        (t.archived=0 OR t.id=? OR EXISTS(SELECT 1 FROM bookings b WHERE b.type_id=t.id AND b.owner_id=t.owner_id))
        ORDER BY t.archived,t.title COLLATE NOCASE,t.id`,id,typeId),
    ]);
    return json({bookings:rows(r).map(bookingView),bookingTypes:rows(types).map(t=>({id:t.id,title:t.title,archived:!!t.archived})),asOf});
  }
  m =
    /^\/api\/bookings\/([a-f0-9]{32})(?:\/(access|cancel|calendar\.ics|options|reschedule|guest))?$/.exec(
      path,
    );
  if (m) {
    const [, id, action] = m,
      b = await loadBooking(id),
      owner = !!user && b?.owner_id === user.id;
    if (!action && method === "GET") {
      assertUser(user);
      if (!owner) missing();
      return json({ booking: bookingView(b) });
    }
    if (action === "calendar.ics" && method === "GET") {
      assertUser(user);
      if (!owner) missing();
      return calendarResponse(b);
    }
    if (action === "guest" && method === "DELETE") {
      assertUser(user);
      if (!owner) missing();
      if (!b.anonymized_at) {
        const at = created();
        const r = await q(
          `UPDATE bookings SET guest_name='已清除',guest_contact='已清除',guest_note='',anonymized_at=?
          WHERE id=? AND owner_id=? AND anonymized_at IS NULL AND (status='cancelled' OR end_ms<=${nowSQL}) RETURNING *`,
          at,
          id,
          user.id,
        ).first();
        if (r) return json({ ok: true, booking: bookingView(r) });
        const current = await loadBooking(id);
        if (!current) missing();
        if (!current.anonymized_at)
          fail(
            409,
            "预约取消或结束后才能清除来宾资料。",
            "booking_not_erasable",
          );
        return json({ ok: true, booking: bookingView(current) });
      }
      return json({ ok: true, booking: bookingView(b) });
    }
    if (
      method !== "POST" ||
      !["access", "cancel", "calendar.ics", "options", "reschedule"].includes(
        action,
      )
    )
      fail(405, "不支持此操作。");
    const data = await readJSON(req);
    const hasKey=Object.hasOwn(data,"key");
    if(ctx.modernContext && ((ctx.accountMode==="visitor"&&!hasKey)||(ctx.accountMode==="account"&&hasKey)))
      accountContextRequired();
    // A supplied private receipt credential must be valid even when the
    // browser is also signed in as the host. Owner actions omit the key.
    const accountOwner=owner&&!hasKey;
    if (!accountOwner) {
      const key = keyInput(data.key),
        digest = await bookingKey(key);
      if (!b || b.key_hash !== digest) missing();
      if (b.anonymized_at) removed();
    }
    if (action === "access") return json({ booking: bookingView(b) });
    if (action === "calendar.ics") return calendarResponse(b);
    if (action === "options" || action === "reschedule") {
      if (
        !b ||
        b.status !== "confirmed" ||
        b.start_ms <= Date.now() ||
        b.anonymized_at
      )
        notMovable();
      const t = await loadType(b.type_id);
      if (!t) missing();
      const sc = await schedule(b.owner_id),
        type = moveType(t, b);
      if (action === "options") {
        const days =
          data.days === undefined ? 7 : integer(data.days, 1, 14, "查询范围");
        await rateLimit(
          env,
          [
            {
              scope: "booking:move:lookup",
              identity: [b.id, clientNetwork(req, env)],
              window: 60,
              max: 100,
            },
          ],
          "查询过于频繁，请稍后再试。",
        );
        return json({
          ...(await page(t, sc, type, data.from, days, b.id)),
          booking: bookingView(b),
        });
      }
      const start = readSlotStart(data.start),
        sequence = integer(
          data.sequence,
          0,
          Number.MAX_SAFE_INTEGER - 1,
          "预约版本",
        );
      if (start === b.start_ms)
        return json({ ok: true, changed: false, booking: bookingView(b) });
      if (b.sequence !== sequence) conflict();
      await rateLimit(
        env,
        [{ scope: "booking:move", identity: b.id, window: 600, max: 20 }],
        "改期操作较多，请稍后再试。",
      );
      const { slot, daySQL, dayArgs } = selected(sc, type, start),
        at = created();
      // Keep the old reservation until every condition for the replacement is satisfied
      // in the same database write. Ignore only this reservation in overlap and day counts.
      const changed = await q(
        `UPDATE bookings SET start_ms=?,end_ms=?,busy_start=?,busy_end=?,timezone=?,updated_at=?,sequence=sequence+1
        WHERE id=? AND status='confirmed' AND anonymized_at IS NULL AND sequence=? AND start_ms>${nowSQL}
        AND EXISTS(SELECT 1 FROM appointment_types t JOIN availability_profiles a ON a.owner_id=t.owner_id
                   WHERE t.id=bookings.type_id AND t.owner_id=bookings.owner_id AND t.version=? AND a.version=?)
        AND ?>${nowSQL} AND ?>=${nowSQL}+?*60000
        AND NOT EXISTS(SELECT 1 FROM bookings other WHERE other.owner_id=bookings.owner_id AND other.id<>bookings.id
                       AND other.status='confirmed' AND other.busy_start<? AND other.busy_end>?)
        AND NOT EXISTS(SELECT 1 FROM (${groupBusy}) WHERE start_ms<? AND end_ms>?)
        AND NOT EXISTS(SELECT 1 FROM busy_intervals WHERE owner_id=bookings.owner_id AND start_ms<? AND end_ms>?)
        AND (?=0 OR (SELECT count(*) FROM bookings as prior WHERE prior.type_id=bookings.type_id AND prior.id<>bookings.id
                     AND prior.status='confirmed' AND (${daySQL}))<?)
        RETURNING *`,
        slot.start,
        slot.end,
        slot.busyStart,
        slot.busyEnd,
        sc.timezone,
        at,
        id,
        sequence,
        t.version,
        sc.version,
        slot.start,
        slot.start,
        type.minNotice,
        slot.busyEnd,
        slot.busyStart,
        b.owner_id,
        b.owner_id,
        slot.busyEnd,
        slot.busyStart,
        slot.busyEnd,
        slot.busyStart,
        type.dailyLimit,
        ...dayArgs,
        type.dailyLimit,
      ).first();
      if (changed)
        return json({ ok: true, changed: true, booking: bookingView(changed) });
      const latest = await loadBooking(id);
      if (!latest) missing();
      if (!accountOwner && latest.anonymized_at) removed();
      if (latest.status !== "confirmed" || latest.start_ms <= Date.now())
        notMovable();
      if (latest.start_ms === start)
        return json({ ok: true, changed: false, booking: bookingView(latest) });
      if (latest.sequence !== sequence) conflict();
      unavailable();
    }
    const at = created();
    await q(
      `UPDATE bookings SET status='cancelled',cancelled_at=?,updated_at=?,sequence=sequence+1
       WHERE id=? AND status='confirmed' AND end_ms>${nowSQL} AND anonymized_at IS NULL`,
      at,
      at,
      id,
    ).run();
    const live = await loadBooking(id);
    if (!live) missing();
    if (!accountOwner && live.anonymized_at) removed();
    if (live.status !== "cancelled")
      fail(409, "已结束的预约不能取消。", "booking_not_cancellable");
    return json({ ok: true, booking: bookingView(live) });
  }
  if (
    path.startsWith("/api/appointment-types/") ||
    path.startsWith("/api/book/") ||
    path.startsWith("/api/bookings/")
  )
    missing();
  return null;
}

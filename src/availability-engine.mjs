import { fail } from "./http.mjs";

const MIN = 60000,
  DAY = 86400000;
const fmtCache = new Map();
const invalid = (message) => fail(400, message);
const fmt = (zone) => {
  if (!fmtCache.has(zone)) {
    if (fmtCache.size >= 64) fmtCache.clear();
    fmtCache.set(
      zone,
      new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }),
    );
  }
  return fmtCache.get(zone);
};
export function zoneName(value) {
  if (
    typeof value !== "string" ||
    value.length > 80 ||
    !value.trim() ||
    /^[+-]/.test(value)
  )
    invalid("请选择有效的时区。");
  try {
    return fmt(value).resolvedOptions().timeZone;
  } catch {
    invalid("请选择有效的时区。");
  }
}
const wallString = (ms, z) => {
  if (z === "UTC") return new Date(ms).toISOString().slice(0, 19);
  const p = Object.fromEntries(
    fmt(z)
      .formatToParts(ms)
      .map((x) => [x.type, x.value]),
  );
  return (
    p.year +
    "-" +
    p.month +
    "-" +
    p.day +
    "T" +
    p.hour +
    ":" +
    p.minute +
    ":" +
    p.second
  );
};
export const dateAt = (ms, z) => wallString(ms, z).slice(0, 10);
export const localWall = (ms, z) => wallString(ms, z);
export function dateEpoch(s) {
  if (
    typeof s !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    s < "1000-01-01" ||
    s > "9998-12-31"
  )
    invalid("日期格式无效。");
  const ms = Date.parse(s + "T00:00:00Z");
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== s)
    invalid("日期格式无效。");
  return ms;
}
export const plusDate = (date, n) =>
  new Date(dateEpoch(date) + n * DAY).toISOString().slice(0, 10);
const hhmm = (s, end = false) => {
  if (end && s === "24:00") return 1440;
  if (typeof s !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s))
    invalid("可约时间请填写为 HH:mm。");
  return +s.slice(0, 2) * 60 + +s.slice(3, 5);
};
function windows(input) {
  if (!Array.isArray(input) || input.length > 8)
    invalid("每一天最多设置 8 段可约时间。");
  const list = input
    .map((x) => {
      if (!Array.isArray(x) || x.length !== 2)
        invalid("请填写完整的开始与结束时间。");
      const a = hhmm(x[0]),
        b = hhmm(x[1], true);
      if (a >= b) invalid("可约时段的结束时间必须晚于开始时间。");
      return { start: a, end: b, raw: [x[0], x[1]] };
    })
    .sort((a, b) => a.start - b.start);
  for (let i = 1; i < list.length; i++)
    if (list[i].start < list[i - 1].end) invalid("可约时段不能相互重叠。");
  return list.map((x) => x.raw);
}
export const defaultSchedule = () => ({
  timezone: "UTC",
  weekly: [[], ...Array.from({ length: 5 }, () => [["09:00", "17:00"]]), []],
  exceptions: [],
  version: 0,
});
export function validateSchedule(input) {
  if (!input || Array.isArray(input) || typeof input !== "object")
    invalid("请输入可约时间规则。");
  const timezone = zoneName(input.timezone);
  if (!Array.isArray(input.weekly) || input.weekly.length !== 7)
    invalid("请填写一周七天的时间规则。");
  const weekly = input.weekly.map(windows);
  if (!Array.isArray(input.exceptions) || input.exceptions.length > 366)
    invalid("最多可设置 366 个特殊日期。");
  const used = new Set(),
    exceptions = input.exceptions
      .map((x) => {
        if (!x || typeof x !== "object" || Array.isArray(x))
          invalid("日期例外格式有误。");
        dateEpoch(x.date);
        if (used.has(x.date)) invalid("同一日期只需设置一条例外。");
        used.add(x.date);
        return { date: x.date, windows: windows(x.windows) };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  return { timezone, weekly, exceptions };
}
const offsetAt = (ms, zone) =>
  zone === "UTC"
    ? 0
    : Date.parse(wallString(ms, zone) + "Z") - Math.floor(ms / 1000) * 1000;
export function wallInstants(wall, zone) {
  const t = Date.parse(wall + "Z");
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) !== wall)
    return [];
  const offsets = new Set(
    [-48, -24, 0, 24, 48].map((h) => offsetAt(t + h * 3600000, zone)),
  );
  return [...offsets]
    .map((off) => t - off)
    .filter((m) => wallString(m, zone) === wall)
    .sort((a, b) => a - b);
}
const merge = (ranges) => {
  const out = [];
  for (const r of ranges
    .filter((x) => x[0] < x[1])
    .sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
};
function zoneSegments(date, zone, offsetLookup) {
  // IANA transitions are piecewise constant in absolute time. Locate each offset change
  // to the second; no assumption that shifts are whole hours or that local midnight exists.
  const wall = dateEpoch(date),
    begin = wall - 36 * 3600000,
    end = wall + 60 * 3600000;
  if (zone === "UTC") return [{ a: begin, b: end, offset: 0 }];
  const out = [];
  let left = begin,
    offset = offsetLookup(begin),
    piece = begin;
  for (let right = begin + 3600000; right <= end; right += 3600000) {
    const next = offsetLookup(right);
    if (next !== offset) {
      let lo = Math.floor(left / 1000),
        hi = Math.floor(right / 1000);
      while (hi - lo > 1) {
        const mid = Math.floor((hi + lo) / 2);
        if (offsetLookup(mid * 1000) === offset) lo = mid;
        else hi = mid;
      }
      out.push({ a: piece, b: hi * 1000, offset });
      piece = hi * 1000;
      offset = next;
    }
    left = right;
  }
  out.push({ a: piece, b: end, offset });
  return out;
}
function mapWall(segments, start, end) {
  return merge(
    segments.map(({ a, b, offset }) => [
      Math.max(a, start - offset),
      Math.min(b, end - offset),
    ]),
  );
}
function atWall(segments, wall) {
  return [
    ...new Set(
      segments
        .map(({ a, b, offset }) => {
          const ms = wall - offset;
          return ms >= a && ms < b ? ms : null;
        })
        .filter((ms) => ms !== null),
    ),
  ].sort((a, b) => a - b);
}
export const overlap = (a, b, c, d) => a < d && c < b;
export function createAvailability(schedule) {
  const zone = schedule.timezone,
    exceptions = new Map(schedule.exceptions.map((x) => [x.date, x.windows]));
  const cache = new Map(),
    offsetCache = new Map();
  const offsetLookup = (ms) => {
    if (!offsetCache.has(ms)) offsetCache.set(ms, offsetAt(ms, zone));
    return offsetCache.get(ms);
  };
  const day = (date) => {
    if (cache.has(date)) return cache.get(date);
    const start = dateEpoch(date),
      segments = zoneSegments(date, zone, offsetLookup);
    const local = (
      exceptions.get(date) ?? schedule.weekly[new Date(start).getUTCDay()]
    ).map(([a, b]) => [hhmm(a), hhmm(b, true)]);
    const value = {
      start,
      segments,
      local,
      actual: merge(
        local.flatMap(([a, b]) =>
          mapWall(segments, start + a * MIN, start + b * MIN),
        ),
      ),
      full: mapWall(segments, start, start + DAY),
    };
    cache.set(date, value);
    return value;
  };
  const getCandidates = (date, type) => {
    const d = day(date),
      available = merge(
        [plusDate(date, -1), date, plusDate(date, 1)].flatMap(
          (x) => day(x).actual,
        ),
      );
    const result = [];
    for (const [wallA, wallB] of d.local)
      for (let n = wallA; n < wallB; n += type.step) {
        for (const start of atWall(d.segments, d.start + n * MIN)) {
          const end = start + type.duration * MIN,
            busyStart = start - type.bufferBefore * MIN,
            busyEnd = end + type.bufferAfter * MIN;
          if (available.some(([a, b]) => a <= busyStart && busyEnd <= b))
            result.push({ start, end, busyStart, busyEnd, date });
        }
      }
    return result.sort((a, b) => a.start - b.start);
  };
  return {
    timezone: zone,
    dateRanges: (date) => day(date).full,
    getCandidates,
  };
}
export function readSlotStart(s) {
  if (
    typeof s !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)
  )
    invalid("请选择有效的候选时间。");
  const ms = Date.parse(s);
  if (
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 19) !== s.slice(0, 19)
  )
    invalid("请选择有效的候选时间。");
  return ms;
}
export function bookingBounds(schedule, type, now) {
  const firstDate = dateAt(now, schedule.timezone),
    lastDate = plusDate(firstDate, type.horizonDays - 1);
  return { firstDate, lastDate, earliest: now + type.minNotice * MIN };
}
export function availableSlots({
  schedule,
  type,
  now,
  from,
  days,
  busy = [],
  priorStarts = [],
}) {
  const engine = createAvailability(schedule),
    bounds = bookingBounds(schedule, type, now);
  if (from !== undefined) dateEpoch(from);
  const actualFrom = from
    ? from < bounds.firstDate
      ? bounds.firstDate
      : from
    : bounds.firstDate;
  const occupied = merge(busy.map((b) => [b.start, b.end]));
  const starts = type.dailyLimit ? [...priorStarts].sort((a, b) => a - b) : [];
  const lower = (arr, val, get = (x) => x) => {
    let a = 0,
      b = arr.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (get(arr[mid]) < val) a = mid + 1;
      else b = mid;
    }
    return a;
  };
  const blocked = (a, b) => {
    const i = lower(occupied, a + 1, (r) => r[1]);
    return i < occupied.length && occupied[i][0] < b;
  };
  const slots = [];
  for (let i = 0; i < days; i++) {
    const date = plusDate(actualFrom, i);
    if (date > bounds.lastDate) break;
    if (
      type.dailyLimit &&
      engine
        .dateRanges(date)
        .reduce(
          (count, [a, b]) => count + lower(starts, b) - lower(starts, a),
          0,
        ) >= type.dailyLimit
    )
      continue;
    for (const c of engine.getCandidates(date, type)) {
      if (
        c.start < bounds.earliest ||
        c.start <= now ||
        blocked(c.busyStart, c.busyEnd)
      )
        continue;
      slots.push(c);
    }
  }
  return { from: actualFrom, ...bounds, slots };
}

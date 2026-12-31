import { fail } from "./http.mjs";

const DAY = 86400000;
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
export const mergeIntervals = (ranges) => {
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
export function mapWall(segments, start, end) {
  return mergeIntervals(
    segments.map(({ a, b, offset }) => [
      Math.max(a, start - offset),
      Math.min(b, end - offset),
    ]),
  );
}
export function atWall(segments, wall) {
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
// Civil dates depend only on the runtime IANA rules. Account preferences, events,
// names and availability never enter this fixed-size process-local cache.
const geometry = new Map();
const geometryCapacity = 256;
export function createCivilCalendar(zone) {
  // Adjacent cold dates overlap in their hourly probes. Keep this scratch space
  // local to one bounded calendar request, not the process.
  const offsets = new Map();
  const offsetLookup = (ms) => {
    if (!offsets.has(ms)) offsets.set(ms, offsetAt(ms, zone));
    return offsets.get(ms);
  };
  return (date) => {
    const start = dateEpoch(date);
    const key = zone + "/" + date;
    if (geometry.has(key)) {
      const hit = geometry.get(key);
      geometry.delete(key);
      geometry.set(key, hit);
      return hit;
    }
    const spans = zoneSegments(date, zone, offsetLookup);
    const entry = Object.freeze({
      start,
      segments: Object.freeze(spans.map(Object.freeze)),
      full: Object.freeze(mapWall(spans, start, start + DAY).map(Object.freeze)),
    });
    if (geometry.size >= geometryCapacity)
      geometry.delete(geometry.keys().next().value);
    geometry.set(key, entry);
    return entry;
  };
}

import { t as rlText, locale, setLocale } from "./i18n.js";
// Local-only iCalendar comparison. A busy interval uses [start, end), so adjacent appointments do not conflict.
const DAY = 86400000,
  MAX_BYTES = 1048576,
  names = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const clockFmt = new Map();
const bad = () => {
  throw Error(
    rlText(
      "日历项目包含无法读取的时间。",
      "A calendar item contains a time that could not be read.",
    ),
  );
};
const dateISO = (n) => new Date(n * DAY).toISOString().slice(0, 10);
function fmt(zone) {
  if (!clockFmt.has(zone)) {
    if (clockFmt.size > 64) clockFmt.clear();
    clockFmt.set(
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
  return clockFmt.get(zone);
}
function parts(ms, zone) {
  if (typeof zone === "object") {
    if (zone.unsupported) bad();
    return new Date(ms + zone.offsetAt(ms)).toISOString().slice(0, 19);
  }
  if (zone === "UTC") return new Date(ms).toISOString().slice(0, 19);
  const p = Object.fromEntries(
    fmt(zone)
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
}
function possibleInstants(wall, zone) {
  const n = Date.parse(wall + "Z");
  if (!Number.isFinite(n)) bad();
  if (typeof zone === "object") {
    if (zone.unsupported) bad();
    return zone.offsets
      .map((off) => n - off)
      .filter((m) => parts(m, zone) === wall)
      .sort((a, b) => a - b);
  }
  if (zone === "UTC") return [n];
  const offsets = new Set(
    [-36, 36].map((h) => {
      const m = n + h * 3600000;
      return Date.parse(parts(m, zone) + "Z") - m;
    }),
  );
  return [...offsets]
    .map((off) => n - off)
    .filter((m) => parts(m, zone) === wall)
    .sort((a, b) => a - b);
}
function localMS(wall, zone) {
  const matches = possibleInstants(wall, zone);
  if (matches.length !== 1) bad();
  return matches[0];
}
function splitLine(s, delim) {
  let q = false,
    start = 0;
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') q = !q;
    else if (!q && s[i] === delim) {
      out.push(s.slice(start, i));
      start = i + 1;
      if (delim === ":") break;
    }
  }
  out.push(s.slice(start));
  return out;
}
function prop(s) {
  const [lhs, val] = splitLine(s, ":");
  if (val === undefined) bad();
  const [n, ...params] = splitLine(lhs, ";"),
    p = {};
  for (const v of params) {
    const i = v.indexOf("=");
    if (i > 0)
      p[v.slice(0, i).toUpperCase()] = v.slice(i + 1).replace(/^"|"$/g, "");
  }
  return { n: n.toUpperCase(), v: val, p };
}
function parse(text) {
  if (
    typeof text !== "string" ||
    text.length > MAX_BYTES ||
    new TextEncoder().encode(text).length > MAX_BYTES
  )
    throw Error(
      rlText(
        "请选择不超过 1 MB 的 .ics 文件。",
        "Choose an .ics file no larger than 1 MB.",
      ),
    );
  const normal = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "");
  const lines = normal.split("\n"),
    stack = [],
    items = [],
    zones = new Map();
  let current = null,
    zone = "",
    done = false,
    started = false,
    timeZone = null,
    observance = null;
  if (lines.length > 35000)
    throw Error(
      rlText(
        "日历过大，请缩短导出日期范围。",
        "This calendar is too large. Export a shorter date range.",
      ),
    );
  for (const line of lines) {
    if (!line.trim()) continue;
    if (line.length > 100000)
      throw Error(
        rlText(
          "日历项目过长，请缩短导出日期范围。",
          "A calendar item is too long. Export a shorter date range.",
        ),
      );
    const it = prop(line);
    if (it.n === "BEGIN") {
      const name = it.v.toUpperCase();
      if (!stack.length) {
        if (name !== "VCALENDAR" || started) bad();
        started = true;
      }
      if (stack.length === 1 && ["VEVENT", "VFREEBUSY"].includes(name)) {
        current = { type: name, props: new Map() };
        items.push(current);
        if (items.length > 6000)
          throw Error(
            rlText(
              "日历项目太多，请缩短导出日期范围。",
              "Too many calendar items. Export a shorter date range.",
            ),
          );
      }
      if (stack.length === 1 && name === "VTIMEZONE")
        timeZone = { id: "", observances: [] };
      if (
        timeZone &&
        stack.length === 2 &&
        ["STANDARD", "DAYLIGHT"].includes(name)
      ) {
        observance = { type: name, props: new Map() };
        timeZone.observances.push(observance);
      }
      if (stack.length > 16) bad();
      stack.push(name);
      continue;
    }
    if (it.n === "END") {
      const name = it.v.toUpperCase();
      if (stack.pop() !== name) bad();
      if (
        timeZone &&
        stack.length === 2 &&
        ["STANDARD", "DAYLIGHT"].includes(name)
      )
        observance = null;
      if (timeZone && stack.length === 1 && name === "VTIMEZONE") {
        if (!timeZone.id || zones.has(timeZone.id)) bad();
        zones.set(timeZone.id, timeZone);
        timeZone = null;
      }
      if (stack.length === 1) current = null;
      if (!stack.length) done = true;
      continue;
    }
    if (!stack.length) bad();
    if (stack.length === 1 && it.n === "X-WR-TIMEZONE") zone = it.v;
    if (timeZone && stack.length === 2 && it.n === "TZID") {
      if (timeZone.id) bad();
      timeZone.id = it.v;
    }
    if (observance && stack.length === 3) {
      if (!observance.props.has(it.n)) observance.props.set(it.n, []);
      observance.props.get(it.n).push(it);
    }
    if (current && stack.length === 2) {
      if (!current.props.has(it.n)) current.props.set(it.n, []);
      current.props.get(it.n).push(it);
    }
  }
  if (!started || !done || stack.length)
    throw Error(
      rlText(
        "这不是完整的 .ics 日历文件。",
        "This is not a complete .ics calendar file.",
      ),
    );
  return { items, zone, zones };
}
const get = (it, n) => it.props.get(n)?.[0];
const val = (it, n) => get(it, n)?.v || "";
function utcOffset(value) {
  const m = /^([+-])(\d\d)(\d\d)(\d\d)?$/.exec(value);
  if (!m || +m[2] > 23 || +m[3] > 59 || +(m[4] || 0) > 59) bad();
  return (
    (m[1] === "-" ? -1 : 1) * (+m[2] * 3600 + +m[3] * 60 + +(m[4] || 0)) * 1000
  );
}
function resolveEmbedded(def, spend = () => {}) {
  // RFC 5545 VTIMEZONE observances define local transition times, including historical changes.
  // Use their declared offsets. Only unsupported components fall back to unknown, never the host's
  // same-named timezone, which may describe different rules.
  try {
    if (!def.observances.length || def.observances.length > 64) bad();
    const offsets = new Set(),
      components = [];
    for (const it of def.observances) {
      if (
        ["DTSTART", "TZOFFSETFROM", "TZOFFSETTO", "RRULE"].some(
          (k) => (it.props.get(k) || []).length > 1,
        ) ||
        get(it, "EXDATE") ||
        get(it, "EXRULE")
      )
        bad();
      const from = utcOffset(val(it, "TZOFFSETFROM")),
        to = utcOffset(val(it, "TZOFFSETTO"));
      offsets.add(from);
      offsets.add(to);
      const stamp = (x) => {
        if (!x || !/^[0-9]{8}T[0-9]{6}$/.test(x.v) || x.p.TZID) bad();
        return temporal(x, "UTC");
      };
      const first = stamp(get(it, "DTSTART")),
        fixed = [first.ms - from],
        year = new Date(first.ms).getUTCFullYear(),
        time = first.ms - first.day * DAY;
      for (const dates of it.props.get("RDATE") || [])
        for (const v of dates.v.split(","))
          fixed.push(stamp({ v, p: dates.p }).ms - from);
      fixed.sort((a, b) => a - b);
      const recurrence = val(it, "RRULE");
      let latestRecurring = () => -Infinity;
      if (recurrence) {
        const pairs = recurrence
            .toUpperCase()
            .split(";")
            .map((x) => x.split("=")),
          o = Object.fromEntries(pairs);
        if (
          pairs.some((x) => x.length !== 2 || !x[1]) ||
          pairs.length !== Object.keys(o).length ||
          o.FREQ !== "YEARLY" ||
          o.COUNT
        )
          bad();
        if (o.UNTIL && !o.UNTIL.endsWith("Z")) bad();
        const until = o.UNTIL
          ? temporal({ v: o.UNTIL, p: {} }, "UTC").ms
          : Infinity;
        delete o.UNTIL;
        const interval = +(o.INTERVAL || 1),
          matches = calendarRule(o, first, spend),
          cache = new Map();
        const instantsIn = (period) => {
          if (cache.has(period)) return cache.get(period);
          if (cache.size >= 256) bad();
          const y = year + period * interval,
            days = [];
          const begin = Math.floor(Date.UTC(y, 0, 1) / DAY),
            last = Math.floor(Date.UTC(y + 1, 0, 1) / DAY);
          for (let day = begin; day < last; day++) {
            spend();
            if (matches(day)) {
              const t = day * DAY + time - from;
              if (t >= fixed[0] && t <= until) days.push(t);
            }
          }
          cache.set(period, days);
          return days;
        };
        latestRecurring = (ms) => {
          const cut = Math.min(ms, until),
            y = new Date(cut + from).getUTCFullYear(),
            k = Math.floor((y - year) / interval);
          for (let p = k; p >= Math.max(0, k - 16); p--) {
            const found = instantsIn(p)
              .filter((t) => t <= cut)
              .at(-1);
            if (found !== undefined) return found;
          }
          if (k > 16) bad();
          return -Infinity;
        };
      }
      components.push({ from, to, fixed, latestRecurring });
    }
    if (offsets.size > 32) bad();
    const earliest = Math.min(...components.map((c) => c.fixed[0]));
    const offsetAt = (ms) => {
      let best = -Infinity,
        offset = null;
      for (const c of components) {
        spend();
        let lo = 0,
          hi = c.fixed.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (c.fixed[mid] <= ms) lo = mid + 1;
          else hi = mid;
        }
        const t = Math.max(
          lo ? c.fixed[lo - 1] : -Infinity,
          c.latestRecurring(ms),
        );
        if (t === -Infinity) continue;
        if (t > best) {
          best = t;
          offset = c.to;
        } else if (best === t && offset !== c.to) bad();
      }
      if (offset !== null) return offset;
      const before = new Set(
        components.filter((c) => c.fixed[0] === earliest).map((c) => c.from),
      );
      if (before.size !== 1) bad();
      return [...before][0];
    };
    return { offsets: [...offsets], offsetAt };
  } catch {
    return { unsupported: true };
  }
}
function temporal(it, defaultZone, lookup = (x) => x) {
  if (!it) bad();
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(it.v);
  if (!m || +m[1] < 1000 || +m[1] > 9998) bad();
  const d = m[1] + "-" + m[2] + "-" + m[3],
    t = (m[4] || "00") + ":" + (m[5] || "00") + ":" + (m[6] || "00"),
    wall = d + "T" + t;
  const naive = Date.parse(wall + "Z");
  if (
    !Number.isFinite(naive) ||
    new Date(naive).toISOString().slice(0, 19) !== wall
  )
    bad();
  const zone = m[7] ? "UTC" : it.p.TZID ? lookup(it.p.TZID) : defaultZone,
    allDay = !m[4];
  const ms = localMS(wall, zone);
  return { ms, zone, allDay, day: Math.floor(naive / DAY), t };
}
function duration(s) {
  let m = /^P(\d+)W$/.exec(s);
  if (m) return { days: +m[1] * 7, sub: 0 };
  m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s);
  if (!m || !m.slice(1).some(Boolean)) bad();
  return {
    days: +(m[1] || 0),
    sub: ((+(m[2] || 0) * 60 + +(m[3] || 0)) * 60 + +(m[4] || 0)) * 1000,
  };
}
const plus = (s, d) =>
  d.days
    ? localMS(dateISO(s.day + d.days) + "T" + s.t, s.zone) + d.sub
    : s.ms + d.sub;
function lengthOf(it, s, z, lookup) {
  if (get(it, "DTEND")) {
    const e = temporal(get(it, "DTEND"), z, lookup);
    if (e.allDay !== s.allDay || e.ms < s.ms) bad();
    return s.allDay
      ? { days: e.day - s.day, sub: 0 }
      : { days: 0, sub: e.ms - s.ms };
  }
  if (get(it, "DURATION")) return duration(val(it, "DURATION"));
  return { days: s.allDay ? 1 : 0, sub: 0 };
}
// Each monthly/yearly candidate is tested within its own calendar period, not by iterating days from the start.
function calendarRule(o, s, spend = () => {}) {
  const keys = Object.keys(o),
    yearly = o.FREQ === "YEARLY";
  if (
    keys.some(
      (k) =>
        ![
          "FREQ",
          "INTERVAL",
          "COUNT",
          "UNTIL",
          "BYDAY",
          "BYMONTHDAY",
          "BYMONTH",
          "BYSETPOS",
          "WKST",
        ].includes(k),
    )
  )
    bad();
  if ((o.COUNT && o.UNTIL) || (o.WKST && !names.includes(o.WKST))) bad();
  const positive = (x) => {
    if (!/^[0-9]+$/.test(x) || !Number.isSafeInteger(+x) || +x < 1) bad();
    return +x;
  };
  const interval = o.INTERVAL ? positive(o.INTERVAL) : 1,
    count = o.COUNT ? positive(o.COUNT) : Infinity;
  if (interval > 9999) bad();
  const integers = (x, min, max) => {
    const values = x.split(",").map((v) => {
      if (!/^[+-]?[0-9]+$/.test(v) || +v < min || +v > max || +v === 0) bad();
      return +v;
    });
    return [...new Set(values)];
  };
  const months = o.BYMONTH ? integers(o.BYMONTH, 1, 12) : null;
  const monthDays = o.BYMONTHDAY ? integers(o.BYMONTHDAY, -31, 31) : null;
  const pos = o.BYSETPOS ? integers(o.BYSETPOS, -366, 366) : null;
  const weekdays = o.BYDAY
    ? o.BYDAY.split(",").map((v) => {
        const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(v);
        if (!m || (m[1] && (+m[1] === 0 || Math.abs(+m[1]) > 5))) bad();
        return { ord: m[1] ? +m[1] : null, w: names.indexOf(m[2]) };
      })
    : null;
  // A yearly BYDAY without a month can refer to the 52nd weekday of the entire year.
  if (
    (yearly && !months && (weekdays || monthDays)) ||
    (pos && !weekdays && !monthDays && !months)
  )
    bad();
  const first = new Date(s.day * DAY),
    sy = first.getUTCFullYear(),
    sm = first.getUTCMonth(),
    sd = first.getUTCDate();
  const until = o.UNTIL ? temporal({ v: o.UNTIL, p: {} }, s.zone) : null;
  let steps = 0;
  const cache = new Map();
  const period = (k) => {
    if (cache.has(k)) return cache.get(k);
    if (++steps > 6144) bad();
    const y = yearly
      ? sy + k * interval
      : Math.floor((sy * 12 + sm + k * interval) / 12);
    const m0 = yearly ? null : (sm + k * interval) % 12;
    const selectedMonths = yearly
      ? months || [sm + 1]
      : !months || months.includes(m0 + 1)
        ? [m0 + 1]
        : [];
    let dates = [];
    for (const month of selectedMonths) {
      const days = new Date(Date.UTC(y, month, 0)).getUTCDate(),
        begin = Math.floor(Date.UTC(y, month - 1, 1) / DAY);
      for (let d = 1; d <= days; d++) {
        spend();
        if (!weekdays && !monthDays && d !== sd) continue;
        if (
          monthDays &&
          !monthDays.includes(d) &&
          !monthDays.includes(d - days - 1)
        )
          continue;
        const day = begin + d - 1,
          w = (day + 4) % 7;
        if (
          weekdays &&
          !weekdays.some(
            (x) =>
              x.w === (w + 7) % 7 &&
              (x.ord === null ||
                x.ord === Math.floor((d - 1) / 7) + 1 ||
                x.ord === -Math.floor((days - d) / 7) - 1),
          )
        )
          continue;
        dates.push(day);
      }
    }
    dates.sort((a, b) => a - b);
    if (pos)
      dates = [
        ...new Set(
          pos
            .map((n) => dates[n > 0 ? n - 1 : dates.length + n])
            .filter(Number.isFinite),
        ),
      ].sort((a, b) => a - b);
    if (!k && !dates.includes(s.day)) bad();
    dates = dates.filter((day) => day >= s.day);
    cache.set(k, dates);
    return dates;
  };
  period(0);
  let prefix = [0];
  return (day) => {
    if (
      day < s.day ||
      (until &&
        ((until.allDay && day > until.day) ||
          (!until.allDay &&
            localMS(dateISO(day) + "T" + s.t, s.zone) > until.ms)))
    )
      return false;
    const date = new Date(day * DAY),
      diff = yearly
        ? date.getUTCFullYear() - sy
        : (date.getUTCFullYear() - sy) * 12 + date.getUTCMonth() - sm;
    if (diff < 0 || diff % interval) return false;
    const k = diff / interval,
      index = period(k).indexOf(day);
    if (index < 0) return false;
    if (count === Infinity) return true;
    for (let i = prefix.length - 1; i < k; i++) {
      if (prefix[i] >= count) return false;
      prefix.push(prefix[i] + period(i).length);
    }
    return prefix[k] + index + 1 <= count;
  };
}
function rule(source, s, z, spend = () => {}) {
  const pairs = source
      .toUpperCase()
      .split(";")
      .map((x) => x.split("=")),
    o = Object.fromEntries(pairs);
  if (
    pairs.some((v) => v.length !== 2 || !v[1]) ||
    pairs.length !== Object.keys(o).length
  )
    bad();
  if (["MONTHLY", "YEARLY"].includes(o.FREQ)) return calendarRule(o, s, spend);
  if (
    pairs.some(
      ([k, v]) =>
        !v ||
        !["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST"].includes(k),
    ) ||
    pairs.length !== Object.keys(o).length
  )
    bad();
  if (!["DAILY", "WEEKLY"].includes(o.FREQ) || (o.COUNT && o.UNTIL)) bad();
  const interval = +(o.INTERVAL || 1),
    count = o.COUNT ? +o.COUNT : Infinity;
  if (
    !Number.isSafeInteger(interval) ||
    interval < 1 ||
    interval > 9999 ||
    (count !== Infinity && (!Number.isSafeInteger(count) || count < 1))
  )
    bad();
  const wkst = names.indexOf(o.WKST || "MO"),
    firstDay = new Date(s.day * DAY).getUTCDay();
  if (wkst < 0) bad();
  const allowed = o.BYDAY
    ? [...new Set(o.BYDAY.split(",").map((x) => names.indexOf(x)))]
    : o.FREQ === "WEEKLY"
      ? [firstDay]
      : [0, 1, 2, 3, 4, 5, 6];
  if (allowed.includes(-1) || !allowed.includes(firstDay)) bad();
  const firstRel = (firstDay - wkst + 7) % 7,
    allowedRel = allowed.map((x) => (x - wkst + 7) % 7);
  const until = o.UNTIL ? temporal({ v: o.UNTIL, p: {} }, s.zone || z) : null;
  return (day) => {
    const diff = day - s.day;
    if (diff < 0) return false;
    const dayOfWeek = (firstDay + diff) % 7;
    if (!allowed.includes(dayOfWeek)) return false;
    let ord;
    if (o.FREQ === "DAILY") {
      if (diff % interval) return false;
      const n = diff / interval,
        cycle = interval % 7 ? 7 : 1;
      const hits = Array.from({ length: cycle }, (_, i) =>
        allowed.includes((firstDay + i * interval) % 7) ? 1 : 0,
      );
      ord =
        Math.floor((n + 1) / cycle) * hits.reduce((a, b) => a + b, 0) +
        hits.slice(0, (n + 1) % cycle).reduce((a, b) => a + b, 0);
    } else {
      const week = Math.floor((diff + firstRel) / 7),
        rel = (dayOfWeek - wkst + 7) % 7;
      if (week % interval) return false;
      const first = allowedRel.filter((x) => x >= firstRel);
      ord =
        week === 0
          ? first.filter((x) => x <= rel).length
          : first.length +
            (week / interval - 1) * allowedRel.length +
            allowedRel.filter((x) => x <= rel).length;
    }
    if (ord > count) return false;
    if (until) {
      if (until.allDay && day > until.day) return false;
      if (!until.allDay && localMS(dateISO(day) + "T" + s.t, s.zone) > until.ms)
        return false;
    }
    return true;
  };
}
const dayAt = (ms, z) =>
  Math.floor(Date.parse(parts(ms, z).slice(0, 10) + "T00:00:00Z") / DAY);
export function compareCalendar(
  text,
  { slots, duration: minutes, timezone = "UTC" },
) {
  if (
    !Array.isArray(slots) ||
    slots.length > 32 ||
    !Number.isInteger(minutes) ||
    minutes <= 0 ||
    minutes > 1440
  )
    throw Error(rlText("邀约时间无效。", "The candidate times are invalid."));
  const { items, zone, zones } = parse(text),
    resolved = new Map();
  let partial = false,
    checked = 0,
    steps = 0;
  const spend = () => {
    if (++steps > 50000) bad();
  };
  const lookup = (x) => {
    if (!zones.has(x)) return x;
    if (!resolved.has(x)) resolved.set(x, resolveEmbedded(zones.get(x), spend));
    return resolved.get(x);
  };
  const defaultZ = lookup(zone || timezone);
  const readTime = (x, z = defaultZ) => temporal(x, z, lookup);
  const spans = slots.map((s) => ({
    id: s.id,
    a: Date.parse(s.start),
    b: Date.parse(s.start) + minutes * 60000,
    busy: false,
  }));
  if (spans.some((s) => !Number.isFinite(s.a))) bad();
  // Every candidate has the same duration, so ordering by start also orders the ends.
  // Record intersecting ranges; resolve once, without spending the work budget per candidate.
  const byStart = [...spans].sort((x, y) => x.a - y.a);
  const changes = new Int32Array(byStart.length + 1);
  const first = (matches) => {
    let lo = 0, hi = byStart.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (matches(byStart[mid])) hi = mid; else lo = mid + 1;
    }
    return lo;
  };
  const markBusy = (start, end) => {
    spend();
    if (start === end || !byStart.length ||
        start >= byStart[byStart.length - 1].b || end <= byStart[0].a) return;
    // Calendar intervals are half-open: a meeting ending at a candidate's start is clear.
    const from = first((v) => v.b > start), until = first((v) => v.a >= end);
    if (from < until) {
      changes[from]++;
      changes[until]--;
    }
  };
  const overridden = new Map(),
    uncertainUID = new Set();
  for (const it of items) {
    const r = get(it, "RECURRENCE-ID"),
      uid = val(it, "UID");
    if (!r || !uid) continue;
    if (!overridden.has(uid)) overridden.set(uid, new Set());
    try {
      if (r.p.RANGE) bad();
      overridden.get(uid).add(readTime(r).ms);
    } catch {
      uncertainUID.add(uid);
      partial = true;
    }
  }
  for (const it of items) {
    if (steps > 50000) {
      partial = true;
      break;
    }
    try {
      if (it.type === "VFREEBUSY") {
        for (const p of it.props.get("FREEBUSY") || []) {
          if (p.p.FBTYPE?.toUpperCase() === "FREE") continue;
          for (const range of p.v.split(",")) {
            const pair = range.split("/");
            if (pair.length !== 2 || !pair[0] || !pair[1]) bad();
            const [from, to] = pair,
              s = readTime({ v: from, p: p.p }),
              end = /^P/.test(to)
                ? plus(s, duration(to))
                : readTime({ v: to, p: p.p }).ms;
            if (!Number.isFinite(end) || end < s.ms) bad();
            markBusy(s.ms, end);
          }
        }
        checked++;
        continue;
      }
      if (
        val(it, "STATUS").toUpperCase() === "CANCELLED" ||
        val(it, "TRANSP").toUpperCase() === "TRANSPARENT"
      )
        continue;
      if (uncertainUID.has(val(it, "UID")) || get(it, "EXRULE")) bad();
      if (
        ["DTSTART", "DTEND", "DURATION", "RRULE", "RECURRENCE-ID"].some(
          (key) => (it.props.get(key) || []).length > 1,
        ) ||
        (get(it, "DTEND") && get(it, "DURATION"))
      )
        bad();
      const s = readTime(get(it, "DTSTART")),
        d = lengthOf(it, s, defaultZ, lookup);
      const excludes = new Set(
        !get(it, "RECURRENCE-ID") ? overridden.get(val(it, "UID")) : [],
      );
      for (const ex of it.props.get("EXDATE") || [])
        for (const x of ex.v.split(","))
          excludes.add(readTime({ v: x, p: ex.p }).ms);
      // A PERIOD on RDATE specifies the duration of this occurrence, including
      // when DTSTART or a rule also selects the same starting instant.
      const periodEnds = new Map(), additional = [];
      for (const rd of it.props.get("RDATE") || []) {
        for (const x of rd.v.split(",")) {
          spend();
          if (rd.p.VALUE?.toUpperCase() !== "PERIOD") {
            additional.push(readTime({ v: x, p: rd.p }));
            continue;
          }
          const pair = x.split("/");
          if (pair.length !== 2 || !pair[0] || !pair[1]) bad();
          const [from, to] = pair, inst = readTime({ v: from, p: rd.p });
          if (inst.allDay || s.allDay) bad();
          let end;
          if (/^P/i.test(to)) {
            end = plus(inst, duration(to.toUpperCase()));
          } else {
            const until = readTime({ v: to, p: rd.p });
            if (until.allDay) bad();
            end = until.ms;
          }
          if (!Number.isFinite(end) || end <= inst.ms ||
              (periodEnds.has(inst.ms) && periodEnds.get(inst.ms) !== end)) bad();
          periodEnds.set(inst.ms, end);
          additional.push(inst);
        }
      }
      const visit = (inst) => {
        if (excludes.has(inst.ms)) return;
        const e = periodEnds.get(inst.ms) ?? plus(inst, d);
        if (!Number.isFinite(e) || e < inst.ms) bad();
        markBusy(inst.ms, e);
      };
      visit(s);
      for (const inst of additional) visit(inst);
      const rr = val(it, "RRULE");
      if (rr) {
        if ((it.props.get("RRULE") || []).length !== 1) bad();
        const countPart = rr.split(";").find((v) => /^COUNT=/i.test(v));
        const matches = rule(rr, s, defaultZ, spend),
          lookback = Math.ceil(d.days + d.sub / DAY) + 1;
        if (lookback > 16) bad();
        // Non-existent local recurrences are not counted toward COUNT (RFC 5545, 3.3.10).
        // Evaluate eligible occurrences until the last candidate or the recurrence limit. The ordinary
        // arithmetic fast path stays intact for UTC/fixed offsets. A bounded worker is the fallback.
        if (
          countPart &&
          ((typeof s.zone === "string" && s.zone !== "UTC") ||
            (typeof s.zone === "object" && s.zone.offsets.length > 1))
        ) {
          if (!/^COUNT=[0-9]+$/i.test(countPart)) bad();
          const count = +countPart.split("=")[1];
          const eligible = rule(
            rr
              .split(";")
              .filter((v) => v !== countPart)
              .join(";"),
            s,
            defaultZ,
            spend,
          );
          const last = Math.max(...spans.map((v) => dayAt(v.b, s.zone)));
          let seen = 1;
          for (let day = s.day + 1; day <= last && seen < count; day++) {
            spend();
            if (!eligible(day)) continue;
            const candidates = possibleInstants(
              dateISO(day) + "T" + s.t,
              s.zone,
            );
            if (!candidates.length) continue;
            // Repeated local time is ambiguous, so preserve the known collision and flag uncertainty.
            seen++;
            if (candidates.length > 1) partial = true;
            for (const instant of candidates) visit({ ...s, day, ms: instant });
          }
          checked++;
          continue;
        }
        const done = new Set([s.day]);
        for (const v of spans) {
          const first = dayAt(v.a, s.zone) - lookback,
            last = dayAt(v.b, s.zone);
          for (let day = first; day <= last; day++) {
            spend();
            if (done.has(day)) continue;
            done.add(day);
            if (matches(day)) {
              const candidates = possibleInstants(
                dateISO(day) + "T" + s.t,
                s.zone,
              );
              if (candidates.length > 1) partial = true;
              for (const instant of candidates)
                visit({ ...s, day, ms: instant });
            }
          }
        }
      }
      checked++;
    } catch {
      partial = true;
    }
  }
  let active = 0;
  for (let i = 0; i < byStart.length; i++) {
    active += changes[i];
    byStart[i].busy = active > 0;
  }
  return {
    checked,
    partial,
    slots: spans.map((v) => ({
      id: v.id,
      status: v.busy ? "busy" : partial ? "unknown" : "clear",
    })),
  };
}

if (
  typeof WorkerGlobalScope !== "undefined" &&
  self instanceof WorkerGlobalScope
) {
  self.onmessage = ({ data }) => {
    setLocale(data.language);
    try {
      self.postMessage({ result: compareCalendar(data.text, data.config) });
    } catch (e) {
      self.postMessage({
        error:
          e.message ||
          rlText("无法读取这个文件。", "This file could not be read."),
      });
    }
  };
}

export function mountBusyCheck(container, config) {
  if (!container) return;
  const el = (type, text) => {
    const e = document.createElement(type);
    if (text) e.textContent = text;
    return e;
  };
  const details = el("details"),
    head = el("summary", rlText("对照我的日历", "Compare with my calendar")),
    wrap = el("div"),
    explain = el(
      "p",
      rlText(
        "选择 .ics 日历文件，对照已有安排。文件只在此设备读取，不会更改你的回复。未指定时区的日程按文件设置或页面所选时区解读（",
        "Select an .ics calendar file to compare your existing commitments. The file is read only on this device and does not change your responses. Events without a time zone use the file setting or this page's selected zone (",
      ) +
        (config.timezone || "UTC") +
        rlText("）。", ")."),
    );
  details.className = "busy-calendar";
  const label = el("label", rlText("选择日历文件", "Select calendar file")),
    input = el("input");
  input.type = "file";
  input.accept = ".ics,text/calendar";
  label.append(input);
  const status = el("p"),
    results = el("ul");
  status.setAttribute("aria-live", "polite");
  results.className = "busy-results";
  results.setAttribute(
    "aria-label",
    rlText(
      "各候选时间的日历对照",
      "Calendar comparison for each candidate time",
    ),
  );
  wrap.append(explain, label, status, results);
  details.append(head, wrap);
  container.replaceChildren(details);
  let worker = null,
    generation = 0,
    timer = null;
  const cancel = () => {
    worker?.terminate();
    worker = null;
    clearTimeout(timer);
  };
  async function inspect(file) {
    cancel();
    const ver = ++generation;
    results.replaceChildren();
    status.textContent = "";
    if (!file) return;
    if (file.size > MAX_BYTES) {
      status.textContent = rlText(
        "请选择不超过 1 MB 的 .ics 文件。",
        "Choose an .ics file no larger than 1 MB.",
      );
      return;
    }
    status.textContent = rlText(
      "正在本机对照日历…",
      "Comparing on this device…",
    );
    try {
      const text = await file.text();
      if (ver !== generation || !container.isConnected) return;
      let out;
      if (typeof Worker === "function") {
        out = await new Promise((resolve, reject) => {
          const own = new Worker(
            new URL("./busy-calendar.js", import.meta.url),
            { type: "module" },
          );
          worker = own;
          const finish = () => {
            if (worker === own) cancel();
            else own.terminate();
          };
          timer = setTimeout(() => {
            finish();
            reject(
              Error(
                rlText(
                  "日历项目太多，请缩短导出日期范围再试。",
                  "Too many calendar items. Export a shorter date range and try again.",
                ),
              ),
            );
          }, 12000);
          own.onmessage = ({ data }) => {
            finish();
            if (data.error) reject(Error(data.error));
            else resolve(data.result);
          };
          own.onerror = () => {
            finish();
            reject(
              Error(
                rlText(
                  "未能读取日历，请重新选择文件。",
                  "Could not read the calendar. Choose the file again.",
                ),
              ),
            );
          };
          own.postMessage({ text, config, language: locale() });
        });
      } else out = compareCalendar(text, config);
      if (ver !== generation || !container.isConnected) return;
      const count = out.slots.filter((x) => x.status === "busy").length;
      status.textContent =
        (count
          ? count +
            rlText(
              " 个时间与日程重叠。",
              count === 1
                ? " candidate time overlaps."
                : " candidate times overlap.",
            )
          : rlText("没有发现已知的重叠。", "No known conflicts found.")) +
        (out.partial
          ? rlText(
              "部分日程无法展开，请核对标记为“需核对”的时间。",
              " Some events could not be expanded. Review times marked “Check manually”.",
            )
          : "");
      const f = new Intl.DateTimeFormat(locale(), {
        timeZone: config.timezone || "UTC",
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
      for (const r of out.slots) {
        const s = config.slots.find((x) => x.id === r.id);
        const i = el("li"),
          v = el(
            "strong",
            {
              busy: rlText("撞期", "Conflict"),
              unknown: rlText("需核对", "Check manually"),
              clear: rlText("未发现重叠", "No known conflict"),
            }[r.status],
          );
        i.dataset.status = r.status;
        i.append(el("span", f.format(new Date(s.start))), v);
        results.append(i);
      }
    } catch (e) {
      if (ver === generation)
        status.textContent =
          e.message ||
          rlText("无法读取这个文件。", "This file could not be read.");
    }
  }
  input.addEventListener("change", () => inspect(input.files[0]));
  if (location.pathname === "/demo" && config.slots[0]) {
    const demo = el(
      "button",
      rlText("用示例日历试试", "Try an example calendar"),
    );
    demo.type = "button";
    demo.className = "btn quiet tiny";
    label.after(demo);
    demo.onclick = () => {
      const start = new Date(config.slots[0].start),
        end = new Date(+start + config.duration * 60000);
      const ts = (d) =>
        d
          .toISOString()
          .replace(/[-:]/g, "")
          .replace(/\.\d{3}/, "");
      const sample = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:sample@rendeloom",
        "DTSTART:" + ts(start),
        "DTEND:" + ts(end),
        rlText("SUMMARY:示例安排", "SUMMARY:Example event"),
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n");
      input.value = "";
      inspect(
        new File([sample], rlText("示例日历.ics", "example-calendar.ics"), {
          type: "text/calendar",
        }),
      );
    };
  }
}

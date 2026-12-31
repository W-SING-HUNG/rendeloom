// Browser and server share only civil-time geometry. No account or calendar data.
const fmtCache = new Map();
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
export const canonicalZone = zone => fmt(zone).resolvedOptions().timeZone;
export const wallString = (ms, z) => {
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
export const offsetAt = (ms, zone) =>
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

// Split a half-open absolute interval at IANA transitions. Probe at one-hour
// intervals and resolve the transition to the second, as recorded by tzdata.
export function offsetSpans(begin, end, lookup) {
  const spans=[];
  let left=begin, piece=begin, offset=lookup(begin);
  while (left<end) {
    const right=Math.min(left+3600000,end), next=lookup(right);
    if (next!==offset) {
      let lo=Math.floor(left/1000),hi=Math.floor(right/1000);
      while (hi-lo>1) {
        const mid=Math.floor((hi+lo)/2);
        if (lookup(mid*1000)===offset) lo=mid; else hi=mid;
      }
      const change=hi*1000;
      if (piece<change) spans.push({a:piece,b:change,offset});
      piece=change; offset=next;
    }
    left=right;
  }
  if (piece<end) spans.push({a:piece,b:end,offset});
  return spans;
}

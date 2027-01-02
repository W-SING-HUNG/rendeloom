import { recordedOffset, recordedName } from "./zone-data.js";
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
export function canonicalZone(zone) {
  try { return fmt(zone).resolvedOptions().timeZone; }
  catch (error) {
    const known = recordedName(zone);
    if (known && error instanceof RangeError) return known;
    throw error;
  }
}
const nativeWallString = (ms, z) => {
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
const nativeOffset = (ms, zone) =>
  zone === "UTC" ? 0 :
    Date.parse(nativeWallString(ms, zone) + "Z") - Math.floor(ms / 1000) * 1000;
export const offsetAt = (ms, zone) => recordedOffset(ms, zone) ?? nativeOffset(ms, zone);
// Offsets near a UTC day are shared by the agenda, ballots and invitation
// results. The alternate instant must itself have the proposed offset: a
// transition nearby does not make the entire day ambiguous.
const nearbyOffsets = new Map();
// Older engines can lack a zone which is present in the bundled rule window.
// A probe outside that window is optional; the requested instant is not.
function neighboringOffset(ms,zone) {
  try { return offsetAt(ms,zone); }
  catch (error) {
    if (error instanceof RangeError && recordedName(zone)) return undefined;
    throw error;
  }
}
export function clockOccurrence(ms, zone) {
  const offset = offsetAt(ms,zone);
  const day = 86400000, noon = Math.floor(ms/day)*day + day/2;
  const key = zone + "/" + noon;
  let candidates = nearbyOffsets.get(key);
  if (!candidates) {
    candidates = new Set([-2,-1,0,1,2].map(d => neighboringOffset(noon+d*day,zone)).filter(Number.isFinite));
    if (nearbyOffsets.size >= 128) nearbyOffsets.delete(nearbyOffsets.keys().next().value);
    nearbyOffsets.set(key,candidates);
  }
  for (const other of candidates) {
    if (other !== offset && neighboringOffset(ms+offset-other,zone) === other)
      return {offset, repeated:true};
  }
  return {offset, repeated:false};
}
export function wallString(ms, zone) {
  const offset = recordedOffset(ms, zone);
  return offset === undefined
    ? nativeWallString(ms, zone)
    : new Date(Number(ms) + offset).toISOString().slice(0, 19);
}

function numericOffset(ms) {
  if (ms === 0) return "GMT";
  const minutes = Math.abs(ms) / 60000;
  const tail = minutes % 60;
  return "GMT" + (ms < 0 ? "-" : "+") + Math.floor(minutes / 60) +
    (tail ? ":" + String(tail).padStart(2, "0") : "");
}

// Keep locale-specific names and punctuation from Intl, but use the same civil
// rules as availability and export. If the operating system has older rules,
// its abbreviation (e.g. CST rather than CDT) cannot be used for that instant.
export function zonedFormatter(locale, options) {
  const zone = options.timeZone;
  let native, unavailable;
  try { native = new Intl.DateTimeFormat(locale, options); }
  catch (error) {
    if (!(error instanceof RangeError) || !recordedName(zone)) throw error;
    // Some engines predate a new IANA identifier. The same calendar fields and
    // options still need to be valid; use the recorded rule only inside its range.
    new Intl.DateTimeFormat(locale, {...options, timeZone: "UTC"});
    unavailable = error;
  }
  let civil;
  const utc = () => civil ??= new Intl.DateTimeFormat(locale, {...options, timeZone: "UTC"});
  const display = (value, parts) => {
    const ms = Number(value);
    const offset = recordedOffset(ms, zone);
    if (!native && offset === undefined) throw unavailable;
    if (native && (offset === undefined || zone === "UTC" ||
        (options.timeZoneName && nativeOffset(ms, zone) === offset)))
      return parts ? native.formatToParts(value) : native.format(value);
    const shifted = ms + offset;
    if (!options.timeZoneName)
      return parts ? utc().formatToParts(shifted) : utc().format(shifted);
    const corrected = utc().formatToParts(shifted).map(part => part.type === "timeZoneName"
      ? {...part, value: numericOffset(offset)} : part);
    return parts ? corrected : corrected.map(part => part.value).join("");
  };
  return {format: value => display(value, false), formatToParts: value => display(value, true)};
}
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

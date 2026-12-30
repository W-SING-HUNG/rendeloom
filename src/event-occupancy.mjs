// Shared interval occupancy. Expressions and aliases supplied exclusively by server-owned SQL.
const utcSQL = (value) =>
  "CAST(ROUND((julianday(" + value + ")-2440587.5)*86400000) AS INTEGER)";
// Define occupied half-open intervals once: both final reservations and a
// creator's planning preview use the same owner, status, and duration rules.
function occupancySources(owner,ignoreBusy=null,ignoreBooking=null) {
  const a = utcSQL("json_extract(c.value,'$.start')");
  return [
    {from:"bookings b",start:"b.busy_start",end:"b.busy_end",
     where:`b.owner_id=${owner} AND b.status='confirmed'${ignoreBooking?" AND b.id<>"+ignoreBooking:""}`},
    {from:"polls p JOIN json_each(p.slots) c",start:a,end:a+"+p.duration*60000",
     where:`p.owner_id=${owner} AND p.status='final' AND json_extract(c.value,'$.id')=p.final_slot_id`},
    {from:"series s JOIN json_each(s.slots) c",start:a,end:a+"+s.duration*60000",
     where:`s.owner_id=${owner} AND s.status='final' AND EXISTS(SELECT 1 FROM json_each(s.final_slots) f WHERE f.value=json_extract(c.value,'$.id'))`},
    {from:"busy_intervals x",start:"x.start_ms",end:"x.end_ms",
     where:`x.owner_id=${owner}${ignoreBusy?" AND x.block_id<>"+ignoreBusy:""}`},
  ];
}
export function ownerConflictFree(
  owner,
  start,
  end,
  ignoreBusy = null,
  ignoreBooking = null,
) {
  return occupancySources(owner,ignoreBusy,ignoreBooking).map(s=>
    `NOT EXISTS(SELECT 1 FROM ${s.from} WHERE ${s.where} AND ${s.start}<${end} AND ${s.end}>${start})`
  ).join("\n AND ");
}
function previewSQL(){
  // Materialize one bounded candidate set and one owner's matching
  // intervals. CROSS JOIN retains the owner-indexed scan order, rather
  // than scanning unrelated owners' history for every candidate.
  const sources=occupancySources("scope_owner.id").map(s=>
    `SELECT ${s.start} AS s,${s.end} AS e FROM scope scope_owner CROSS JOIN ${s.from}
      WHERE ${s.where} AND ${s.start}<scope_owner.hi AND ${s.end}>scope_owner.lo`
  ).join("\n UNION ALL ");
  return `SELECT * FROM (WITH
    proposed AS MATERIALIZED(
      SELECT CAST(key AS INTEGER) AS idx, CAST(json_extract(value,'$.start') AS INTEGER) AS start,
        CAST(json_extract(value,'$.end') AS INTEGER) AS end FROM json_each(?)),
    scope AS MATERIALIZED(
      SELECT u.id,min(r.start) AS lo,max(r.end) AS hi FROM users u CROSS JOIN proposed r WHERE u.id=? GROUP BY u.id),
    busy AS MATERIALIZED(${sources})
    SELECT r.idx,EXISTS(SELECT 1 FROM busy b WHERE b.s<r.end AND b.e>r.start) AS conflict
    FROM proposed r CROSS JOIN scope ORDER BY r.idx)`;
}
export async function previewConflicts(db,owner,intervals){
  const rows=(await db.prepare(previewSQL()).bind(JSON.stringify(intervals),owner).all()).results||[];
  return rows.map(row=>Boolean(row.conflict));
}
export function conflictFree(alias, start, end) {
  if (!["polls", "series"].includes(alias))
    throw Error("Unsupported calendar owner");
  return ownerConflictFree(alias + ".owner_id", start, end);
}
export function pollConflictFree() {
  const start = utcSQL("json_extract(proposed.value,'$.start')");
  const end = "(" + start + "+polls.duration*60000)";
  return `NOT EXISTS(SELECT 1 FROM json_each(polls.slots) proposed WHERE json_extract(proposed.value,'$.id')=? AND NOT (${conflictFree("polls", start, end)}))`;
}
export function seriesConflictFree() {
  const start = utcSQL("json_extract(proposed.value,'$.start')");
  const end = "(" + start + "+series.duration*60000)";
  return `NOT EXISTS(SELECT 1 FROM json_each(series.slots) proposed JOIN json_each(?) selected ON selected.value=json_extract(proposed.value,'$.id') WHERE NOT (${conflictFree("series", start, end)}))`;
}
export async function blockedEventSlots(db, table, id) {
  if (!["polls", "series"].includes(table))
    throw Error("Unsupported calendar owner");
  const start = utcSQL("json_extract(proposed.value,'$.start')");
  const end = "(" + start + "+" + table + ".duration*60000)";
  const rows = await db
    .prepare(
      `SELECT json_extract(proposed.value,'$.id') AS id FROM ${table} JOIN json_each(${table}.slots) proposed
 WHERE ${table}.id=? AND NOT(${conflictFree(table, start, end)})`,
    )
    .bind(id)
    .all();
  return (rows.results || []).map((r) => r.id);
}

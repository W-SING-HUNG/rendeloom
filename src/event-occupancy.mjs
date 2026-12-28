// Shared interval occupancy. Expressions and aliases supplied exclusively by server-owned SQL.
const utcSQL = (value) =>
  "CAST(ROUND((julianday(" + value + ")-2440587.5)*86400000) AS INTEGER)";
export function ownerConflictFree(
  owner,
  start,
  end,
  ignoreBusy = null,
  ignoreBooking = null,
) {
  const a = utcSQL("json_extract(c.value,'$.start')");
  return `NOT EXISTS(SELECT 1 FROM bookings b WHERE b.owner_id=${owner} AND b.status='confirmed' ${ignoreBooking ? "AND b.id<>" + ignoreBooking : ""} AND b.busy_start<${end} AND b.busy_end>${start})
 AND NOT EXISTS(SELECT 1 FROM polls p JOIN json_each(p.slots) c WHERE p.owner_id=${owner} AND p.status='final' AND json_extract(c.value,'$.id')=p.final_slot_id AND ${a}<${end} AND ${a}+p.duration*60000>${start})
 AND NOT EXISTS(SELECT 1 FROM series s JOIN json_each(s.slots) c WHERE s.owner_id=${owner} AND s.status='final' AND EXISTS(SELECT 1 FROM json_each(s.final_slots) f WHERE f.value=json_extract(c.value,'$.id')) AND ${a}<${end} AND ${a}+s.duration*60000>${start})
 AND NOT EXISTS(SELECT 1 FROM busy_intervals x WHERE x.owner_id=${owner} ${ignoreBusy ? "AND x.block_id<>" + ignoreBusy : ""} AND x.start_ms<${end} AND x.end_ms>${start})`;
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

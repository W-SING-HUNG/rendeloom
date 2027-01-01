import { json, fail } from "./http.mjs";

const retention = 90 * 86400;
const now = () => Math.floor(Date.now() / 1000);
const rows = (r) => r?.results ?? [];
const q = (db, sql, ...args) => db.prepare(sql).bind(...args);
const missing = () => fail(404, "找不到这条更新。", "inbox_not_found");
const integer = (raw, fallback, upper) => {
  if (raw === null) return fallback;
  if (!/^\d{1,16}$/.test(raw)) fail(400, "查询范围不正确。", "invalid_page");
  const x = Number(raw);
  if (!Number.isSafeInteger(x) || x < 1 || x > upper)
    fail(400, "查询范围不正确。", "invalid_page");
  return x;
};
const eventPermission = (table) => `EXISTS(
 SELECT 1 FROM ${table} p WHERE p.id=i.subject_id AND COALESCE(p.workspace_id,'')=i.scope_id
 AND ((p.workspace_id IS NULL AND p.owner_id=i.user_id)
 OR EXISTS(SELECT 1 FROM workspaces w WHERE w.id=p.workspace_id AND
   (w.owner_id=i.user_id OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=i.user_id AND m.role='editor')))))`;
const access = `((i.kind='poll' AND ${eventPermission("polls")})
 OR (i.kind='series' AND ${eventPermission("series")})
 OR (i.kind='booking' AND EXISTS(SELECT 1 FROM bookings b WHERE b.id=i.subject_id AND b.owner_id=i.user_id))
 OR (i.kind='workspace' AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=i.subject_id AND
 (w.owner_id=i.user_id OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=i.user_id)))))`;
const title = `CASE i.kind WHEN 'poll' THEN (SELECT title FROM polls WHERE id=i.subject_id)
 WHEN 'series' THEN (SELECT title FROM series WHERE id=i.subject_id)
 WHEN 'booking' THEN (SELECT title FROM bookings WHERE id=i.subject_id)
 WHEN 'workspace' THEN (SELECT name FROM workspaces WHERE id=i.subject_id) END`;
const prefix = {
  poll: "/p/",
  series: "/s/",
  booking: "/booking/",
  workspace: "/workspaces/",
};
const view = (x) => ({
  id: x.id,
  kind: x.kind,
  action: x.action,
  subject: x.subject_id,
  title: x.title,
  createdAt: new Date(x.created_at * 1000).toISOString(),
  read: x.read_at !== null,
  href: prefix[x.kind] + x.subject_id,
});

export async function exportInbox(db, userId) {
  const result = await q(
    db,
    `SELECT i.id,i.kind,i.subject_id,i.action,i.created_at,i.read_at,${title} AS title
  FROM inbox_items i WHERE i.user_id=? AND i.created_at>=? AND ${access} ORDER BY i.id DESC LIMIT 1000`,
    userId,
    now() - retention,
  ).all();
  return rows(result).map(view);
}
export async function inbox(req, env, ctx) {
  const u = new URL(req.url),
    p = u.pathname,
    m = req.method,
    db = env.DB,
    id = ctx.user?.id;
  if (p !== "/api/inbox" && !p.startsWith("/api/inbox/")) return null;
  if (!id) fail(401, "请先登录。", "authentication_required");
  const cutoff = now() - retention;
  if (p === "/api/inbox" && m === "GET") {
    const limit = integer(u.searchParams.get("limit"), 50, 100),
      before = integer(
        u.searchParams.get("before"),
        Number.MAX_SAFE_INTEGER,
        Number.MAX_SAFE_INTEGER,
      );
    const viewMode = u.searchParams.get("view") ?? "all";
    if (viewMode !== "all" && viewMode !== "unread")
      fail(400, "查询范围不正确。", "invalid_page");
    const unreadOnly = viewMode === "unread" ? " AND i.read_at IS NULL" : "";
    const [items, count] = await db.batch([
      q(
        db,
        `SELECT i.id,i.kind,i.subject_id,i.action,i.created_at,i.read_at,${title} AS title
       FROM inbox_items i WHERE i.user_id=? AND i.id<? AND i.created_at>=?${unreadOnly} AND ${access}
       ORDER BY i.id DESC LIMIT ?`,
        id,
        before,
        cutoff,
        limit + 1,
      ),
      q(
        db,
        `SELECT count(*) AS n,
        EXISTS(SELECT 1 FROM inbox_items WHERE user_id=? AND created_at<?) AS expired
        FROM inbox_items i WHERE i.user_id=? AND i.created_at>=? AND i.read_at IS NULL AND ${access}`,
        id,
        cutoff,
        id,
        cutoff,
      ),
    ]);
    const summary = rows(count)[0];
    // Expired rows are never visible, even if physical cleanup must wait.
    // Ordinarily the indexed check above avoids a write altogether.
    if (summary?.expired) {
      const cleanup = q(db, "DELETE FROM inbox_items WHERE user_id=? AND created_at<?", id, cutoff);
      if (cleanup.tryRun) await cleanup.tryRun();
      else if (ctx.execCtx?.waitUntil) ctx.execCtx.waitUntil(cleanup.run());
      else await cleanup.run();
    }
    const list = rows(items),
      shown = list.slice(0, limit);
    return json({
      items: shown.map(view),
      unreadCount: Number(summary?.n ?? 0),
      nextCursor: list.length > limit ? shown.at(-1).id : null,
    });
  }
  if (p === "/api/inbox/read-all" && m === "PUT") {
    await q(
      db,
      `UPDATE inbox_items AS i SET read_at=? WHERE i.user_id=? AND i.created_at>=? AND i.read_at IS NULL AND ${access}`,
      now(),
      id,
      cutoff,
    ).run();
    return json({ ok: true });
  }
  const item = /^\/api\/inbox\/(\d{1,16})\/(read|unread)$/.exec(p);
  if (item && m === "PUT") {
    const n = integer(item[1], null, Number.MAX_SAFE_INTEGER);
    const r = await q(
      db,
      `UPDATE inbox_items AS i SET read_at=${item[2] === "read" ? "COALESCE(read_at,?)" : "?"} WHERE i.id=? AND i.user_id=? AND i.created_at>=? AND ${access}`,
      item[2] === "read" ? now() : null,
      n,
      id,
      cutoff,
    ).run();
    if (!r.meta?.changes) missing();
    return json({ ok: true });
  }
  fail(405, "不支持此操作。", "method_not_allowed");
}

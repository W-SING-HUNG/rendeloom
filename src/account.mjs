import { json, fail, readJSON } from "./http.mjs";
import {
  nameInput,
  passwordInput,
  checkPassword,
  principalToken,
  tokenCookie,
  throttle,
  secureMutation,
} from "./auth.mjs";
import { canManageSQL, canViewSQL } from "./workspaces.mjs";
import { exportInbox } from "./inbox.mjs";

const now = () => Math.floor(Date.now() / 1000);
const time = (s) => new Date(s * 1000).toISOString();
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const all = (r) => r.results ?? [];
const sessions = (db, user, token) =>
  stmt(
    db,
    `SELECT s.session_id AS id,s.created_at,s.last_seen_at,s.expires_at,s.token_hash=? AS current
 FROM auth_sessions s JOIN users u ON u.id=s.user_id AND u.auth_version=s.version
 WHERE s.user_id=? AND s.expires_at>? AND s.session_id IS NOT NULL ORDER BY s.last_seen_at DESC,s.session_id`,
    token,
    user,
    now(),
  );
const sessionView = (r) => ({
  id: r.id,
  createdAt: time(r.created_at),
  lastSeenAt: time(r.last_seen_at),
  expiresAt: time(r.expires_at),
  current: !!r.current,
});
// Keep only the identities emitted in appointmentTypes, not its objects or
// the booking rows. Each ordinary 32-hex ID occupies 16 bytes. Charge a
// conservative allowance per page as well as its exact retained byte length.
const typeIndexBudget = 8 * 1024 * 1024, typePageOverhead = 384;
const hexByte = Array.from({length:256}, (_, byte) => byte.toString(16).padStart(2,"0"));
export function createTypeExportIndex(budget = typeIndexBudget) {
  const pages = [], encoder = new TextEncoder(), decoder = new TextDecoder();
  let retained = 0;
  const tooLarge = () => { throw new RangeError("Appointment type history exceeds the export index capacity."); };
  return {
    append(ids) {
      if (!ids.length) return;
      if (ids.some(id => typeof id !== "string")) throw Error("Invalid appointment type identity.");
      const available = budget - retained - typePageOverhead;
      if (available < 0) tooLarge();
      const hex = ids.every(id => /^[a-f0-9]{32}$/.test(id));
      let data;
      if (hex) {
        if (ids.length * 16 > available) tooLarge();
        data = new Uint8Array(ids.length * 16);
        for (let i=0; i<ids.length; i++)
          for (let j=0; j<16; j++) data[i*16+j] = parseInt(ids[i].slice(j*2,j*2+2),16);
      } else {
        // Preserve historical text IDs exactly, including non-ASCII and
        // delimiters. Encode only this page, not an accumulating text list.
        if (ids.reduce((size, id) => size + id.length, 0) > available) tooLarge();
        const text = JSON.stringify(ids);
        if (text.length > available) tooLarge();
        const buffer = new Uint8Array(Math.min(available,text.length*3));
        const result = encoder.encodeInto(text,buffer);
        if (result.read !== text.length) tooLarge();
        data = buffer.slice(0,result.written);
      }
      pages.push({hex,data});
      retained += data.byteLength + typePageOverhead;
    },
    *takePages() {
      for (let i=0; i<pages.length; i++) {
        const {hex,data} = pages[i];
        pages[i] = null;
        retained -= data.byteLength + typePageOverhead;
        if (!hex) { yield JSON.parse(decoder.decode(data)); continue; }
        const ids = [];
        for (let start=0; start<data.length; start+=16) {
          let id = "";
          for (let j=start; j<start+16; j++) id += hexByte[data[j]];
          ids.push(id);
        }
        yield ids;
      }
      pages.length = 0;
    },
    clear() { pages.length = 0; retained = 0; },
  };
}

// Enumerate large appointment histories in bounded keyset pages while emitting
// a single JSON document. On a read failure, the response cannot parse as
// successful JSON and the client can retry.
function exportResponse(db, id, header) {
  const enc = new TextEncoder(),
    limit = 128;
  async function* document() {
    const typeIndex = createTypeExportIndex();
    try {
      yield JSON.stringify(header).slice(0, -1) + ',"appointmentTypes":[';
      let cursor = "",
        comma = false;
      for (;;) {
        const page = all(
          await stmt(
            db,
            "SELECT id,title,description,location,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,active,archived,created_at FROM appointment_types WHERE owner_id=? AND id>? ORDER BY id LIMIT ?",
            id,
            cursor,
            limit,
          ).all(),
        );
        if (!page.length) break;
        typeIndex.append(page.map(type => type.id));
        yield (comma ? "," : "") + page.map((x) => JSON.stringify(x)).join(",");
        comma = true;
        cursor = page.at(-1).id;
        if (page.length < limit) break;
      }
      yield '],"appointments":[';
      // Each booking retains its type and private receipt digest when rescheduled,
      // cancelled or anonymized. Use the existing unique (type_id,key_hash) index
      // instead of a mutable meeting time, and never serialize the private cursor.
      comma = false;
      const columns = "id,type_id,title,description,location,timezone,start_ms,end_ms,status,sequence,created_at,cancelled_at,updated_at,initial_start_ms,anonymized_at,key_hash";
      // Only visit types actually included above, even if a new link and its
      // bookings are created while a slow client is reading the export.
      for (const types of typeIndex.takePages()) {
        // Bound both the number of queries in a round and their result size.
        // Each batch fetches at most eight 128-row pages, even for archived types.
        for (let i = 0; i < types.length; i += 8) {
          let pending = types.slice(i, i+8).map(type => ({ id: type, cursor: null }));
          while (pending.length) {
            const pages = await db.batch(pending.map(({id: type, cursor}) =>
              cursor === null
                ? stmt(db, `SELECT ${columns} FROM bookings WHERE type_id=? AND owner_id=? ORDER BY key_hash LIMIT ?`, type, id, limit)
                : stmt(db, `SELECT ${columns} FROM bookings WHERE type_id=? AND owner_id=? AND key_hash>? ORDER BY key_hash LIMIT ?`, type, id, cursor, limit)
            ));
            const next = [];
            for (let j = 0; j < pages.length; j++) {
              const page = all(pages[j]);
              if (!page.length) continue;
              yield (comma ? "," : "") + page.map(({key_hash, ...item}) => JSON.stringify(item)).join(",");
              comma = true;
              if (page.length === limit) next.push({ id: pending[j].id, cursor: page.at(-1).key_hash });
            }
            pending = next;
          }
        }
      }
      yield "]}";
    } finally {
      typeIndex.clear();
    }
  }
  const iterator = document();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const item = await iterator.next();
        if (item.done) controller.close();
        else controller.enqueue(enc.encode(item.value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}
function eventView(r, series = false) {
  const data = {
    id: r.id,
    title: r.title,
    description: r.description,
    location: r.location,
    timezone: r.timezone,
    duration: r.duration,
    createdAt: r.created_at,
    workspaceId: r.workspace_id,
    status: r.status,
    slots: JSON.parse(r.slots),
    candidateRevision: Number(r.candidate_revision),
    ...(r.withdrawn_slots!==null?{withdrawnSlots:JSON.parse(r.withdrawn_slots)}:{}),
    replyDeadline: r.reply_deadline,
    repliesPaused: !!r.replies_paused,
    archived: !!r.archived,
  };
  if (series)
    Object.assign(data, {
      sessionCount: r.session_count,
      finalSlots: r.final_slots ? JSON.parse(r.final_slots) : null,
      finalizedAt: r.finalized_at,
    });
  else
    Object.assign(data, {
      finalSlotId: r.final_slot_id,
      finalizedAt: r.finalized_at,
    });
  return data;
}

export async function account(req, env, ctx) {
  const p = new URL(req.url).pathname,
    m = req.method,
    db = env.DB;
  if (!p.startsWith("/api/account/")) return null;
  if (!ctx.user) fail(401, "请先登录。", "authentication_required");
  const { id } = ctx.user;
  if (m !== "GET") secureMutation(req);
  if (p === "/api/account/profile") {
    if (m === "GET") return json({ user: ctx.user });
    if (m === "PUT") {
      const data = await readJSON(req),
        name = nameInput(data.name);
      await stmt(db, "UPDATE users SET name=? WHERE id=?", name, id).run();
      return json({ user: { ...ctx.user, name } });
    }
  }
  if (p === "/api/account/sessions" && m === "GET") {
    return json({
      sessions: all(
        await sessions(db, id, await principalToken(req)).all(),
      ).map(sessionView),
    });
  }
  if(p==='/api/account/sessions/others'&&m==='DELETE'){
    const data=await readJSON(req);
    await throttle(req,env,'sessions-others',id,900,30,6);
    const u=await stmt(db,'SELECT * FROM users WHERE id=?',id).first();
    if(!await checkPassword(u,passwordInput(data.password,false)))fail(401,'当前密码不正确。','invalid_credentials');
    const token=await principalToken(req),t=now();
    // Recheck the current session and credential version in the guarded write.
    const result=await stmt(db,`DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>? AND version=? AND expires_at>?
      AND EXISTS(SELECT 1 FROM users u JOIN auth_sessions current ON current.user_id=u.id AND current.version=u.auth_version
        WHERE u.id=? AND u.auth_version=? AND u.password_hash=? AND current.token_hash=? AND current.expires_at>?)`,
      id,token,u.auth_version,t,id,u.auth_version,u.password_hash,token,t).run();
    return json({ok:true,revoked:Number(result.meta?.changes??0)});
  }
  const target = /^\/api\/account\/sessions\/([a-f0-9]{32})$/.exec(p);
  if (target && m === "DELETE") {
    const token = await principalToken(req),
      row = await stmt(
        db,
        "SELECT token_hash FROM auth_sessions WHERE session_id=? AND user_id=?",
        target[1],
        id,
      ).first();
    // Session handles are not authentication credentials; they are scoped to the caller's account.
    if (!row) fail(404, "找不到这个登录会话。", "session_not_found");
    await stmt(
      db,
      "DELETE FROM auth_sessions WHERE session_id=? AND user_id=?",
      target[1],
      id,
    ).run();
    return json(
      { ok: true },
      200,
      // Revoking the request's current session already invalidates its token.
      // Leave any newer browser cookie untouched if this response arrives late.
      !ctx.modernContext && row.token_hash === token ? { "Set-Cookie": tokenCookie(req, "", 0) } : {},
    );
  }
  if (p === "/api/account/export" && m === "POST") {
    const body = await readJSON(req);
    await throttle(req, env, "export", id, 900, 30, 6);
    const u = await stmt(db, "SELECT * FROM users WHERE id=?", id).first();
    if (!(await checkPassword(u, passwordInput(body.password, false))))
      fail(401, "当前密码不正确。", "invalid_credentials");
    const [owned, series, spaces, sessionRows, availability, busy, subscription] =
      await db.batch([
        stmt(
          db,
          `SELECT id,title,description,location,timezone,duration,created_at,workspace_id,status,slots,candidate_revision,CASE WHEN ${canManageSQL("polls")} THEN withdrawn_slots ELSE NULL END AS withdrawn_slots,final_slot_id,finalized_at,reply_deadline,replies_paused,archived FROM polls WHERE owner_id=? AND ${canViewSQL("polls")} ORDER BY created_at,id`,
          id,
          id,
          id,
          id,
          id,
        ),
        stmt(
          db,
          `SELECT id,title,description,location,timezone,duration,created_at,workspace_id,status,slots,candidate_revision,CASE WHEN ${canManageSQL("series")} THEN withdrawn_slots ELSE NULL END AS withdrawn_slots,session_count,final_slots,finalized_at,reply_deadline,replies_paused,archived FROM series WHERE owner_id=? AND ${canViewSQL("series")} ORDER BY created_at,id`,
          id,
          id,
          id,
          id,
          id,
        ),
        stmt(
          db,
          `SELECT w.id,w.name,w.created_at,CASE WHEN w.owner_id=? THEN 'owner' ELSE m.role END AS role,m.joined_at FROM workspaces w LEFT JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=? WHERE w.owner_id=? OR m.user_id IS NOT NULL`,
          id,
          id,
          id,
        ),
        sessions(db, id, await principalToken(req)),
        stmt(
          db,
          "SELECT timezone,weekly,exceptions FROM availability_profiles WHERE owner_id=?",
          id,
        ),
        stmt(
          db,
          "SELECT id,title,timezone,start_ms,end_ms,repeat_weeks,repeat_count,created_at,updated_at FROM busy_blocks WHERE owner_id=? ORDER BY start_ms,id",
          id,
        ),
        stmt(db,"SELECT mode,horizon_days,locale,created_at,updated_at FROM calendar_subscriptions WHERE owner_id=?",id),
      ]);
    const a = all(availability)[0],sub=all(subscription)[0],
      updates = await exportInbox(db, id);
    return exportResponse(db, id, {
      exportedAt: new Date().toISOString(),
      profile: {
        id: u.id,
        name: u.name,
        email: u.email,
        createdAt: time(u.created_at),
      },
      polls: all(owned).map((r) => eventView(r)),
      series: all(series).map((r) => eventView(r, true)),
      workspaces: all(spaces).map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        createdAt: time(r.created_at),
        joinedAt: r.joined_at == null ? null : time(r.joined_at),
      })),
      sessions: all(sessionRows).map(sessionView),
      availability: a
        ? {
            timezone: a.timezone,
            weekly: JSON.parse(a.weekly),
            exceptions: JSON.parse(a.exceptions),
          }
        : null,
      busyBlocks: all(busy),
      calendarSubscription: sub ? {mode:sub.mode,horizonDays:sub.horizon_days,locale:sub.locale,createdAt:sub.created_at,updatedAt:sub.updated_at} : null,
      updates,
    });
  }
  fail(405, "不支持此操作。", "method_not_allowed");
}

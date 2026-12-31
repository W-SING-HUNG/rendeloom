import { json, fail, readJSON, randomId } from "./http.mjs";
import { rateLimit, clientNetwork } from "./rate-limit.mjs";

const now = () => Math.floor(Date.now() / 1000);
const time = (s) => new Date(s * 1000).toISOString();
const q = (db, sql, ...args) => db.prepare(sql).bind(...args);
const rows = (r) => r.results ?? [];
const changed = (r) => !!r?.meta?.changes;
const tokenHash = async (t) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode("workspace-invite:" + t),
      ),
    ),
    (x) => x.toString(16).padStart(2, "0"),
  ).join("");
const ownerCap = 20,
  memberCap = 100,
  membershipCap = 50,
  inviteCap = 50,
  inviteTTL = 7 * 86400;
const notFound = () => fail(404, "找不到此团队空间。", "workspace_not_found");
const signIn = () => fail(401, "请先登录。", "authentication_required");
const forbidden = () =>
  fail(403, "需要团队空间所有者权限。", "workspace_forbidden");
const tokenFormat = (t) => typeof t === "string" && /^[a-f0-9]{64}$/.test(t);
function name(v) {
  const s = typeof v === "string" ? v.trim().normalize("NFC") : "";
  if (
    !s ||
    !s.isWellFormed() ||
    [...s].length > 80 ||
    /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(s)
  )
    fail(400, "团队名称需为 1 至 80 个可显示字符。", "invalid_workspace_name");
  return s;
}
function role(v) {
  if (v !== "editor" && v !== "viewer")
    fail(400, "请选择编辑者或查看者。", "invalid_role");
  return v;
}
function summary(r) {
  return {
    id: r.id,
    name: r.name,
    role: r.role,
    createdAt: time(r.created_at),
  };
}
function invitation(r) {
  return {
    id: r.id,
    role: r.role,
    createdAt: time(r.created_at),
    expiresAt: time(r.expires_at),
  };
}
const roleSQL =
  "CASE WHEN w.owner_id=? THEN 'owner' ELSE (SELECT m.role FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=?) END";
export async function workspaceAccess(db, id, userId) {
  if (!userId) return null;
  const r = await q(
    db,
    `SELECT w.id,w.name,w.created_at,w.owner_id,${roleSQL} AS role FROM workspaces w WHERE w.id=?`,
    userId,
    userId,
    id,
  ).first();
  return r?.role ? { ...summary(r), ownerId: r.owner_id } : null;
}
function accessPredicate(alias, edit) {
  if (!["polls", "series"].includes(alias))
    throw new Error("Unsupported access alias");
  return `((${alias}.workspace_id IS NULL AND ${alias}.owner_id=?)
 OR EXISTS (SELECT 1 FROM workspaces w CROSS JOIN (SELECT ? AS uid) actor
 LEFT JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=actor.uid
 WHERE w.id=${alias}.workspace_id AND (w.owner_id=actor.uid OR m.role ${edit ? "='editor'" : "IN ('editor','viewer')"})))`;
}
export function canViewSQL(alias) {
  return accessPredicate(alias, false);
}
export function canManageSQL(alias) {
  return accessPredicate(alias, true);
}
const ownerGuard =
  "EXISTS (SELECT 1 FROM workspaces WHERE id=? AND owner_id=?)";
async function throttle(req, env, user, scope, max = 30) {
  await rateLimit(env, [
    {
      scope: "workspace:" + scope + ":network",
      identity: clientNetwork(req, env),
      window: 3600,
      max: max * 6,
    },
    ...(user
      ? [
          {
            scope: "workspace:" + scope + ":account",
            identity: user,
            window: 3600,
            max,
          },
        ]
      : []),
  ]);
}

export async function workspaces(req, env, ctx) {
  const path = new URL(req.url).pathname,
    method = req.method,
    db = env.DB,
    viewer = ctx.user?.id;
  if (path !== "/api/workspaces" && !path.startsWith("/api/workspaces/"))
    return null;
  const preview = /^\/api\/workspaces\/invitation\/([a-f0-9]{64})$/.exec(path);
  if (preview && method === "GET") {
    const hash = await tokenHash(preview[1]);
    const inv = await q(
      db,
      `SELECT w.name AS workspaceName,i.role,i.expires_at FROM workspace_invites i JOIN workspaces w ON w.id=i.workspace_id WHERE i.token_hash=? AND i.expires_at>? AND i.claim_nonce IS NULL`,
      hash,
      now(),
    ).first();
    if (!inv) fail(404, "邀请已失效或已被使用。", "invitation_unavailable");
    return json({
      workspaceName: inv.workspaceName,
      role: inv.role,
      expiresAt: time(inv.expires_at),
    });
  }
  if (!viewer) signIn();
  if (path === "/api/workspaces") {
    if (method === "GET") {
      const list = rows(
        await q(
          db,
          `SELECT w.id,w.name,w.created_at,${roleSQL} AS role FROM workspaces w WHERE w.owner_id=? OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=?) ORDER BY w.created_at DESC,w.id`,
          viewer,
          viewer,
          viewer,
          viewer,
        ).all(),
      );
      return json({ workspaces: list.map(summary) });
    }
    if (method === "POST") {
      const data = await readJSON(req),
        n = name(data.name),
        id = randomId(16),
        created = now();
      await throttle(req, env, viewer, "create", 20);
      const r = await q(
        db,
        "INSERT INTO workspaces(id,owner_id,name,created_at) SELECT ?,?,?,? WHERE (SELECT count(*) FROM workspaces WHERE owner_id=?)<?",
        id,
        viewer,
        n,
        created,
        viewer,
        ownerCap,
      ).run();
      if (!changed(r)) fail(409, "团队空间数量已达上限。", "workspace_limit");
      return json(
        { workspace: { id, name: n, role: "owner", createdAt: time(created) } },
        201,
      );
    }
    fail(405, "不支持此操作。", "method_not_allowed");
  }
  if (path === "/api/workspaces/accept" && method === "POST") {
    const data = await readJSON(req);
    if (!tokenFormat(data.token))
      fail(400, "邀请链接格式不正确。", "invalid_invite");
    await throttle(req, env, viewer, "accept", 30);
    const hash = await tokenHash(data.token),
      nonce = randomId(16),
      t = now();
    const prior = await q(
      db,
      `SELECT i.workspace_id,w.owner_id FROM workspace_invites i JOIN workspaces w ON w.id=i.workspace_id WHERE i.token_hash=? AND i.expires_at>? AND i.claim_nonce IS NULL`,
      hash,
      t,
    ).first();
    if (!prior) fail(404, "邀请已失效或已被使用。", "invitation_unavailable");
    if (await workspaceAccess(db, prior.workspace_id, viewer))
      fail(409, "你已加入此团队。", "already_member");
    // The claim, new membership, and one-time invite consumption share one transaction.
    const result = await db.batch([
      q(
        db,
        `UPDATE workspace_invites SET claim_nonce=? WHERE token_hash=? AND expires_at>? AND claim_nonce IS NULL
       AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=workspace_invites.workspace_id AND w.owner_id<>?)
       AND NOT EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=workspace_invites.workspace_id AND m.user_id=?)
       AND (SELECT count(*) FROM workspace_members m WHERE m.workspace_id=workspace_invites.workspace_id)<?
       AND (SELECT count(*) FROM workspace_members WHERE user_id=?)<?`,
        nonce,
        hash,
        t,
        viewer,
        viewer,
        memberCap - 1,
        viewer,
        membershipCap,
      ),
      q(
        db,
        "INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) SELECT workspace_id,?,role,? FROM workspace_invites WHERE token_hash=? AND claim_nonce=?",
        viewer,
        t,
        hash,
        nonce,
      ),
      q(
        db,
        "DELETE FROM workspace_invites WHERE token_hash=? AND claim_nonce=?",
        hash,
        nonce,
      ),
    ]);
    if (!changed(result[0]))
      fail(409, "邀请已失效，或团队人数已达上限。", "invitation_unavailable");
    const w = await workspaceAccess(db, prior.workspace_id, viewer);
    if (!w) notFound();
    const { ownerId, ...workspace } = w;
    return json({ workspace }, 201);
  }
  const match =
    /^\/api\/workspaces\/([a-f0-9]{32})(?:\/(invites|members)(?:\/([a-f0-9]{32}))?)?$/.exec(
      path,
    );
  if (!match) notFound();
  const [, id, section, item] = match;
  const access = await workspaceAccess(db, id, viewer);
  if (!access) notFound();
  const { ownerId, ...workspace } = access;
  if (!section && method === "GET") {
    // Queries include the same membership condition, so a concurrent removal never reads the former team roster.
    const [members, outstanding] = await db.batch([
      q(
        db,
        `SELECT u.id,u.name,r.role FROM (
       SELECT owner_id AS user_id,'owner' AS role FROM workspaces WHERE id=?
       UNION ALL SELECT user_id,role FROM workspace_members WHERE workspace_id=?
      ) r JOIN users u ON u.id=r.user_id
      WHERE EXISTS(SELECT 1 FROM workspaces w WHERE w.id=? AND (w.owner_id=? OR EXISTS(SELECT 1 FROM workspace_members actor WHERE actor.workspace_id=w.id AND actor.user_id=?)))
      ORDER BY CASE WHEN r.role='owner' THEN 0 ELSE 1 END,u.name,u.id`,
        id,
        id,
        id,
        viewer,
        viewer,
      ),
      q(
        db,
        `SELECT i.id,i.role,i.created_at,i.expires_at FROM workspace_invites i JOIN workspaces w ON w.id=i.workspace_id WHERE i.workspace_id=? AND w.owner_id=? AND i.expires_at>? AND i.claim_nonce IS NULL ORDER BY i.created_at DESC,i.id`,
        id,
        viewer,
        now(),
      ),
    ]);
    const roster = rows(members);
    if (!roster.length) notFound();
    return json({
      workspace: {
        ...workspace,
        ownerName: roster.find((r) => r.role === "owner")?.name ?? "",
      },
      members: roster,
      ...(access.role === "owner"
        ? { invites: rows(outstanding).map(invitation) }
        : {}),
    });
  }
  if (
    section === "members" &&
    item &&
    method === "DELETE" &&
    item === viewer &&
    access.role !== "owner"
  ) {
    await q(
      db,
      "DELETE FROM workspace_members WHERE workspace_id=? AND user_id=?",
      id,
      viewer,
    ).run();
    return json({ ok: true });
  }
  if (access.role !== "owner") forbidden();
  if (!section && method === "PUT") {
    const data = await readJSON(req),
      r = await q(
        db,
        "UPDATE workspaces SET name=? WHERE id=? AND owner_id=?",
        name(data.name),
        id,
        viewer,
      ).run();
    if (!changed(r)) notFound();
    return json({ ok: true });
  }
  if (!section && method === "DELETE") {
    const r = await q(
      db,
      "DELETE FROM workspaces WHERE id=? AND owner_id=?",
      id,
      viewer,
    ).run();
    if (!changed(r)) notFound();
    return json({ ok: true });
  }
  if (section === "invites" && !item && method === "POST") {
    const body = await readJSON(req),
      permission = role(body.role),
      token = randomId(32),
      hash = await tokenHash(token),
      iid = randomId(16),
      created = now(),
      expires = created + inviteTTL;
    await throttle(req, env, viewer, "invite", 30);
    const result = await db.batch([
      q(
        db,
        "DELETE FROM workspace_invites WHERE workspace_id=? AND expires_at<=? AND " +
          ownerGuard,
        id,
        created,
        id,
        viewer,
      ),
      q(
        db,
        `INSERT INTO workspace_invites(id,workspace_id,token_hash,role,expires_at,created_at) SELECT ?,?,?,?,?,? WHERE ${ownerGuard} AND (SELECT count(*) FROM workspace_invites WHERE workspace_id=? AND expires_at>?)<?`,
        iid,
        id,
        hash,
        permission,
        expires,
        created,
        id,
        viewer,
        id,
        created,
        inviteCap,
      ),
    ]);
    if (!changed(result[1]))
      fail(409, "未使用的邀请数量已达上限。", "invite_limit");
    return json(
      {
        invitation: {
          id: iid,
          role: permission,
          expiresAt: time(expires),
          createdAt: time(created),
        },
        token,
      },
      201,
    );
  }
  if (section === "invites" && item && method === "DELETE") {
    await q(
      db,
      "DELETE FROM workspace_invites WHERE workspace_id=? AND id=? AND " +
        ownerGuard,
      id,
      item,
      id,
      viewer,
    ).run();
    return json({ ok: true });
  }
  if (section === "members" && item && item === ownerId)
    fail(409, "团队所有者不可移除或更改权限。", "owner_immutable");
  if (section === "members" && item && method === "PUT") {
    const data = await readJSON(req),
      next = role(data.role),
      expected = data.expectedRole === undefined ? null : role(data.expectedRole),
      r = await q(
        db,
        "UPDATE workspace_members SET role=? WHERE workspace_id=? AND user_id=? AND " +
          ownerGuard + (expected ? " AND role=?" : ""),
        next,
        id,
        item,
        id,
        viewer,
        ...(expected ? [expected] : []),
      ).run();
    if (!changed(r)) {
      // Older clients can still submit a role directly. A client that shows
      // and confirms the previous role may additionally require that it has
      // not changed at the actual update, under the same owner guard.
      if (expected && await q(db,
        "SELECT role FROM workspace_members WHERE workspace_id=? AND user_id=? AND " + ownerGuard,
        id,item,id,viewer).first())
        fail(409,"成员角色已变化，请核对后重新操作。","member_role_conflict");
      fail(404, "找不到该成员。", "member_not_found");
    }
    return json({ ok: true });
  }
  if (section === "members" && item && method === "DELETE") {
    await q(
      db,
      "DELETE FROM workspace_members WHERE workspace_id=? AND user_id=? AND " +
        ownerGuard,
      id,
      item,
      id,
      viewer,
    ).run();
    return json({ ok: true });
  }
  fail(405, "不支持此操作。", "method_not_allowed");
}

import { fail, readJSON, json } from "./http.mjs";

// A personal event belongs only to its creator. Once shared, workspace roles
// replace personal ownership for editing. Membership is checked again by SQL.
export function eventPermission(alias, edit = true) {
  if (!["polls", "series", "p", "s"].includes(alias))
    throw new Error("Invalid event table alias");
  const members = edit ? "AND m.role='editor'" : "";
  return `((${alias}.workspace_id IS NULL AND ${alias}.owner_id=?) OR
    EXISTS (SELECT 1 FROM workspaces w WHERE w.id=${alias}.workspace_id AND
      (w.owner_id=? OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=? ${members}))))`;
}
// For collection reads start with the account's indexed ownership and membership
// lists. IN deduplicates a team if its owner also has a membership record.
export const visibleWorkspaceIds = `SELECT w.id FROM workspaces w WHERE w.owner_id=?
  UNION ALL SELECT m.workspace_id FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id
  WHERE m.user_id=?`;

// Personal events and workspace events are disjoint. A creator who leaves
// a team must not see its events through the personal ownership branch.
// For personal events, use the owner index rather than probing all NULL team
// keys across accounts. SQLite’s unary + excludes only that index term;
// the IS NULL check still filters exactly the same rows.
export function visibleEventList(alias) {
  if (alias !== "p" && alias !== "s") throw new Error("Invalid list alias");
  return `((${alias}.owner_id=? AND +${alias}.workspace_id IS NULL)
    OR ${alias}.workspace_id IN (${visibleWorkspaceIds}))`;
}
export const accessArgs = (user) => [user.id, user.id, user.id];
// New planning forms bind writes to the account that opened the form. This
// guards a shared browser whose session changes in another tab; it never
// grants access to the account specified by the caller.
export function assertExpectedAccount(data,user){
  if(!Object.hasOwn(data,"expectedAccount"))return;
  if(typeof data.expectedAccount!=="string"||!/^[a-f0-9]{32}$/.test(data.expectedAccount))
    fail(400,"当前账号标识不正确。","invalid_expected_account");
  if(!user||data.expectedAccount!==user.id)
    fail(409,"当前登录账号已改变，请刷新页面。","calendar_account_changed");
}
export async function eventAccess(db, event, user) {
  if (!user) return { manage: false, view: false, workspace: null };
  if (!event.workspace_id)
    return {
      manage: event.owner_id === user.id,
      view: event.owner_id === user.id,
      workspace: null,
    };
  const row = await db
    .prepare(
      `SELECT w.id,w.name,CASE WHEN w.owner_id=? THEN 'owner' ELSE m.role END AS role
    FROM workspaces w LEFT JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=?
    WHERE w.id=? AND (w.owner_id=? OR m.user_id IS NOT NULL)`,
    )
    .bind(user.id, user.id, event.workspace_id, user.id)
    .first();
  return {
    manage: row?.role === "owner" || row?.role === "editor",
    view: !!row,
    workspace: row || null,
  };
}
export function assertManage(access, user) {
  if (!user) fail(401, "请先登录");
  if (!access.manage) fail(403, "你没有管理此活动的权限。");
}
export function workspaceField(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{16,64}$/.test(value))
    fail(400, "请选择有效工作区。");
  return value;
}
export async function assertDestination(db, id, user) {
  if (!id) return;
  const row = await db
    .prepare(
      `SELECT w.id FROM workspaces w WHERE w.id=? AND
    (w.owner_id=? OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=? AND m.role='editor'))`,
    )
    .bind(id, user.id, user.id)
    .first();
  if (!row) fail(403, "你没有向此工作区添加活动的权限。");
}
export const destinationPermission = `(? IS NULL OR EXISTS(SELECT 1 FROM workspaces w WHERE w.id=? AND
 (w.owner_id=? OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=? AND m.role='editor'))))`;
export const destinationArgs = (id, user) => [id, id, user.id, user.id];
export async function moveEvent(db, table, event, access, user, req) {
  assertManage(access, user);
  // Only the original creator can take the activity back to personal space or
  // reassign it to a different workspace. An exited creator lacks manage access.
  if (event.owner_id !== user.id) fail(403, "只有原创建者可以移动活动。");
  const { workspaceId } = await readJSON(req),
    next = workspaceField(workspaceId);
  await assertDestination(db, next, user);
  const r = await db
    .prepare(
      `UPDATE ${table} SET workspace_id=? WHERE id=? AND owner_id=? AND
    workspace_id IS ? AND ${eventPermission(table)} AND ${destinationPermission}`,
    )
    .bind(
      next,
      event.id,
      user.id,
      event.workspace_id,
      ...accessArgs(user),
      ...destinationArgs(next, user),
    )
    .run();
  if (!Number(r.meta?.changes))
    fail(409, "工作区权限或活动归属刚刚改变，请刷新后再试。");
  return json({ ok: true });
}

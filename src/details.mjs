import { readJSON, json, fail } from "./http.mjs";
import { field } from "./polls.mjs";
import {
  eventAccess,
  eventPermission,
  accessArgs,
  assertManage,
} from "./event-access.mjs";

function fields(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail(400, "请填写完整的活动信息。");
  for (const k of ["title", "description", "location"])
    if (typeof input[k] !== "string") fail(400, "请填写完整的活动信息。");
  return {
    title: field(input.title, { label: "活动名称", max: 120, required: true }),
    description: field(input.description, {
      label: "活动说明",
      max: 1000,
      multiline: true,
    }),
    location: field(input.location, { label: "地点", max: 180 }),
  };
}
const same = (l, r) =>
  l.title === r.title &&
  l.description === r.description &&
  l.location === r.location;
export async function details(req, env, ctx) {
  const match = /^\/api\/polls\/([\w-]{16,64})\/details$/.exec(
    new URL(req.url).pathname,
  );
  if (!match) return null;
  if (req.method !== "PUT") fail(405, "不支持此操作。");
  if (!ctx.user) fail(401, "请先登录。");
  const id = match[1],
    db = env.DB;
  const lookup = () =>
    db
      .prepare(
        "SELECT owner_id,workspace_id,title,description,location FROM polls WHERE id=?",
      )
      .bind(id)
      .first();
  const check = async (p) => {
    if (!p) fail(404, "找不到这个活动。");
    assertManage(await eventAccess(db, p, ctx.user), ctx.user);
  };
  const p = await lookup();
  await check(p);
  const a = await readJSON(req),
    newValue = fields(a),
    previous = a.previous === undefined ? p : fields(a.previous);
  if (same(newValue, p)) return json({ ok: true, changed: false });
  if (!same(p, previous))
    fail(409, "活动信息刚刚更新，请刷新后再编辑。", "update_conflict");
  const changed = await db
    .prepare(
      `UPDATE polls SET title=?,description=?,location=?,
    sequence=sequence+CASE WHEN status='final' THEN 1 ELSE 0 END,
    finalized_at=CASE WHEN status='final' THEN ? ELSE finalized_at END
    WHERE id=? AND ${eventPermission("polls")} AND title=? AND description=? AND location=?
    RETURNING id`,
    )
    .bind(
      newValue.title,
      newValue.description,
      newValue.location,
      new Date().toISOString(),
      id,
      ...accessArgs(ctx.user),
      previous.title,
      previous.description,
      previous.location,
    )
    .first();
  if (changed) return json({ ok: true, changed: true });
  const latest = await lookup();
  await check(latest);
  if (same(newValue, latest)) return json({ ok: true, changed: false });
  fail(409, "活动信息刚刚更新，请刷新后再编辑。", "update_conflict");
}

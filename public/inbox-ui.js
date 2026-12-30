import { t as rlText, localizedValues } from "./i18n.js";
import { $, $$, put, esc, kicker, ic, accountApi, dt, toast, state } from "./ui.js";

const kinds = localizedValues(() => ({
  poll: [rlText("多人邀约", "Group poll"), "group"],
  series: [rlText("系列计划", "Series plan"), "calendar"],
  booking: [rlText("个人预约", "Personal booking"), "clock"],
  workspace: [rlText("团队空间", "Team space"), "group"],
}));
const actions = localizedValues(() => ({
  response: rlText("回应有更新", "Response updated"),
  finalized: rlText("时间已确定", "Time confirmed"),
  reopened: rlText("重新开放了征集", "Responses reopened"),
  rules_changed: rlText("回应设置有更新", "Response settings updated"),
  booked: rlText("收到新预约", "New booking"),
  cancelled: rlText("预约已取消", "Booking cancelled"),
  rescheduled: rlText("预约已改期", "Booking rescheduled"),
  member_joined: rlText("团队有新成员", "New team member"),
  role_changed: rlText("成员角色有更新", "Member role updated"),
  member_left: rlText("团队成员有变动", "Team membership changed"),
}));
const pageSize = 30;
const timestamp = (v) =>
  dt(v, undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
function row(item) {
  const [kind, icon] = kinds()[item.kind] || [
    rlText("日程", "Calendar"),
    "calendar",
  ];
  const action =
    actions()[item.action] || rlText("日程有更新", "Schedule updated");
  const title = item.title || kind,
    href = /^\/(?:p|s|booking|workspaces)\/[A-Za-z0-9_-]{16,128}$/.test(
      item.href || "",
    )
      ? item.href
      : null;
  return (
    '<li class="inbox-row ' +
    (item.read ? "is-read" : "is-unread") +
    '" data-notification="' +
    esc(item.id) +
    '"><div class="inbox-symbol" aria-hidden="true">' +
    ic(icon, 22) +
    (item.read ? "" : "<i></i>") +
    '</div><div class="inbox-copy"><div class="inbox-eyeline"><span>' +
    esc(kind) +
    "</span>" +
    (item.read
      ? ""
      : rlText(
          '<span class="inbox-new">未读</span>',
          '<span class="inbox-new">Unread</span>',
        )) +
    "</div><h3>" +
    esc(action) +
    "</h3>" +
    (href
      ? '<a class="inbox-subject" href="' +
        esc(href) +
        '">' +
        esc(title) +
        " " +
        ic("right", 16) +
        "</a>"
      : "<strong>" + esc(title) + "</strong>") +
    '<time datetime="' +
    esc(item.createdAt) +
    '">' +
    esc(timestamp(item.createdAt)) +
    "</time></div>" +
    (item.read
      ? ""
      : '<button class="btn quiet small inbox-read" type="button" data-inbox-read="' +
        esc(item.id) +
        '" aria-label="' +
        esc(
          rlText("将 ", "Mark ") +
            title +
            rlText(" 的", "  — ") +
            action +
            rlText("标为已读", " as read"),
        ) +
        rlText('">标为已读</button>', '">Mark as read</button>')) +
    "</li>"
  );
}
export async function renderInbox(valid = () => true) {
  const api = accountApi(valid);
  const userId = state.user?.id,
    alive = () => valid() && state.user?.id === userId;
  let items = [],
    nextCursor = null,
    unreadCount = null,
    working = false,
    error = "";
  const reportCount = () => {
    if (alive() && Number.isInteger(unreadCount))
      window.dispatchEvent(
        new CustomEvent("rl:inbox-updated", { detail: { unreadCount } }),
      );
  };
  const fetchPage = (cursor, limit) =>
    api(
      "/api/inbox?" +
        new URLSearchParams({
          limit: String(limit),
          ...(cursor == null ? {} : { before: String(cursor) }),
        }),
    );
  async function refresh(count = pageSize) {
    const fetched = [];
    let cursor = null,
      first = true,
      freshCount = null;
    do {
      const data = await fetchPage(
        cursor,
        Math.min(100, Math.max(1, count - fetched.length)),
      );
      if (!alive()) return;
      if (first) freshCount = data.unreadCount;
      first = false;
      fetched.push(...data.items);
      cursor = data.nextCursor;
    } while (cursor != null && fetched.length < count);
    items = fetched;
    nextCursor = cursor;
    unreadCount = freshCount;
    reportCount();
  }
  function disable() {
    if (!alive()) return;
    $("#inbox-rows")?.setAttribute("aria-busy", "true");
    $$("[data-inbox-read],#inbox-more,#inbox-refresh,#inbox-read-all").forEach(
      (b) => (b.disabled = true),
    );
  }
  function draw(focus = "") {
    if (!alive()) return;
    const countText =
      unreadCount == null
        ? rlText("未读数稍后更新", "Unread count updating")
        : unreadCount + rlText(" 条未读", " unread");
    put(
      '<section class="wrap page inbox-page"><div class="page-heading"><div>' +
        kicker(rlText("工作台更新", "Workspace updates")) +
        rlText(
          '<h1>站内通知</h1><p>查看与你的活动、团队和预约相关的变化。</p></div><div class="actions"><button type="button" class="btn quiet" id="inbox-refresh">刷新</button><button type="button" class="btn primary" id="inbox-read-all" ',
          '<h1>Notifications</h1><p>See changes to your activities, teams and bookings.</p></div><div class="actions"><button type="button" class="btn quiet" id="inbox-refresh">Refresh</button><button type="button" class="btn primary" id="inbox-read-all" ',
        ) +
        (unreadCount === 0 || unreadCount == null ? "disabled" : "") +
        ">" +
        ic("check", 17) +
        rlText(
          ' 全部标为已读</button></div></div><section class="panel inbox-panel"><div class="panel-heading"><h2>近期更新</h2><span class="inbox-count" role="status" aria-live="polite">',
          ' Mark all as read</button></div></div><section class="panel inbox-panel"><div class="panel-heading"><h2>Recent updates</h2><span class="inbox-count" role="status" aria-live="polite">',
        ) +
        esc(countText) +
        '</span></div><div id="inbox-error" role="alert" class="form-error" ' +
        (error ? "" : "hidden") +
        ">" +
        esc(error) +
        '</div><div id="inbox-rows" aria-busy="false">' +
        (items.length
          ? '<ol class="inbox-list">' + items.map(row).join("") + "</ol>"
          : '<div class="empty inbox-empty"><div class="tile-icon">' +
            ic("calendar", 32) +
            rlText(
              "</div><h3>还没有更新</h3><p>你有权限的活动、团队及预约有变化时，会显示在这里。</p></div>",
              "</div><h3>No updates yet</h3><p>Changes to activities, teams and bookings you have permission to view will appear here.</p></div>",
            )) +
        "</div>" +
        (nextCursor != null
          ? rlText(
              '<div class="inbox-more-row"><button type="button" id="inbox-more" class="btn quiet">加载更多 ',
              '<div class="inbox-more-row"><button type="button" id="inbox-more" class="btn quiet">Load more ',
            ) +
            ic("down", 16) +
            "</button></div>"
          : "") +
        rlText(
          '<p class="hint inbox-footnote">活动或团队的访问权限发生变化时，只会显示你仍有权限查看的更新。</p></section></section>',
          '<p class="hint inbox-footnote">When permissions change, you will only see updates that you can still access.</p></section></section>',
        ),
      rlText("站内通知", "Notifications"),
    );
    $("#inbox-refresh").onclick = () =>
      run(() => refresh(Math.max(pageSize, items.length)), "#inbox-refresh");
    $("#inbox-read-all").onclick = () =>
      run(async () => {
        await api("/api/inbox/read-all", "PUT", {});
        items = items.map((i) => ({ ...i, read: true }));
        unreadCount = null;
        await refresh(Math.max(pageSize, items.length));
        if (alive()) toast(rlText("已标为已读", "Marked as read"));
      }, "#inbox-refresh");
    $$("[data-inbox-read]").forEach(
      (b) =>
        (b.onclick = () => {
          const id = b.dataset.inboxRead;
          return run(
            async () => {
              try {
                await api(
                  "/api/inbox/" + encodeURIComponent(id) + "/read",
                  "PUT",
                  {},
                );
              } catch (e) {
                if (e.status !== 404) throw e;
                items = items.filter((i) => String(i.id) !== id);
                unreadCount = null;
                await refresh(Math.max(pageSize, items.length));
                if (alive())
                  toast(
                    rlText(
                      "这条更新已不可查看",
                      "This update is no longer available",
                    ),
                  );
                return;
              }
              items = items.map((i) =>
                String(i.id) === id ? { ...i, read: true } : i,
              );
              unreadCount = null;
              await refresh(Math.max(pageSize, items.length));
            },
            '[data-notification="' + CSS.escape(id) + '"] .inbox-subject',
          );
        }),
    );
    $("#inbox-more")?.addEventListener("click", () =>
      run(async () => {
        if (nextCursor != null)
          await refresh(Math.min(1000, items.length + pageSize));
      }, "#inbox-more"),
    );
    if (focus)
      ($(focus) || $("#inbox-refresh"))?.focus({ preventScroll: true });
  }
  async function run(fn, focus) {
    if (working || !alive()) return;
    error = "";
    working = true;
    disable();
    try {
      await fn();
    } catch (e) {
      error =
        e.message ||
        rlText(
          "更新未能加载，请再试一次。",
          "Could not load updates. Try again.",
        );
    } finally {
      working = false;
      if (alive()) draw(focus);
    }
  }
  await refresh();
  if (alive()) draw();
}

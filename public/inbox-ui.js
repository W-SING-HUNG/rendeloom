import { focusVisible } from "./mobile-flow.js";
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
    '<button class="btn quiet small inbox-read" type="button" ' +
    (item.read ? 'data-inbox-unread="' : 'data-inbox-read="') + esc(item.id) +
    '" aria-label="' + esc(rlText("将 ", "Mark ") + title + rlText(" 的", " — ") + action +
      (item.read ? rlText("标为未读", " as unread") : rlText("标为已读", " as read"))) +
    '">' + (item.read ? rlText("标为未读", "Mark as unread") : rlText("标为已读", "Mark as read")) + "</button>" +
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
    viewMode = new URL(location.href).searchParams.get("view") === "unread" ? "unread" : "all",
    working = false,
    error = "";
  const reportCount = () => {
    if (alive() && Number.isInteger(unreadCount))
      window.dispatchEvent(
        new CustomEvent("rl:inbox-updated", { detail: { unreadCount } }),
      );
  };
  const fetchPage = (cursor, limit, view) =>
    api(
      "/api/inbox?" +
        new URLSearchParams({
          limit: String(limit),
          ...(view === "unread" ? { view } : {}),
          ...(cursor == null ? {} : { before: String(cursor) }),
        }),
    );
  async function refresh(count = pageSize, desiredView = viewMode) {
    const fetched = [];
    let cursor = null,
      first = true,
      freshCount = null;
    do {
      const data = await fetchPage(
        cursor,
        Math.min(100, Math.max(1, count - fetched.length)),
        desiredView,
      );
      if (!alive()) return;
      if (first) freshCount = data.unreadCount;
      first = false;
      fetched.push(...data.items);
      cursor = data.nextCursor;
    } while (cursor != null && fetched.length < count);
    viewMode = desiredView;
    items = fetched;
    nextCursor = cursor;
    unreadCount = freshCount;
    reportCount();
  }
  function disable() {
    if (!alive()) return;
    $("#inbox-rows")?.setAttribute("aria-busy", "true");
    $$("[data-inbox-read],[data-inbox-unread],[data-inbox-view],#inbox-more,#inbox-refresh,#inbox-read-all").forEach(
      (b) => b.setAttribute("aria-disabled", "true"),
    );
  }
  function draw(focus = "") {
    if (!alive()) return;
    const filterBar = '<div class="inbox-views" role="group" aria-label="' +
      esc(rlText("筛选通知", "Filter notifications")) + '">' +
      [["all", rlText("全部", "All")], ["unread", rlText("未读", "Unread")]].map(([v, label]) =>
        '<button type="button" class="btn small ' + (v === viewMode ? "primary" : "quiet") +
        '" data-inbox-view="' + v + '" aria-pressed="' + (v === viewMode) + '">' + label + '</button>'
      ).join("") + '</div>';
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
        '</span></div>' + filterBar + '<div id="inbox-error" role="alert" class="form-error" ' +
        (error ? "" : "hidden") +
        ">" +
        esc(error) +
        '</div><div id="inbox-rows" aria-busy="false">' +
        (items.length
          ? '<ol class="inbox-list">' + items.map(row).join("") + "</ol>"
          : (error ? "" : '<div class="list-blank"><span class="list-blank-icon" aria-hidden="true">' +
            ic("bell", 23) +
            (viewMode === "unread" ? rlText(
              "</span><div><h3>没有未读通知</h3><p>选择「全部」可查看已读通知。</p></div></div>",
              "</span><div><h3>No unread notifications</h3><p>Choose All to see updates you’ve read.</p></div></div>"
            ) : rlText(
              "</span><div><h3>还没有新动态</h3><p>有人回应邀约或更改预约时，你会在这里看到消息。</p></div></div>",
              "</span><div><h3>No updates yet</h3><p>When someone responds to a poll or changes a booking, you’ll see it here.</p></div></div>",
            )))) +
        "</div>" +
        (nextCursor != null
          ? rlText(
              '<div class="inbox-more-row"><button type="button" id="inbox-more" class="btn quiet">加载更多 ',
              '<div class="inbox-more-row"><button type="button" id="inbox-more" class="btn quiet">Load more ',
            ) +
            ic("down", 16) +
            "</button></div>"
          : "") +
        "</section></section>",
      rlText("站内通知", "Notifications"),
    );
    $("#inbox-refresh").onclick = () =>
      run(() => refresh(Math.max(pageSize, items.length)), "#inbox-refresh");
    $("#inbox-read-all").onclick = () =>
      run(async () => {
        await api("/api/inbox/read-all", "PUT", {});
        items = viewMode === "unread" ? [] : items.map((i) => ({ ...i, read: true }));
        if (viewMode === "unread") nextCursor = null;
        unreadCount = null;
        await refresh(Math.max(pageSize, items.length));
        if (alive()) toast(rlText("已标为已读", "Marked as read"));
      }, () => viewMode === "unread" ? $('[data-inbox-view="unread"]') : $("#inbox-refresh"));
    $$("[data-inbox-view]").forEach((button) => {
      const selection = button.dataset.inboxView;
      button.onclick = () => {
        if (selection === viewMode) return;
        return run(async () => {
          await refresh(pageSize, selection);
          if (!alive()) return;
          const url = new URL(location.href);
          if (selection === "unread") url.searchParams.set("view", "unread");
          else url.searchParams.delete("view");
          history.replaceState(history.state, "", url.href);
        }, () => $('[data-inbox-view="' + selection + '"]'));
      };
    });
    $$("[data-inbox-read],[data-inbox-unread]").forEach(
      (b) =>
        (b.onclick = () => {
          const markingRead = b.hasAttribute("data-inbox-read");
          const id = b.dataset.inboxRead || b.dataset.inboxUnread;
          const index = items.findIndex((item) => String(item.id) === id);
          const targetCount = Math.max(pageSize, items.length);
          return run(async () => {
            let missing = false;
            try {
              await api("/api/inbox/" + encodeURIComponent(id) + (markingRead ? "/read" : "/unread"), "PUT", {});
            } catch (e) {
              if (e.status !== 404) throw e;
              missing = true;
            }
            if (!alive()) return;
            items = missing || (markingRead && viewMode === "unread")
              ? items.filter(i => String(i.id) !== id)
              : items.map(i => String(i.id) === id ? { ...i, read: markingRead } : i);
            unreadCount = null;
            await refresh(targetCount);
            if (missing && alive()) toast(rlText("这条更新已不可查看", "This update is no longer available"));
          }, () => {
            const current = $('[data-notification="' + CSS.escape(id) + '"] .inbox-read');
            const neighbor = $$('.inbox-read')[Math.max(0, Math.min(index, items.length - 1))];
            return current || neighbor || $('[data-inbox-view="' + viewMode + '"]');
          });
        }),
    );
    $("#inbox-more")?.addEventListener("click", () => {
      const boundary = items.at(-1)?.id;
      let firstNew = null;
      return run(async () => {
        if (nextCursor == null) return;
        await refresh(Math.min(1000, items.length + pageSize));
        firstNew = items.find(item => item.id < boundary)?.id;
      }, () => (firstNew && $('[data-notification="' + firstNew + '"] .inbox-subject')) ||
        $("#inbox-more") || $('[data-inbox-view="' + viewMode + '"]'));
    });
    if (focus)
      focusVisible((typeof focus === "function" ? focus() : $(focus)) || $("#inbox-refresh"), { blockMargin: 4 });
  }
  async function run(fn, focus) {
    if (working || !alive()) return;
    error = "";
    working = true;
    const initiator = document.activeElement;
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
      if (alive()) {
        // A slow response must not pull someone away from a different control.
        const active = document.activeElement;
        if (active && active !== initiator && active !== document.body) {
          if (!active.closest(".inbox-page")) focus = "";
          else {
            const rowId = active.closest("[data-notification]")?.dataset.notification;
            if (rowId) {
              const selector = '[data-notification="' + CSS.escape(rowId) + '"] ' +
                (active.closest("a") ? ".inbox-subject" : ".inbox-read");
              focus = () => $(selector) || $('[data-inbox-view="' + viewMode + '"]');
            } else if (active.dataset.inboxView) {
              focus = '[data-inbox-view="' + active.dataset.inboxView + '"]';
            } else if (active.id) focus = "#" + CSS.escape(active.id);
          }
        }
        draw(focus);
      }
    }
  }
  await refresh();
  if (alive()) draw();
}

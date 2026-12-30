import { t, localizedLink, localizedValues } from "./i18n.js";
import { $, $$, esc, ic, api, state } from "./ui.js";
import { revealSequence, cancelMotion } from "./motion.js";

const navigationGroups = localizedValues(() => [
  {
    title: t("日程总览", "Schedule"),
    items: [
      {
        href: "/calendar",
        label: t("我的日历", "Calendar"),
        icon: "calendar",
        match: /^\/calendar(?:\/|$)/,
      },
      {
        href: "/inbox",
        label: t("站内通知", "Notifications"),
        icon: "bell",
        match: /^\/inbox(?:\/|$)/,
      },
    ],
  },
  {
    title: t("群组活动", "Group events"),
    items: [
      {
        href: "/dashboard",
        label: t("多人邀约", "Group polls"),
        icon: "group",
        match: /^\/(?:dashboard|new)(?:\/|$)/,
      },
      {
        href: "/series",
        label: t("系列计划", "Series plans"),
        icon: "calendar",
        match: /^\/series(?:\/|$)/,
      },
    ],
  },
  {
    title: t("个人预约", "Appointments"),
    items: [
      {
        href: "/appointment-types",
        label: t("预约链接", "Booking links"),
        icon: "link",
        match: /^\/appointment-types(?:\/|$)/,
      },
      {
        href: "/availability",
        label: t("可用时间", "Availability"),
        icon: "clock",
        match: /^\/availability(?:\/|$)/,
      },
      {
        href: "/busy",
        label: t("私人忙时", "Private busy time"),
        icon: "lock",
        match: /^\/busy(?:\/|$)/,
      },
      {
        href: "/bookings",
        label: t("预约记录", "Bookings"),
        icon: "check",
        match: /^\/(?:bookings|booking)(?:\/|$)/,
      },
    ],
  },
  {
    title: t("工作区", "Workspace"),
    items: [
      {
        href: "/workspaces",
        label: t("团队协作", "Teams"),
        icon: "group",
        match: /^\/workspaces(?:\/|$)/,
      },
      {
        href: "/account",
        label: t("个人设置", "My account"),
        icon: "person",
        match: /^\/account(?:\/|$)/,
      },
    ],
  },
]);

let inboxRevision = 0;
export function unreadBadgeLabel(count) {
  return Number.isSafeInteger(count) && count > 0
    ? count > 99
      ? "99+"
      : String(count)
    : "";
}
function updateInboxBadge(count) {
  if (!state.user || !$("#app-navigation")) return;
  const label = unreadBadgeLabel(count);
  for (const badge of $$("[data-inbox-badge]")) {
    badge.textContent = label;
    badge.hidden = !label;
    const entry = badge.closest("a");
    entry?.setAttribute(
      "aria-label",
      label
        ? t(
            "站内通知，" + count + " 条未读更新",
            "Notifications, " + count + " unread updates",
          )
        : t("站内通知", "Notifications"),
    );
  }
}
export async function refreshInboxBadge() {
  const user = state.user?.id,
    aside = $("#app-navigation"),
    version = ++inboxRevision;
  if (!user || !aside) return;
  updateInboxBadge(null);
  try {
    const info = await api("/api/inbox?limit=1");
    if (
      state.user?.id === user &&
      aside.isConnected &&
      version === inboxRevision
    )
      updateInboxBadge(info.unreadCount);
  } catch {}
}
if (typeof window !== "undefined") {
  window.addEventListener("rl:inbox-updated", (e) => {
    if (location.pathname === "/inbox" && state.user && $("#app-navigation")) {
      ++inboxRevision;
      updateInboxBadge(e.detail?.unreadCount);
    }
  });
  window.addEventListener("focus", refreshInboxBadge);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshInboxBadge();
  });
}
export function setAppShell(path, authenticated) {
  const body = document.body;
  body.classList.toggle("workbench", !!authenticated);
  let aside = $("#app-navigation");
  if (!authenticated) {
    ++inboxRevision;
    if (aside) cancelMotion(aside);
    aside?.remove();
    $("#header-inbox")?.remove();
    return;
  }
  if (!aside) {
    aside = document.createElement("aside");
    aside.id = "app-navigation";
    $("#main").before(aside);
  }
  const initials = String(state.user?.name || t("我", "Me")).slice(0, 1);
  const groups = navigationGroups();
  const currentItem = groups
    .flatMap((g) => g.items)
    .find((item) => item.match.test(path));
  const currentLabel = currentItem?.label || t("工作台", "Workspace");
  cancelMotion(aside);
  aside.removeAttribute("data-menu-open");
  aside.innerHTML =
    '<div class="workbench-rail"><div class="workbench-context"><span class="context-icon" aria-hidden="true">' +
    esc(initials) +
    "</span><div><strong>" +
    t("我的日程", "My schedule") +
    "</strong><small>" +
    t("个人工作台", "Personal workspace") +
    "</small></div></div>" +
    '<button class="workbench-toggle" id="workspace-menu" type="button" aria-expanded="false" aria-controls="workbench-links"><span class="workbench-location">' +
    ic(currentItem?.icon || "grid", 18) +
    "<span>" +
    esc(currentLabel) +
    '</span></span><span class="workbench-all"><span>' +
    t("全部功能", "All tools") +
    "</span>" +
    ic("chevronDown", 16) +
    "</span></button>" +
    '<nav class="workbench-nav" id="workbench-links" aria-label="' +
    esc(t("工作台导航", "Workspace navigation")) +
    '">' +
    groups
      .map(
        (group) =>
          '<section class="nav-section"><div class="nav-label">' +
          esc(group.title) +
          "</div>" +
          group.items
            .map(
              (item) =>
                '<a href="' +
                item.href +
                '" ' +
                (item.match.test(path) ? 'aria-current="page"' : "") +
                ">" +
                ic(item.icon, 19) +
                "<span>" +
                esc(item.label) +
                "</span>" +
                (item.href === "/inbox"
                  ? '<span class="inbox-nav-count" data-inbox-badge aria-hidden="true" hidden></span>'
                  : "") +
                "</a>",
            )
            .join("") +
          "</section>",
      )
      .join("") +
    '</nav><div class="workbench-help"><a href="' +
    localizedLink("/guide") +
    '">' +
    ic("info", 16) +
    " " +
    t("使用指南", "Guide") +
    "</a></div></div>";
  $("#workspace-menu").onclick = () =>
    toggleMenu(aside, aside.getAttribute("data-menu-open") !== "true");
  const navHead = $("#head nav");
  if (navHead && !$("#header-inbox")) {
    const link = document.createElement("a");
    link.id = "header-inbox";
    link.href = "/inbox";
    link.className = "header-inbox";
    link.setAttribute("aria-label", t("站内通知", "Notifications"));
    link.innerHTML =
      ic("bell", 20) +
      '<span class="inbox-header-count" data-inbox-badge aria-hidden="true" hidden></span>';
    navHead.insertBefore(link, $(".avatar", navHead) || null);
  }
  refreshInboxBadge();
  const headerInbox = $("#header-inbox");
  if (headerInbox) {
    if (path === "/inbox") headerInbox.setAttribute("aria-current", "page");
    else headerInbox.removeAttribute("aria-current");
  }
}
function toggleMenu(aside, open, returnFocus = false) {
  if (!aside) return;
  const button = $("#workspace-menu", aside);
  cancelMotion(aside);
  aside.setAttribute("data-menu-open", String(open));
  button?.setAttribute("aria-expanded", String(open));
  if (returnFocus) button?.focus({ preventScroll: true });
  if (open) revealSequence($$(".nav-section", aside), { kind: "menu", stagger: 22 });
}
if (typeof document !== "undefined") {
  const compact = matchMedia("(max-width:900px)");
  compact.addEventListener?.("change", (e) => {
    const aside = $("#app-navigation");
    if (!aside) return;
    const active = document.activeElement,
      button = $("#workspace-menu", aside),
      links = $("#workbench-links", aside);
    const focusWasInLinks = links?.contains(active);
    toggleMenu(aside, false);
    if (e.matches && focusWasInLinks) button?.focus({ preventScroll: true });
    else if (!e.matches && active === button)
      ($('[aria-current="page"]', links) || $("a", links))?.focus({
        preventScroll: true,
      });
  });
  document.addEventListener("keydown", (e) => {
    const aside = $("#app-navigation");
    if (
      e.key === "Escape" &&
      aside?.getAttribute("data-menu-open") === "true" &&
      matchMedia("(max-width:900px)").matches
    ) {
      e.preventDefault();
      toggleMenu(aside, false, true);
    }
  });
  document.addEventListener("pointerdown", (e) => {
    const aside = $("#app-navigation");
    if (
      aside?.getAttribute("data-menu-open") === "true" &&
      !aside.contains(e.target)
    )
      toggleMenu(aside, false);
  });
  document.addEventListener("focusin", (e) => {
    const aside = $("#app-navigation");
    if (
      aside?.getAttribute("data-menu-open") === "true" &&
      !aside.contains(e.target) &&
      matchMedia("(max-width:900px)").matches
    )
      toggleMenu(aside, false);
  });
}

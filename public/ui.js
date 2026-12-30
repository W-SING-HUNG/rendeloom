export { publicLink } from "./i18n.js";
import { t, locale, setLocale, localizedLink, explicitLocale } from "./i18n.js";
import { reveal, cancelMotion } from "./motion.js";
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
export function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
export const main = () => $("#main");
export const state = { user: null, path: "", generation: 0 };
export const TZ = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();
const caches = new Map();
export function dt(
  v,
  zone = TZ,
  opts = {
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  },
) {
  let k = locale() + zone + JSON.stringify(opts);
  if (!caches.has(k))
    caches.set(
      k,
      new Intl.DateTimeFormat(locale(), { timeZone: zone, ...opts }),
    );
  return caches.get(k).format(new Date(v));
}
export const clock = (v, z) =>
  dt(v, z, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const day = (v, z) =>
  dt(v, z, {
    ...(localDate(v, z).slice(0, 4) !== localDate(Date.now(), z).slice(0, 4)
      ? { year: "numeric" }
      : {}),
    month: "short",
    day: "numeric",
    weekday: "short",
  });
export const durationLabel = (n) => {
  const h = Math.floor(n / 60),
    m = n % 60;
  return locale() === "en"
    ? [h ? h + " " + (h === 1 ? "hr" : "hrs") : "", m ? m + " min" : ""]
        .filter(Boolean)
        .join(" ") || "0 min"
    : n < 60
      ? n + " 分钟"
      : n % 60 === 0
        ? n / 60 + " 小时"
        : h + " 小时 " + m + " 分钟";
};
const aliases = {
  "Asia/Shanghai": ["北京 / 上海", "Beijing / Shanghai"],
  "Asia/Hong_Kong": ["香港", "Hong Kong"],
  "Asia/Taipei": ["台北", "Taipei"],
  "Asia/Tokyo": ["东京", "Tokyo"],
  "Asia/Singapore": ["新加坡", "Singapore"],
  "Asia/Kolkata": ["新德里", "New Delhi"],
  "Asia/Calcutta": ["新德里", "New Delhi"],
  "Europe/London": ["伦敦", "London"],
  "Europe/Paris": ["巴黎", "Paris"],
  "America/New_York": ["纽约", "New York"],
  "America/Chicago": ["芝加哥", "Chicago"],
  "America/Los_Angeles": ["洛杉矶", "Los Angeles"],
  "America/Vancouver": ["温哥华", "Vancouver"],
  "America/Toronto": ["多伦多", "Toronto"],
  "Australia/Sydney": ["悉尼", "Sydney"],
  "Pacific/Auckland": ["奥克兰", "Auckland"],
  UTC: ["协调世界时", "Coordinated Universal Time"],
};
export function zoneLabel(z) {
  return aliases[z] ? t(...aliases[z]) + " · " + z : z.replaceAll("_", " ");
}
export function zones(z = TZ, {shortAlias=false} = {}) {
  let more = [];
  try {
    more = Intl.supportedValuesOf("timeZone");
  } catch {}
  // Use a single India entry, preserving the exact IANA ID of saved settings.
  const india = z === "Asia/Calcutta" ? z : "Asia/Kolkata";
  return [...new Set([z, TZ, ...Object.keys(aliases), ...more]
    .map(id => id === "Asia/Calcutta" || id === "Asia/Kolkata" ? india : id))]
    .map((v) => {
      const full=zoneLabel(v), alias=aliases[v];
      let label=full;
      if(shortAlias&&alias){
        label=v==="UTC"?"UTC":t(...alias);
      }
      return '<option value="'+esc(v)+'" '+(v===z?"selected ":"")+
        (shortAlias?'title="'+esc(full)+'" aria-label="'+esc(full)+'"':"")+
        ">"+esc(label)+"</option>";
    })
    .join("");
}
const dateFormatters = new Map();
export function localDate(v, z = TZ) {
  let fmt = dateFormatters.get(z);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: z,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    if (dateFormatters.size >= 128)
      dateFormatters.delete(dateFormatters.keys().next().value);
    dateFormatters.set(z, fmt);
  }
  const parts = fmt.formatToParts(new Date(v));
  const get = (k) => parts.find((x) => x.type === k).value;
  return get("year") + "-" + get("month") + "-" + get("day");
}
function wallTimeError(code, zh, en) {
  return Object.assign(Error(t(zh, en)), { code });
}
export function wallToISO(date, time, zone) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d\d:\d\d$/.test(time))
    throw wallTimeError("invalid_wall_format",
      "请填写完整的日期和时间。", "Enter a complete date and time.");
  const wall = Date.parse(date + "T" + time + ":00Z");
  if (!Number.isFinite(wall))
    throw wallTimeError("invalid_wall_date", "日期格式无效。", "Enter a valid date.");
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const timezoneOffset = (t) => {
    const q = Object.fromEntries(
      fmt.formatToParts(t).map((x) => [x.type, x.value]),
    );
    return (
      Date.parse(
        q.year +
          "-" +
          q.month +
          "-" +
          q.day +
          "T" +
          q.hour +
          ":" +
          q.minute +
          ":00Z",
      ) - t
    );
  };
  let offsets = new Set(
    [-36, 0, 36].map((h) => timezoneOffset(wall + h * 3600000)),
  );
  let possible = [...offsets]
    .map((o) => wall - o)
    .filter((t) => localDate(t, zone) === date && clock(t, zone) === time);
  if (possible.length !== 1)
    throw possible.length
      ? wallTimeError("ambiguous_wall_time",
          "这个时间在夏令时切换时出现两次，请改选其他时间。",
          "This local time occurs twice during a daylight-saving change. Choose another time.")
      : wallTimeError("nonexistent_wall_time",
          "这个当地时间不存在，请重新选择。",
          "This local time does not exist. Choose another time.");
  return new Date(possible[0]).toISOString();
}
const paths = {
  menu: "M4 6h16M4 12h16M4 18h16",
  chevronDown: "m6 9 6 6 6-6",
  bell: "M18 8a6 6 0 0 0-12 0v5l-2 3h16l-2-3V8Zm-8 11a2 2 0 0 0 4 0",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  down: "M12 4v14m-6-6 6 6 6-6",
  right: "m9 6 6 6-6 6",
  back: "m14 6-6 6 6 6",
  plus: "M12 5v14M5 12h14",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  globe:
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3.5 9h17m-17 6h17M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z",
  calendar:
    "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm3-2v4m8-4v4M4 10h16",
  check: "m4 12 5 5L20 6",
  maybe: "M6 12h12",
  no: "m6 6 12 12M18 6 6 18",
  link: "M9 15l6-6m-4-2 2-2a4 4 0 0 1 6 6l-2 2m-4 4-2 2a4 4 0 1 1-6-6l2-2",
  person: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 20c0-4 3-7 8-7s8 3 8 7",
  group:
    "M14 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM4 19c0-4 3-6 7-6s7 2 7 6m-2-14c4 0 5 5 1 7m2 2c2 1 3 3 3 5",
  pin: "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Zm-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  trash: "M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14m-8 4v6m4-6v6",
  shield: "M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6l-8-3Zm-4 9 3 3 5-6",
  grid: "M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z",
  save: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  flag: "M5 21V4c5-3 9 3 14 0v10c-5 3-9-3-14 0",
  star: "m12 2 2.7 6 6.3.6-4.8 4.6L17.6 20 12 16.7 6.4 20l1.4-6.8L3 8.6l6.3-.6L12 2Z",
  lock: "M6 10h12v10H6Zm2 0V7a4 4 0 1 1 8 0v3",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-1v6m0-10v.1",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
};
export function ic(name, size = 18) {
  return (
    '<svg class="ico" aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    (paths[name] || paths.arrow) +
    '"/></svg>'
  );
}
export function brand() {
  return (
    '<a class="brand" href="/" aria-label="' +
    esc(t("RendeLoom 首页", "RendeLoom home")) +
    '"><img src="/mark.svg" alt="" width="36" height="36"><b>RendeLoom</b></a>'
  );
}
let chromeVersion = null;
function languageButton() {
  return (
    '<button class="language-switch" type="button" id="language-switch" aria-label="' +
    esc(t("切换为英文", "Switch to Chinese")) +
    '"><span lang="' +
    t("en", "zh-CN") +
    '">' +
    t("EN", "中文") +
    "</span></button>"
  );
}
export function chrome() {
  const a = state.user,
    version = JSON.stringify([
      locale(),
      state.authLoading || false,
      a?.id,
      a?.name,
    ]);
  if (chromeVersion === version) return;
  chromeVersion = version;
  const oldFocus = document.activeElement,
    headFocus = oldFocus?.closest("#head a")?.getAttribute("href"),
    languageFocused = oldFocus?.id === "language-switch";
  $("#head").innerHTML =
    '<div class="wrap bar">' +
    brand() +
    '<nav aria-label="' +
    esc(t("主导航", "Primary navigation")) +
    '"><a class="nav-explore" href="/demo">' +
    t("体验示例", "Try a demo") +
    "</a>" +
    languageButton() +
    (state.authLoading && !a
      ? '<a class="nav-link nav-workspace" href="/dashboard" aria-label="' +
        esc(t("我的邀约", "My workspace")) +
        '">' +
        ic("grid", 17) +
        "<span>" +
        t("我的邀约", "My workspace") +
        '</span></a><a class="btn tiny primary nav-start" href="/new">' +
        t("发起邀约", "Create a poll") +
        " " +
        ic("plus", 15) +
        "</a>"
      : a
        ? '<a class="nav-link nav-workspace" href="/dashboard" aria-label="' +
          esc(t("我的邀约", "My workspace")) +
          '">' +
          ic("grid", 17) +
          "<span>" +
          t("我的邀约", "My workspace") +
          '</span></a><a class="avatar" href="/account" aria-label="' +
          esc(t("账户设置", "Account settings")) +
          '">' +
          esc([...a.name][0]) +
          "</a>"
        : '<a class="nav-link" href="/login">' +
          t("登录", "Sign in") +
          '</a><a class="btn tiny primary nav-start" href="/new">' +
          t("发起邀约", "Create a poll") +
          " " +
          ic("plus", 15) +
          "</a>") +
    "</nav></div>";
  $("#language-switch").onclick = async () => {
    const next = locale() === "en" ? "zh" : "en";
    const redraw = state.translateVote;
    if (redraw) {
      // A response belongs to its mounted poll; never persist it to switch languages.
      if ($("#main form[aria-busy=true]")) return;
      const comparison = $(".busy-calendar input[type=file]")?.files?.length ||
        $(".busy-calendar [aria-live]")?.textContent;
      if (comparison && !(await confirmAction(
        t("切换语言？", "Change language?"),
        t("将保留你的回应。日历对照需重新选择文件。", "Your response will be kept. Select your calendar file again to compare it."),
        t("切换语言", "Change language"),
      ))) return;
      if (redraw !== state.translateVote) return;
      setLocale(next, { inPlace: true });
      document.dispatchEvent(new Event("rendeloom:language"));
      $("#foot").replaceChildren();
      chrome();
      redraw();
      $("#language-switch")?.focus({ preventScroll: true });
      return;
    }
    const receipt = $("#copycode"),
      touched = state.formTouched && $("#main form");
    if (
      (receipt || touched) &&
      !(await confirmAction(
        t("切换语言？", "Change language?"),
        receipt
          ? t(
              "请先保存恢复码。切换语言会离开这张确认页面。",
              "Save your recovery code first. Changing language leaves this confirmation screen.",
            )
          : t(
              "尚未保存的表单内容将被清除。",
              "Unsaved form entries will be cleared.",
            ),
        t("切换语言", "Change language"),
      ))
    )
      return;
    setLocale(next);
  };
  if (languageFocused) $("#language-switch")?.focus({ preventScroll: true });
  else if (headFocus) {
    const target =
      $$("#head a").find((a) => a.getAttribute("href") === headFocus) ||
      $("#head .brand");
    target?.focus({ preventScroll: true });
  }
  if ($("#foot").firstElementChild) return;
  $("#foot").innerHTML =
    '<div class="wrap footer-row">' +
    brand() +
    '<span class="footer-line">' +
    t("一起，找个好时间。", "Find a time, together.") +
    "</span><div>" +
    [
      ["/guide", "使用指南", "Guide"],
      ["/opensource", "开源与下载", "Open source"],
      ["/privacy", "隐私政策", "Privacy"],
      ["/terms", "使用条款", "Terms"],
    ]
      .map(
        ([p, zh, en]) =>
          '<a href="' + localizedLink(p) + '">' + t(zh, en) + "</a>",
      )
      .join("") +
    "</div></div>";
}
export async function api(url, method = "GET", data, timeoutMs = 20000) {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const result = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: {
        "X-RL-Language": locale(),
        ...(method === "GET" ? {} : { "Content-Type": "application/json" }),
      },
      body: method === "GET" ? undefined : JSON.stringify(data ?? {}),
      cache: "no-store",
      signal: controller.signal,
    });
    let payload;
    try {
      payload = await result.json();
    } catch (e) {
      if (controller.signal.aborted) throw e;
      throw Error(
        t(
          "没有收到完整的数据。请重新打开后查看。",
          "The response was incomplete. Reopen the page and try again.",
        ),
      );
    }
    if (!result.ok) {
      const e = Error(
        payload?.error ||
          t("操作失败，请重试。", "The action failed. Please try again."),
      );
      e.status = result.status;
      e.code = payload?.code;
      throw e;
    }
    return payload;
  } catch (e) {
    if (controller.signal.aborted)
      throw Error(
        method === "GET"
          ? t(
              "连接超时，请检查网络后再试。",
              "The connection timed out. Check your connection and try again.",
            )
          : t(
              "请求超时。请先刷新查看是否已保存，再决定是否重试。",
              "The request timed out. Refresh to check whether it was saved before trying again.",
            ),
      );
    if (e instanceof TypeError)
      throw Error(
        method === "GET"
          ? t(
              "网络连接失败，请检查后再试。",
              "Unable to connect. Check your connection and try again.",
            )
          : t(
              "网络连接中断。请先刷新查看是否已保存，再决定是否重试。",
              "The connection was interrupted. Refresh to check whether the change was saved before trying again.",
            ),
      );
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
export function animatePanel(element, duration = 220) {
  return reveal(element, { kind: "panel", duration });
}
let lastScreen = null;
export function put(html, title) {
  cancelMotion(main());
  main().innerHTML = html;
  if (lastScreen !== state.path) {
    lastScreen = state.path;
    animatePanel(main().firstElementChild);
  }
  main().setAttribute("aria-busy", "false");
  document.title = title + " · RendeLoom";
}
export const kicker = (s) => '<div class="kicker"><i></i>' + esc(s) + "</div>";
export const linkButton = (href, title, icon = "arrow", klass = "primary") =>
  '<a class="btn ' +
  klass +
  '" href="' +
  esc(href) +
  '">' +
  esc(title) +
  (icon ? ic(icon) : "") +
  "</a>";
export const note = (s) =>
  '<div class="notice">' + ic("info") + "<span>" + esc(s) + "</span></div>";
export function errorPanel(msg) {
  put(
    '<section class="wrap narrow page"><div class="panel">' +
      kicker(t("无法打开", "Unavailable")) +
      "<h1>" +
      t("暂时没有看到这一页", "We couldn’t open this page") +
      "</h1><p>" +
      esc(msg) +
      '</p><div class="actions"><button class="btn primary" id="again">' +
      t("重新加载", "Reload") +
      "</button>" +
      linkButton("/", t("回到首页", "Back to home"), "", "quiet") +
      "</div></div></section>",
    t("无法打开", "Unavailable"),
  );
  main().focus({ preventScroll: true });
  $("#again").onclick = () => location.reload();
}
export let timer;
export function toast(s) {
  const n = $("#toast");
  n.textContent = s;
  n.classList.add("show");
  clearTimeout(timer);
  timer = setTimeout(() => {
    n.classList.remove("show");
    n.textContent = "";
  }, 4000);
}
export function formError(f, s) {
  let e = $("[data-error]", f);
  if (e) {
    e.textContent = s;
    e.hidden = !s;
    if (s) {
      e.setAttribute("tabindex", "-1");
      e.focus({ preventScroll: false });
    }
  }
}
export function bindForm(f, fn) {
  // Keep the live status outside the busy form so assistive technology can
  // receive updates while form descendants are temporarily unavailable.
  const status = document.createElement("span");
  status.className = "sr";
  status.setAttribute("data-form-status", "");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");
  f.after(status);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (f.dataset.busy) return;
    f.dataset.busy = "1";
    let b = e.submitter || $("button[type=submit]", f),
      nodes = b ? [...b.childNodes] : [];
    const originalFocus=document.activeElement;
    f.setAttribute("aria-busy", "true");
    const saving = t("正在保存…", "Saving…");
    status.textContent = saving;
    if (b) {
      b.disabled = true;
      b.textContent = saving;
    }
    formError(f, "");
    try {
      await fn(new FormData(f));
      if (f.isConnected) state.formTouched = false;
    } catch (e) {
      formError(f, e.message);
    } finally {
      status.textContent = "";
      delete f.dataset.busy;
      f.removeAttribute("aria-busy");
      if (b) {
        b.disabled = false;
        b.replaceChildren(...nodes);
        // A native confirmation can close while its submitter is disabled.
        // Restore only an otherwise lost focus in this still-current form.
        if(f.isConnected&&b.isConnected&&f.contains(originalFocus)&&document.activeElement===document.body)
          b.focus({preventScroll:false});
      }
    }
  });
}
export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t("已复制", "Copied"));
  } catch {
    const d = document.createElement("dialog");
    d.setAttribute("aria-label", t("复制内容", "Copy text"));
    d.innerHTML =
      "<h3>" +
      t("复制内容", "Copy text") +
      "</h3><label>" +
      t("长按或全选复制", "Select and copy") +
      '<input readonly></label><button type="button" class="btn primary">' +
      t("完成", "Done") +
      "</button>";
    document.body.append(d);
    $("input", d).value = text;
    $("button", d).onclick = () => d.close();
    d.addEventListener("close", () => d.remove());
    d.showModal();
    $("input", d).select();
  }
}
export async function confirmAction(
  title,
  detail,
  action = t("确认", "Confirm"),
  cancel = t("取消", "Cancel"),
) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.setAttribute("aria-label", title);
    d.innerHTML =
      '<form method="dialog"><h2>' +
      esc(title) +
      "</h2><p>" +
      esc(detail) +
      '</p><div class="actions"><button class="btn quiet" value="cancel" autofocus>' +
      esc(cancel) +
      '</button><button class="btn primary" value="ok">' +
      esc(action) +
      "</button></div></form>";
    document.body.append(d);
    d.addEventListener("close", () => {
      resolve(d.returnValue === "ok");
      d.remove();
    });
    d.showModal();
  });
}
export function go(path) {
  const destination = new URL(path, location.href);
  if (destination.origin !== location.origin)
    throw Error(t("链接格式不正确。", "Invalid link."));
  const explicit = explicitLocale(destination.search);
  if (explicit && explicit !== locale()) {
    location.assign(destination.href);
    return;
  }
  history.pushState(
    {
      rlEntry:
        crypto.randomUUID?.() || String(Date.now()) + "-" + Math.random(),
    },
    "",
    path,
  );
  window.dispatchEvent(new Event("popstate"));
}
export function safeNext() {
  const value = new URL(location.href).searchParams.get("next");
  if (!value || value.startsWith("//")) return "/dashboard";
  try {
    const url = new URL(
      value,
      location.origin || new URL(location.href).origin,
    );
    const sameOrigin =
      url.origin === (location.origin || new URL(location.href).origin);
    const recognized =
      /^\/(?:dashboard|calendar|inbox|busy|new|account|series(?:\/new)?|appointment-types|availability|bookings|workspaces(?:\/[A-Za-z0-9_-]+)?|(?:p|s|join|booking)\/[A-Za-z0-9_-]+)$/.test(
        url.pathname,
      );
    const keys = [...url.searchParams.keys()];
    const lang = url.searchParams.get("lang"),
      workspace = url.searchParams.get("workspace");
    const allowedSearch =
      keys.every((k) => k === "lang" || k === "workspace") &&
      new Set(keys).size === keys.length &&
      (!url.searchParams.has("lang") || lang === "en" || lang === "zh") &&
      (!url.searchParams.has("workspace") ||
        ((url.pathname === "/new" || url.pathname === "/series/new") &&
          /^[a-f0-9]{32}$/.test(workspace)));
    return sameOrigin &&
      value.startsWith("/") &&
      recognized &&
      allowedSearch &&
      !url.hash
      ? url.pathname + url.search
      : "/dashboard";
  } catch {
    return "/dashboard";
  }
}
export function pwField(name, label, autocomplete = "new-password", min = 0) {
  return (
    "<label>" +
    esc(label) +
    '<span class="pw"><input required type="password" name="' +
    name +
    '" autocomplete="' +
    autocomplete +
    '" ' +
    (min ? 'minlength="' + min + '"' : "") +
    ' maxlength="256"><button type="button" class="pw-toggle" aria-label="' +
    esc(t("显示密码", "Show password")) +
    '">' +
    ic("eye") +
    "</button></span></label>"
  );
}
export function bindPw() {
  for (const b of $$(".pw-toggle"))
    b.onclick = () => {
      let i = b.previousElementSibling;
      i.type = i.type === "password" ? "text" : "password";
      b.setAttribute(
        "aria-label",
        i.type === "password"
          ? t("显示密码", "Show password")
          : t("隐藏密码", "Hide password"),
      );
    };
}
export const errbox =
  '<p class="form-error" role="alert" data-error hidden></p>';

export function canShareInvitation(info, platform = navigator) {
  try {
    return (
      typeof platform.share === "function" &&
      (!platform.canShare || platform.canShare(info))
    );
  } catch {
    return false;
  }
}
export async function shareInvitation(
  info,
  platform = navigator,
  copyText = copy,
) {
  if (canShareInvitation(info, platform)) {
    try {
      await platform.share(info);
      return "shared";
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  await copyText(info.url);
  return "copied";
}

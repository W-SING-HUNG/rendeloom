import { clockOccurrence, wallInstants, wallString, zonedFormatter } from "./iana-clock.js";
export { publicLink } from "./i18n.js";
import { t, locale, setLocale, localizedLink, explicitLocale } from "./i18n.js";
import { reveal, cancelMotion } from "./motion.js";
import { focusVisible } from "./mobile-flow.js";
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
export const state = { user: null, path: "", generation: 0, identityKnown: false, accountEpoch: 0 };
const accountIdPattern = /^[a-f0-9]{32}$/;
// A delayed dialog must still belong to a mounted, visible account view.
// Independent anonymous invitation/receipt capabilities do not need login.
export function viewDialogReady(element=main()) {
  return !!element?.isConnected && element.getClientRects().length>0 && !element.closest("[inert]") &&
    (!state.accountBoundView || state.identityKnown);
}
export function setAuthenticatedUser(user, {announce=true,renew=false} = {}) {
  if(user && !accountIdPattern.test(user.id || "")) throw contextError("account_context_required");
  const changed=(state.user?.id||null)!==(user?.id||null);
  if(changed || renew)++state.accountEpoch;
  state.user=user || null;
  state.identityKnown=true;
  if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("rl:account-updated",{
    detail:{changed,renew,announce},
  }));
  return state.user;
}
function contextError(code="account_context_changed") {
  const message=code==="stale_context"
    ? t("此页面已离开，请重新打开后操作。","This page is no longer open. Open it again to continue.")
    : code==="account_context_required"
      ? t("请先确认当前账户，再继续操作。","Check your current account before continuing.")
      : t("当前登录账号已改变，请核对账户后继续。","Your signed-in account has changed. Check your account before continuing.");
  return Object.assign(Error(message),{code,status:code==="account_context_required"?403:409});
}
export const TZ = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();
const caches = new Map();
const dateTimeOptions = {
  month: "long", day: "numeric", weekday: "short",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
};
const clockOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
export function dt(v, zone = TZ, opts = dateTimeOptions) {
  let k = locale() + zone + JSON.stringify(opts);
  if (!caches.has(k))
    caches.set(
      k,
      zonedFormatter(locale(), { timeZone: zone, ...opts }),
    );
  return caches.get(k).format(new Date(v));
}
// The visible time must identify one instant even when its other occurrence
// is not offered, belongs to another results page, or has already passed.
export function occurrenceDateTime(v, zone = TZ, opts = dateTimeOptions) {
  const ms = typeof v === "string" ? Date.parse(v) : Number(v);
  return dt(v, zone, clockOccurrence(ms,zone).repeated
    ? {...opts, timeZoneName:"shortOffset"} : opts);
}
export const occurrenceClock = (v,z) => occurrenceDateTime(v,z,clockOptions);
export const clock = (v, z) => dt(v, z, clockOptions);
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
  "Asia/Kathmandu": ["加德满都", "Kathmandu"],
  "Asia/Katmandu": ["加德满都", "Kathmandu"],
  "Australia/Lord_Howe": ["豪勋爵岛", "Lord Howe Island"],
  "Pacific/Chatham": ["查塔姆群岛", "Chatham Islands"],
  "Pacific/Apia": ["阿皮亚", "Apia"],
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
  // Keep one entry per city while preserving saved IANA aliases.
  const india = z === "Asia/Calcutta" ? z : "Asia/Kolkata";
  const nepal = z === "Asia/Katmandu" ? z : "Asia/Kathmandu";
  return [...new Set([z, TZ, ...Object.keys(aliases), ...more]
    .map(id => id === "Asia/Calcutta" || id === "Asia/Kolkata" ? india : id === "Asia/Katmandu" || id === "Asia/Kathmandu" ? nepal : id))]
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
export function localDate(v, z = TZ) {
  return wallString(new Date(v).getTime(), z).slice(0, 10);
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
  const possible = wallInstants(date+"T"+time+":00",zone);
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
  search: "M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z",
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
  const a = state.identityKnown ? state.user : null,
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
    if(state.translateRoute&&await state.translateRoute(next))return;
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
function ownURL(value) {
  const url=new URL(value,location.href);
  if(url.origin!==location.origin)throw Error(t("链接格式不正确。","Invalid link."));
  return url;
}
function reportContextMismatch(account,epoch) {
  if(account && state.user?.id===account && state.accountEpoch===epoch && typeof window!=="undefined") {
    // Block further old-account calls immediately, before the verification fetch.
    state.identityKnown=false;
    window.dispatchEvent(new Event("rl:account-context-invalid"));
  }
}
function scopeGuard(valid,account,epoch,after,method,lateWrites) {
  if(account && (state.user?.id!==account || state.accountEpoch!==epoch))throw contextError();
  if(account && !state.identityKnown)throw contextError("account_context_required");
  if(!valid() && !(after && lateWrites && method!=="GET" && method!=="HEAD"))
    throw contextError("stale_context");
}
async function scopeAfter(valid,account,epoch,method,lateWrites) {
  if(account && state.user?.id===account && state.accountEpoch===epoch && !state.identityKnown)
    await waitForAccountCheck();
  scopeGuard(valid,account,epoch,true,method,lateWrites);
}
// Private searches, credentials and export confirmations use a POST body.
// These endpoints read records; the actual transport and authorization stay
// unchanged, but a failed or obsolete read is not an uncertain save.
function requestEffect(method,path) {
  const readOnlyPost=["/api/bookings","/api/bookings/report","/api/account/export"].includes(path)||
    /^\/api\/book\/[a-f0-9]{32}\/receipt$/.test(path)||
    /^\/api\/bookings\/[a-f0-9]{32}\/(?:options|access|calendar\.ics)$/.test(path);
  return method==="POST"&&readOnlyPost?"GET":method;
}
async function request(url,method,data,timeoutMs,{expected=null,valid=()=>true,epoch=null,lateWrites=false,binary=false}={}) {
  method=String(method).toUpperCase();
  const target=ownURL(url),modern=target.pathname.startsWith("/api/"),
    account=accountIdPattern.test(expected||"")?expected:null, effect=requestEffect(method,target.pathname);
  scopeGuard(valid,account,epoch,false,effect,lateWrites);
  if(expected && !modern)throw contextError("account_context_required");
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const result = await fetch(target.href, {
      method,
      credentials: "same-origin",
      headers: {
        "X-RL-Language": locale(),
        ...(modern?{"X-RL-Context":"1"}:{}),
        ...(expected?{"X-RL-Expected-Account":expected}:{}),
        ...(["GET","HEAD"].includes(method) ? {} : { "Content-Type": "application/json" }),
      },
      body: ["GET","HEAD"].includes(method)?undefined:JSON.stringify(data??{}),
      cache: "no-store",
      signal: controller.signal,
    });
    const tag=result.headers.get("X-RL-Account");
    if(result.ok && expected && (expected==="observe"
      ? tag!=="none" && !accountIdPattern.test(tag||"")
      : tag!==(expected==="visitor"?"none":expected))) {
      if(account)reportContextMismatch(account,epoch);
      throw contextError();
    }
    let payload;
    try {
      if(binary && result.ok) {
        if(!/^text\/calendar(?:;|$)/i.test(result.headers.get("Content-Type")||""))
          throw Error(t("没有收到日历文件。请重新打开后下载。","The calendar file was not received. Open the page and try downloading again."));
        payload=await result.blob();
      } else payload = await result.json();
    } catch (e) {
      if (controller.signal.aborted || binary) throw e;
      throw Error(
        t(
          "没有收到完整的数据。请重新打开后查看。",
          "The response was incomplete. Reopen the page and try again.",
        ),
      );
    }
    if (!result.ok) {
      if(account && (payload?.code==="account_context_changed" || result.status===401))
        reportContextMismatch(account,epoch);
      const e = Error(
        payload?.error ||
          t("操作失败，请重试。", "The action failed. Please try again."),
      );
      e.status = result.status;
      e.code = payload?.code;
      // Do not display an obsolete request's error in a newly opened account.
      await scopeAfter(valid,account,epoch,effect,lateWrites);
      throw e;
    }
    await scopeAfter(valid,account,epoch,effect,lateWrites);
    return expected==="observe"?{data:payload,account:tag==="none"?null:tag}:payload;
  } catch (e) {
    // This check applies to network failures too: old requests cannot expose
    // a result (successful or failed) after their account scope is gone.
    await scopeAfter(valid,account,epoch,effect,lateWrites);
    if (controller.signal.aborted)
      throw Error(
        effect === "GET"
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
        effect === "GET"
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
export async function api(url,method="GET",data,timeoutMs=20000) {
  const path=ownURL(url).pathname;
  if(!((method==="GET" && (path==="/api/me"||path==="/demo-data.json")) ||
    (method==="POST" && /^\/api\/auth\/(login|register|recover)$/.test(path))))
    throw contextError("account_context_required");
  return request(url,method,data,timeoutMs);
}
// Only responses that have already arrived may share a verification request
// that has not started. Never use an earlier identity read or time-based cache
// to expose private data after another browser tab may have changed cookies.
const verificationQueue=new Map();
function freshAccountCheck(account,epoch,coalesce) {
  if(!coalesce)return api("/api/me","GET",undefined,8000);
  const key=account+":"+epoch;
  if(verificationQueue.has(key))return verificationQueue.get(key);
  const pending=Promise.resolve().then(()=>{
    verificationQueue.delete(key);
    return api("/api/me","GET",undefined,8000);
  });
  verificationQueue.set(key,pending);
  return pending;
}
function sessionMutationPath(url,method) {
  const path=ownURL(url).pathname;
  return method==="POST" && /^\/api\/auth\/(logout|password)$/.test(path) ||
    method==="DELETE" && (path==="/api/auth/account" || /^\/api\/account\/sessions\/[a-f0-9]{32}$/.test(path));
}
function scopedRequest(expected,valid,{lateWrites=false,binary=false,sessionMutation=false,deferCredentialDelivery=false}={}) {
  const epoch=state.accountEpoch, account=accountIdPattern.test(expected||"")?expected:null;
  const verify=async (method="GET",coalesce=false) => {
    if(!account)throw contextError("account_context_required");
    await scopeAfter(valid,account,epoch,method,coalesce&&lateWrites);
    let user;
    try {({user}=await freshAccountCheck(account,epoch,coalesce));}
    catch {
      reportContextMismatch(account,epoch);
      throw Object.assign(contextError("account_context_required"),{message:method==="GET"
        ?t("暂时无法核对当前账户，请重新核对后查看。","Could not check your current account. Check your account again to continue.")
        :t("操作已处理，暂时无法核对当前账户。请核对账户后查看结果。","The request completed, but your current account could not be checked. Check your account to see the result.")});
    }
    if(user?.id!==account){reportContextMismatch(account,epoch);throw contextError();}
    await scopeAfter(valid,account,epoch,method,coalesce&&lateWrites);
  };
  const scoped=async (url,method="GET",data,timeoutMs=20000) => {
    method=String(method).toUpperCase();
    if(expected!=="visitor" && !account)throw contextError("account_context_required");
    if(sessionMutation && (!account || binary || !sessionMutationPath(url,method)))
      throw contextError("account_context_required");
    if(deferCredentialDelivery && (!account || binary || sessionMutation || method!=="POST" || ownURL(url).pathname!=="/api/auth/recovery-code"))
      throw contextError("account_context_required");
    const payload=await request(url,method,data,timeoutMs,{expected,valid,epoch,lateWrites,binary});
    // Cookie-changing auth actions are followed by their own lock-protected
    // account check, which can legitimately identify a signed-out browser.
    // A generated recovery code cannot be reconstructed after a transient
    // connection failure. Keep it solely in the receipt's in-memory closure;
    // that receipt performs its own actual account check before drawing it.
    if(account&&!sessionMutation&&!deferCredentialDelivery)await verify(requestEffect(method,ownURL(url).pathname),true);
    return payload;
  };
  scoped.verify=()=>verify();
  return scoped;
}
export function accountApi(valid=()=>true,account=state.user?.id,options={}) {
  return scopedRequest(account,valid,options);
}
export function visitorApi(valid=()=>true,options={}) {
  return scopedRequest("visitor",valid,options);
}
export function accountDownload(valid=()=>true,account=state.user?.id) {
  return scopedRequest(account,valid,{binary:true});
}
export function visitorDownload(valid=()=>true) {
  return scopedRequest("visitor",valid,{binary:true});
}
export function saveFileBlob(blob,filename) {
  const url=URL.createObjectURL(blob),link=document.createElement("a");
  link.href=url;link.download=filename;
  document.body.append(link);link.click();link.remove();
  // Let the browser begin consuming the file before releasing its URL.
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
export function observeInvitation(url,valid=()=>true) {
  if(!/^\/api\/(polls|series)\/[A-Za-z0-9_-]{16,64}$/.test(ownURL(url).pathname))
    throw contextError("account_context_required");
  return request(url,"GET",undefined,20000,{expected:"observe",valid});
}
// Initial public invitation and account lookup run in parallel. A response
// tagged with a different account cannot be used to draw management data.
export async function waitForAccountCheck() {
  // A fresh cross-tab signal may supersede an earlier in-flight /me read.
  let timer;
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),10000);});
  try {
    for (;;) {
      const pending=state.authReady;
      if(!pending)return;
      if(await Promise.race([pending.then(()=>true),timeout])===false)return;
      if(pending===state.authReady)return;
    }
  } finally {clearTimeout(timer);}
}
export async function invitationScope(url, valid=()=>true) {
  const visitor=visitorApi(valid);
  const asGuest=async (data,review=false)=>({data:data||await visitor(url),read:visitor,host:null,visitor,account:null,review});
  const bound=async (id,data=null)=>{
    const host=accountApi(valid,id);
    try {
      // Observe may have arrived after the first identity request. Confirm
      // again before exposing an already received management payload.
      if(data)await host.verify();
      const current=data||await host(url);
      if(!valid())throw contextError("stale_context");
      if(state.identityKnown && state.user?.id===id) {
        // Read-only team members may see their private workspace metadata.
        // Preserve that legitimate view under the same account guard, while
        // keeping the browser's anonymous response and transfer independent.
        if(current.isOwner || current.workspace)
          return {data:current,read:host,host:current.isOwner?host:null,visitor,account:id};
        return asGuest(current);
      }
    } catch(e) {
      if(e.code!=="account_context_changed")throw e;
    }
    // The public invitation and its genuine browser capability are still
    // usable even when an authenticated account was changed elsewhere.
    return asGuest(null,true);
  };
  if(state.identityKnown) return state.user?.id?bound(state.user.id):asGuest();
  if(!state.authLoading) return asGuest();
  const observed=await observeInvitation(url,valid);
  await waitForAccountCheck();
  if(!valid())throw contextError("stale_context");
  const id=state.identityKnown?state.user?.id:null;
  if(id)return bound(id,observed.account===id?observed.data:null);
  // No private data is needed for a guest. Re-read with explicit visitor
  // scope when the observation was made as any authenticated account.
  return asGuest(observed.account===null?observed.data:null);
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
  const hide=()=>{
    n.classList.remove("show");
    n.textContent="";
  };
  const current=timer=setTimeout(hide,4000);
  // A retry can dismiss its own message, never a newer notification.
  return ()=>{if(timer===current){clearTimeout(current);hide();}};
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
export function bindForm(f, fn, { submitDisabled = () => false, pendingText } = {}) {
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
    const saving = pendingText ?? t("正在保存…", "Saving…");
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
        b.disabled = submitDisabled();
        b.replaceChildren(...nodes);
        // Native confirmation may return focus without scrolling its disabled
        // submitter fully into view. Restore only this still-current action.
        if(!b.disabled&&f.isConnected&&b.isConnected&&f.contains(originalFocus)&&
           (document.activeElement===document.body||document.activeElement===b)&&viewDialogReady(b))
          focusVisible(b,{block:"nearest",blockMargin:8});
      }
    }
  });
}
export async function copy(text) {
  const bound=state.accountBoundView,epoch=state.accountEpoch,generation=state.generation;
  const ready=()=>!bound||(state.accountEpoch===epoch&&state.generation===generation&&viewDialogReady());
  if(!ready())return;
  try {
    await navigator.clipboard.writeText(text);
    if(ready())toast(t("已复制", "Copied"));
  } catch {
    if(!ready())return;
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
let confirmationDetailSerial = 0;
export async function confirmAction(
  title,
  detail,
  action = t("确认", "Confirm"),
  cancel = t("取消", "Cancel"),
) {
  if(state.accountBoundView&&!viewDialogReady())return false;
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    // This prompt contains no editable entries; cancellation is always safe.
    d.dataset.confirmCancelSafe="";
    d.setAttribute("aria-label", title);
    // The concise consequence belongs to this specific dialog. A unique
    // reference works even if another confirmation is already open.
    let detailId;
    do {detailId="rl-confirm-detail-"+ ++confirmationDetailSerial;}
    while(document.getElementById(detailId));
    if(String(detail??"").trim())d.setAttribute("aria-describedby",detailId);
    d.innerHTML =
      '<form method="dialog"><h2>' +
      esc(title) +
      '</h2><p id="'+detailId+'">' +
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
  const bound=state.accountBoundView,epoch=state.accountEpoch,generation=state.generation;
  const ready=()=>!bound||(state.accountEpoch===epoch&&state.generation===generation&&viewDialogReady());
  if(!ready())return "cancelled";
  if (canShareInvitation(info, platform)) {
    try {
      await platform.share(info);
      return "shared";
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  if(!ready())return "cancelled";
  await copyText(info.url);
  return "copied";
}

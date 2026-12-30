import { t, locale, explicitLocale, setLocale } from "./i18n.js";
import {
  $,
  $$,
  state,
  api,
  chrome,
  main,
  kicker,
  put,
  linkButton,
  errorPanel,
  go,
} from "./ui.js";
import { setAppShell } from "./app-shell.js";
import { cancelMotion } from "./motion.js";
// A transfer link's capability stays in this document's memory. The fragment
// is removed before any route or account fetch, and never copied into history state.
function captureResponseTransfer() {
  const url=new URL(location.href),path=url.pathname.replace(/\/+$/,"");
  if(!/^\/(p|s)\/[A-Za-z0-9_-]{16,64}$/.test(path))return false;
  const fields=new URLSearchParams(url.hash.slice(1));
  if(!fields.has("response"))return false;
  state.responseTransfer={path,
    code:fields.getAll("response").length===1?fields.get("response"):null,
    ballotId:fields.getAll("ballot").length===1?fields.get("ballot"):null,opening:false};
  url.hash="";
  history.replaceState(history.state,"",url.href);
  return true;
}
captureResponseTransfer();
const moduleView =
  (module, name, ...args) =>
  async (valid) => {
    let loaded;
    try {
      loaded = await module();
    } catch {
      if (valid())
        errorPanel(t("页面没有加载完成。请重新加载。", "The page did not finish loading. Please reload."));
      return;
    }
    if (valid()) return loaded[name](...args, valid);
  };
const home = () => import("./home.js");
const auth = () => import("./auth-ui.js");
const organizer = () => import("./organizer.js");
const poll = () => import("./poll-ui.js");
const signIn = moduleView(auth, "authPage", "login");
const series = () => import("./series-ui.js");
const booking = () => import("./booking-ui.js");
const availability = () => import("./availability-ui.js");
const workspaces = () => import("./workspace-ui.js");

export function resolveRoute(path) {
  const exact = {
    "/": { render: moduleView(home, "home") },
    "/login": { render: signIn },
    "/register": { render: moduleView(auth, "authPage", "register") },
    "/recover": { render: moduleView(auth, "authPage", "recover") },
    "/dashboard": { private: true, render: moduleView(organizer, "dashboard") },
    "/inbox": {
      private: true,
      render: moduleView(() => import("./inbox-ui.js"), "renderInbox"),
    },
    "/busy": {
      private: true,
      render: moduleView(() => import("./busy-ui.js"), "renderBusy"),
    },
    "/calendar": {
      private: true,
      render: moduleView(() => import("./calendar-ui.js"), "renderCalendar"),
    },
    "/new": { private: true, render: moduleView(organizer, "compose") },
    "/account": { private: true, render: moduleView(auth, "accountPage") },
    "/demo": { render: moduleView(poll, "pollPage", null) },
    "/series": {
      private: true,
      render: moduleView(series, "renderSeriesHome"),
    },
    "/series/new": {
      private: true,
      render: moduleView(series, "renderSeriesNew"),
    },
    "/appointment-types": {
      private: true,
      render: moduleView(booking, "renderAppointmentTypes"),
    },
    "/availability": {
      private: true,
      render: moduleView(availability, "renderAvailability"),
    },
    "/bookings": {
      private: true,
      render: moduleView(booking, "renderBookings"),
    },
    "/workspaces": {
      private: true,
      render: moduleView(workspaces, "renderWorkspaces"),
    },
  };
  if (Object.hasOwn(exact, path)) return exact[path];
  const match = path.match(
    /^\/(p|s|book|booking|join|workspaces)\/([A-Za-z0-9_-]{1,300})$/,
  );
  if (!match) return null;
  const [, kind, id] = match;
  if (kind === "p") return { render: moduleView(poll, "pollPage", id) };
  if (kind === "s")
    return { render: moduleView(series, "renderSeriesDetail", id) };
  if (kind === "book")
    return { render: moduleView(booking, "renderBookingPage", id) };
  if (kind === "booking")
    return {
      private: !location.hash,
      render: moduleView(booking, "renderBookingManage", id),
    };
  if (kind === "join")
    return {
      authAware: true,
      render: moduleView(workspaces, "renderWorkspaceInvitation", id),
    };
  return {
    private: true,
    render: moduleView(workspaces, "renderWorkspace", id),
  };
}
function localizeDocument() {
  document.documentElement.lang = locale();
  document.documentElement.dataset.locale = locale();
  const skip = $(".skip");
  if (skip) skip.textContent = t("跳到主要内容", "Skip to main content");
  const desc = $('meta[name="description"]');
  if (desc)
    desc.content = t(
      "发起邀约、安排系列、开放个人预约。",
      "Schedule group meetings, plan a series, and share personal booking links.",
    );
}
localizeDocument();
document.addEventListener("rendeloom:language", localizeDocument);
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const navMemory = new Map(), navDrafts = new Map();
let draftOwner = null;
const accountKey = () => state.user?.id || null;
function alignDraftOwner() {
  if(draftOwner!==accountKey()) { navDrafts.clear(); draftOwner=accountKey(); }
}
function rememberNavigationDraft(entry,saved) {
  navDrafts.delete(entry);
  navDrafts.set(entry,saved);
  while(navDrafts.size>12)navDrafts.delete(navDrafts.keys().next().value);
}
function captureNavigationDraft() {
  alignDraftOwner();
  const source=state.captureDraft;
  if(!source || source.owner!==accountKey())return;
  const draft=source.read();
  if(!draft) { navDrafts.delete(activeEntry);return; }
  rememberNavigationDraft(activeEntry,{owner:accountKey(),path:state.path,data:structuredClone(draft)});
}
function draftAccess(entry,path,restore) {
  return {
    take(kind) {
      alignDraftOwner();
      if(!restore)return null;
      const saved=navDrafts.get(entry);
      navDrafts.delete(entry);
      return saved?.owner===accountKey() && saved.path===path && saved.data?.kind===kind ? saved.data.value : null;
    },
    forget() { navDrafts.delete(entry); },
    forgetUnsubmittedResponse(kind) {
      for(const [key,saved] of navDrafts)
        if(saved.owner===accountKey() && saved.path===path && saved.data.kind===kind &&
          saved.data.value.responseId===null)navDrafts.delete(key);
    },
  };
}
let activeEntry =
    history.state?.rlEntry || crypto.randomUUID?.() || String(Date.now()),
  routing = false;
if (!history.state?.rlEntry)
  history.replaceState(
    { ...history.state, rlEntry: activeEntry },
    "",
    location.href,
  );
const preserve = (focusHref) => {
  const previous = navMemory.get(activeEntry) || {};
  navMemory.set(activeEntry, {
    ...previous,
    y: window.scrollY,
    ...(focusHref ? { focusHref } : {}),
  });
};
window.addEventListener(
  "scroll",
  () => {
    if (!routing) preserve();
  },
  { passive: true },
);
for (const event of ["input", "change"]) {
  document.addEventListener(event, (e) => {
    if (e.target.closest?.("#main form")) state.formTouched = true;
  });
}
const pendingHTML = (privatePage) =>
  '<section class="wrap page pending-page" aria-hidden="true"><div class="pending-top"><i></i><i></i></div><div class="pending-body ' +
  (privatePage ? "pending-private" : "") +
  '" aria-hidden="true"><div><i></i><i></i><i></i></div></div></section>';
const pathOf = (url) => url.pathname.replace(/\/+$/, "") || "/";
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href]");
  if (
    !a ||
    e.button !== 0 ||
    e.defaultPrevented ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    a.target ||
    a.hasAttribute("download")
  )
    return;
  if(a.classList.contains("skip")&&a.getAttribute("href")==="#main"){
    e.preventDefault();
    main().focus({preventScroll:true});
    main().scrollIntoView({block:"start",behavior:"instant"});
    return;
  }
  const url = new URL(a.href);
  if (url.origin !== location.origin || url.hash || !resolveRoute(pathOf(url)))
    return;
  e.preventDefault();
  preserve(a.getAttribute("href"));
  go(pathOf(url) + url.search);
});
async function route({ initial = false, restore = null, historyReturn=false } = {}) {
  routing = true;
  state.formTouched = false;
  state.translateVote = null;
  state.captureDraft=null;
  const token = ++state.generation,
    valid = () => token === state.generation;
  const path = pathOf(location),
    view = resolveRoute(path);
  state.path = path;
  if(state.responseTransfer){
    if(state.responseTransfer.path!==path ||
      (state.responseTransfer.entry!==undefined && state.responseTransfer.entry!==activeEntry))state.responseTransfer=null;
    else state.responseTransfer.entry=activeEntry;
  }
  state.navigationDraft=draftAccess(activeEntry,path,historyReturn);
  chrome();
  setAppShell(path, !!view?.private && !!state.user);
  main().setAttribute("aria-busy", "true");
  const loadingStatus=$("#page-loading-status");
  if(loadingStatus)loadingStatus.textContent=t("正在加载页面","Loading page");
  cancelMotion(main());
  main().innerHTML = pendingHTML(!!view?.private);
  window.scrollTo(0, 0);
  try {
    // Another tab may have signed out or signed in since the draft was left.
    // Check identity before exposing remembered private entries; no extra read
    // is needed when opening a fresh route or returning to a page without a draft.
    if(historyReturn && navDrafts.has(activeEntry)) {
      try {
        await authReady;
        if(!valid())return;
        const {user}=await api("/api/me");
        if(!valid())return;
        authError=null;
        if((user?.id||null)!==accountKey()){
          state.user=user||null;alignDraftOwner();
          chrome();setAppShell(path,!!view?.private&&!!state.user);
        }
      } catch {
        if(!valid())return;
        errorPanel(t("暂时无法确认当前账户。未提交内容已保留，请重新加载后继续。","The current account could not be checked. Your unsent entries are kept. Retry to continue."));
        $("#again").onclick=()=>route({restore,historyReturn:true});
        return;
      }
    }
    if (view?.private) {
      await authReady;
      if (!valid()) return;
      if (authError && !state.user)
        throw Error(
          t(
            "暂时无法确认登录状态。请检查网络后重新加载。",
            "Could not check your session. Check your connection and reload.",
          ),
        );
      if (!state.user) {
        history.replaceState(
          { ...history.state },
          "",
          "/login?next=" + encodeURIComponent(path + location.search),
        );
        setAppShell(path, false);
        await signIn(valid);
      } else {
        setAppShell(path, true);
        await view.render(valid);
      }
    } else if (view) {
      if (view.authAware) {
        await authReady;
        if (!valid()) return;
      }
      await view.render(valid);
    } else
      put(
        '<section class="wrap narrow page">' +
          kicker("404") +
          "<h1>" +
          t("没有找到这一页", "Page not found") +
          "</h1><p>" +
          t(
            "请检查链接是否完整，或从首页重新开始。",
            "Check the link, or return to the home page.",
          ) +
          "</p>" +
          linkButton("/", t("回到首页", "Back to home")) +
          "</section>",
        t("页面不存在", "Page not found"),
      );
    if (valid() && !initial) {
      const prior = restore?.focusHref
        ? $$("#main a[href]").find(
            (a) => a.getAttribute("href") === restore.focusHref,
          )
        : null;
      (prior || main()).focus({ preventScroll: true });
      if (restore) window.scrollTo(0, restore.y || 0);
    }
  } catch (e) {
    if (!valid()) return;
    if (e.status === 401) {
      state.user = null;
      chrome();
      setAppShell(path, false);
      history.replaceState(
        { ...history.state },
        "",
        "/login?next=" + encodeURIComponent(path + location.search),
      );
      await signIn(valid);
    } else {
      errorPanel(e.message);
      if((historyReturn && navDrafts.has(activeEntry)) || state.responseTransfer)
        $("#again").onclick=()=>route({restore,historyReturn});
    }
  } finally {
    if (valid()) {
      if(loadingStatus)loadingStatus.textContent="";
      main().setAttribute("aria-busy","false");
      routing = false;
      preserve();
    }
  }
}
state.authLoading = true;
let authError = null;
const authReady = api("/api/me")
  .then(({ user }) => {
    if (!state.user) state.user = user;
  })
  .catch((e) => {
    authError = e;
  })
  .finally(() => {
    state.authLoading = false;
    chrome();
  });
state.authReady=authReady;
function historyNavigation(e,hashOnly=false) {
  const transfer=captureResponseTransfer();
  if(hashOnly && !transfer)return;
  // Some browsers dispatch both events for a fragment navigation. Once the
  // transfer URL has been consumed, a second notification for its same
  // entry must not start another route and interrupt the confirmation.
  if(!transfer && e.isTrusted && state.responseTransfer?.entry===activeEntry &&
    history.state?.rlEntry===activeEntry && pathOf(location)===state.path)return;
  captureNavigationDraft();
  const previous=activeEntry;
  const explicit = explicitLocale(location.search);
  if (explicit && explicit !== locale()) {
    if(!resolveRoute(pathOf(location))) { location.reload(); return; }
    setLocale(explicit,{inPlace:true});
    document.dispatchEvent(new Event("rendeloom:language"));
    $("#foot")?.replaceChildren();
  }
  if (!routing) preserve();
  // Entering a transfer fragment on the same invitation ordinarily creates a
  // history entry. Keep the unfinished local response in that entry as well;
  // it must still pass the normal account and response-identity checks.
  const sameInvitation=transfer && state.path===state.responseTransfer.path;
  const existing=history.state?.rlEntry;
  const entry=existing && !(sameInvitation && existing===previous)
    ? existing : crypto.randomUUID?.() || String(Date.now())+"-"+Math.random();
  if(existing!==entry)
    history.replaceState({...history.state,rlEntry:entry},"",location.href);
  if(sameInvitation && entry!==previous){
    const saved=navDrafts.get(previous);
    if(saved?.owner===accountKey() && saved.path===state.responseTransfer.path &&
      ["vote-poll","vote-series"].includes(saved.data.kind))
      rememberNavigationDraft(entry,structuredClone(saved));
  }
  activeEntry=entry;
  const historyReturn=e.isTrusted || sameInvitation;
  const restore=historyReturn?navMemory.get(entry):null;
  route({restore,historyReturn});
}
window.addEventListener("popstate",e=>historyNavigation(e));
window.addEventListener("hashchange",e=>historyNavigation(e,true));
await route({ initial: true });

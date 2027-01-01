import { t, locale, explicitLocale, setLocale } from "./i18n.js";
import {
  $,
  $$,
  state,
  api,
  setAuthenticatedUser,
  waitForAccountCheck,
  chrome,
  main,
  kicker,
  put,
  linkButton,
  errorPanel,
  go,
  toast,
} from "./ui.js";
import { setAppShell } from "./app-shell.js";
import { cancelMotion } from "./motion.js";
import { focusVisible } from "./mobile-flow.js";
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
      private: !new URLSearchParams(location.hash.slice(1)).has("key"),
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
// History can restore an actual focus without the browser retaining its
// keyboard-visible heuristic. Keep only the current input modality; an
// explicit list restoration can then preserve the existing focus indicator.
let keyboardNavigation=false,pointerEpoch=0,listKeyboardFocus=null;
function clearListKeyboardFocus(){
  const prior=listKeyboardFocus;listKeyboardFocus=null;
  if(prior){
    prior.removeEventListener("blur",clearListKeyboardFocus);
    prior.removeAttribute("data-list-keyboard-focus");
  }
}
document.addEventListener("keydown",event=>{
  if(event.isTrusted&&!event.isComposing&&
    !["Shift","Control","Alt","Meta","CapsLock","NumLock","ScrollLock"].includes(event.key))
    keyboardNavigation=true;
},true);
document.addEventListener("pointerdown",event=>{
  if(!event.isTrusted)return;
  keyboardNavigation=false;pointerEpoch++;clearListKeyboardFocus();
},{capture:true,passive:true});
const keyboardRestoreIntent=()=>keyboardNavigation?pointerEpoch:null;
const retryKeyboardIntent=event=>event.isTrusted?keyboardRestoreIntent():null;
function focusListReturn(element,options,intent){
  const focused=focusVisible(element,options);
  if(focused&&intent!==null&&intent===pointerEpoch&&keyboardNavigation&&
    element.matches("a.activity-list-row,#search,#series-search,[data-team-archived]")){
    clearListKeyboardFocus();
    listKeyboardFocus=element;
    element.setAttribute("data-list-keyboard-focus","");
    element.addEventListener("blur",clearListKeyboardFocus,{once:true});
  }
  return focused;
}
let draftOwner=null,deferredAppointmentSettlement=null;
const editorDrafts=new Map(),editorKinds={"/availability":"availability","/appointment-types":"appointment-type"};
function preventEditorLoss(event){
  if(!editorDrafts.size)return;
  event.preventDefault();
  event.returnValue="";
}
function setEditorDraft(kind,value){
  if(value)editorDrafts.set(kind,value);else editorDrafts.delete(kind);
  if(editorDrafts.size)window.addEventListener("beforeunload",preventEditorLoss);
  else window.removeEventListener("beforeunload",preventEditorLoss);
}
const accountKey = () => state.user?.id || null;
function alignDraftOwner() {
  if(draftOwner!==accountKey()) {
    clearListKeyboardFocus();
    navDrafts.clear();editorDrafts.clear();deferredAppointmentSettlement=null;window.removeEventListener("beforeunload",preventEditorLoss);
    draftOwner=accountKey();
  }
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
  const editorKind=editorKinds[state.path];
  if(editorKind){
    // One editor per account and tool; keep only its latest dirty copy,
    // independent of older browser history entries.
    if(state.identityKnown)setEditorDraft(editorKind,draft?.kind===editorKind?{owner:accountKey(),value:structuredClone(draft.value)}:null);
    return;
  }
  if(!draft) { navDrafts.delete(activeEntry);return; }
  rememberNavigationDraft(activeEntry,{owner:accountKey(),path:state.path,data:structuredClone(draft)});
}
function draftAccess(entry,path,restore) {
  const editorKind=editorKinds[path];
  function saveEditor(kind,value){
    alignDraftOwner();
    if(editorKind!==kind||state.path!==path||activeEntry!==entry||!state.identityKnown||
      !accountKey()||state.captureDraft?.owner!==accountKey())return;
    setEditorDraft(kind,value?{owner:accountKey(),value:structuredClone(value)}:null);
  }
  return {
    take(kind) {
      alignDraftOwner();
      if(kind===editorKind){
        const saved=editorDrafts.get(kind);
        if(!state.identityKnown||!accountKey()||saved?.owner!==accountKey())return null;
        return structuredClone(saved.value);
      }
      if(!restore)return null;
      const saved=navDrafts.get(entry);
      navDrafts.delete(entry);
      return saved?.owner===accountKey() && saved.path===path && saved.data?.kind===kind ? saved.data.value : null;
    },
    forget() {
      navDrafts.delete(entry);
      if(editorKind&&editorDrafts.get(editorKind)?.owner===accountKey())setEditorDraft(editorKind,null);
    },
    saveAvailability(value){saveEditor("availability",value);},
    saveAppointmentType(value){saveEditor("appointment-type",value);},
    // A write may finish after its old editor has been replaced. Its result
    // can settle only the still-matching operation under the original owner.
    settleAppointmentType(owner,token,value,outcome){
      alignDraftOwner();
      const current=editorDrafts.get("appointment-type");
      if(path!=="/appointment-types"||owner!==accountKey()||current?.owner!==owner||
        current.value.operation?.token!==token)return false;
      setEditorDraft("appointment-type",value?{owner,value:structuredClone(value)}:null);
      if(state.path==="/appointment-types"){
        const result={token,value:value?structuredClone(value):null,outcome};
        if(state.identityKnown)state.onAppointmentDraftSettled?.(result);
        else deferredAppointmentSettlement={owner,result};
      }
      return true;
    },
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
    y: accountOverlay?.pageScroll.y ?? window.scrollY,
    owner:state.identityKnown?accountKey():previous.owner,
    ...(focusHref ? { focusHref } : {}),
  });
};
window.addEventListener(
  "scroll",
  () => {
    if (!routing && !accountOverlay) preserve();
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
async function route({ initial = false, restore = null, historyReturn=false,identityVerified=false,keyboardRestore=null } = {}) {
  routing = true;
  clearListKeyboardFocus();
  releaseAccountOverlay({discard:true});
  state.formTouched = false;
  state.translateVote = null;
  state.translateRoute=null;
  state.onAccountChanged=null;
  state.onAppointmentDraftSettled=null;
  state.captureDraft=null;
  const token = ++state.generation,
    valid = () => token === state.generation;
  const path = pathOf(location),
    view = resolveRoute(path);
  state.path = path;
  state.accountBoundView=!!view?.private;
  if(state.responseTransfer){
    if(state.responseTransfer.path!==path ||
      (state.responseTransfer.entry!==undefined && state.responseTransfer.entry!==activeEntry))state.responseTransfer=null;
    else state.responseTransfer.entry=activeEntry;
  }
  state.navigationDraft=draftAccess(activeEntry,path,historyReturn);
  const listFocus=path==="/dashboard"?"#search":path==="/series"?"#series-search":
    /^\/workspaces\/[A-Za-z0-9_-]+$/.test(path)?'[data-team-archived][aria-pressed="true"]':null;
  if(path==="/availability"||listFocus)state.translateRoute=async next=>{
    if(!valid()||!state.identityKnown||!state.user)return false;
    if($("#main form[aria-busy=true]"))return true;
    captureNavigationDraft();
    const languageReturn=listFocus?{y:window.scrollY,owner:accountKey(),languageSwitch:true}:null;
    setLocale(next,{inPlace:true});
    document.dispatchEvent(new Event("rendeloom:language"));
    $("#foot")?.replaceChildren();
    const translated=route(listFocus?{restore:languageReturn,historyReturn:true}:{}),generation=state.generation;
    await translated;
    if(state.generation===generation&&state.path===path)$("#language-switch")?.focus({preventScroll:true});
    return true;
  };
  chrome();
  setAppShell(path, !!view?.private && state.identityKnown && !!state.user);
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
    if(historyReturn && navDrafts.has(activeEntry) && !identityVerified) {
      await waitForAccountCheck();
      if(!valid())return;
      const checked=await checkAccount({react:false});
      if(!valid())return;
      if(!checked.known) {
        errorPanel(t("暂时无法确认当前账户。未提交内容已保留，请重新加载后继续。","The current account could not be checked. Your unsent entries are kept. Retry to continue."));
        $("#again").onclick=event=>route({restore,historyReturn:true,keyboardRestore:retryKeyboardIntent(event)});
        return;
      }
      setAppShell(path,!!view?.private&&!!state.user);
    }
    if (view?.private) {
      await waitForAccountCheck();
      if (!valid()) return;
      if (!state.identityKnown) {
        errorPanel(t("暂时无法确认登录状态。请检查网络后重新加载。","Could not check your session. Check your connection and reload."));
        $("#again").onclick=async event=>{
          const intent=retryKeyboardIntent(event);
          await checkAccount({react:false});if(valid())route({restore,historyReturn,keyboardRestore:intent});
        };
        return;
      }
      if (!state.user) {
        history.replaceState(
          { ...history.state },
          "",
          "/login?next=" + encodeURIComponent(path + location.search),
        );
        state.accountBoundView=false;
        setAppShell(path, false);
        await signIn(valid);
      } else {
        setAppShell(path, true);
        await view.render(valid);
      }
    } else if (view) {
      if (view.authAware) {
        await waitForAccountCheck();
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
      if(listFocus&&restore){
        const sameAccount=state.identityKnown&&restore.owner===accountKey();
        if(sameAccount&&restore.languageSwitch)window.scrollTo(0,restore.y||0);
        else if(sameAccount&&prior){
          window.scrollTo(0,restore.y||0);
          focusListReturn(prior,{block:"center",blockMargin:8},keyboardRestore);
        }else{
          // The old event may be removed, moved out of the filter, or no
          // longer accessible. Restore no stale row or another account's scroll.
          window.scrollTo(0,0);
          const fallback=$(listFocus);
          if(fallback)focusListReturn(fallback,{block:"nearest",blockMargin:8},sameAccount?keyboardRestore:null);
          else main().focus({preventScroll:true});
        }
      }else{
        (prior || main()).focus({ preventScroll: true });
        if (restore) window.scrollTo(0, restore.y || 0);
      }
    }
  } catch (e) {
    if (!valid()) return;
    if (e.status === 401) {
      setAuthenticatedUser(null,{announce:false});
      chrome();
      state.accountBoundView=false;
      setAppShell(path, false);
      history.replaceState(
        { ...history.state },
        "",
        "/login?next=" + encodeURIComponent(path + location.search),
      );
      await signIn(valid);
    } else {
      errorPanel(e.message);
      if((historyReturn && (navDrafts.has(activeEntry)||(listFocus&&restore))) || state.responseTransfer ||
        (editorKinds[path]&&editorDrafts.get(editorKinds[path])?.owner===accountKey()))
        $("#again").onclick=event=>route({restore,historyReturn,keyboardRestore:retryKeyboardIntent(event)});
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
// Account-change signals contain no account identity, credentials or data.
// Re-read the authenticated account from the server before unlocking any UI.
let accountCheck=null, checkVersion=0, accountOverlay=null;
let accountChannel=null;
try { accountChannel=new BroadcastChannel("rendeloom-account-context"); } catch {}
function announceAccountChange() {
  if(accountChannel) accountChannel.postMessage("changed");
  else try {
    localStorage.setItem("rl:account-context",crypto.randomUUID?.()||String(Date.now())+Math.random());
    localStorage.removeItem("rl:account-context");
  } catch {}
}
function suspendAccountView() {
  if(!state.accountBoundView || accountOverlay) return;
  const dialogs=$$("dialog[open]"),top=dialogs.at(-1),active=document.activeElement;
  // A user may have scrolled away from the focused field. Do not pull that
  // off-screen focus back into view and destroy their reading position.
  const rect=active?.getBoundingClientRect();
  const hit=rect&&rect.width&&rect.height&&rect.top>=0&&rect.left>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight
    ?document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2):null;
  const focus=hit&&(hit===active||active.contains(hit))?active:null;
  const nodes=[main(),$("#app-navigation"),$("#head"),$("#foot"),$("#toast"),...dialogs.filter(d=>d!==top)].filter(Boolean);
  const pageScroll={x:window.scrollX,y:window.scrollY};
  // Removing old private layout must not change the same account's place in
  // a long form or an open, independently scrolled dialog when it returns.
  const scrollContainers=[],seen=new Set();
  for(const root of [...nodes,...dialogs])for(const node of [root,...root.querySelectorAll("*")]) {
    if(seen.has(node))continue;
    seen.add(node);
    if(node.scrollTop||node.scrollLeft)scrollContainers.push({node,x:node.scrollLeft,y:node.scrollTop});
  }
  const previous=nodes.map(node=>({node,visibility:node.style.visibility,display:node.style.display,inert:node.inert}));
  // Inert and visibility alone do not remove descendants from all engines'
  // full-page rendering. Remove the old layout entirely until reverified.
  previous.forEach(({node})=>{node.style.display="none";node.style.visibility="hidden";node.inert=true;});
  // Keep the top-layer dialog operable for an account-check retry without
  // exposing or removing its original form and private content.
  if(top)for(const node of Array.from(top.children)){
    previous.push({node,visibility:node.style.visibility,display:node.style.display,inert:node.inert});
    node.style.display="none";node.inert=true;
  }
  const guard=document.createElement("section");
  guard.className="account-check"+(top?" in-dialog":"");guard.id="account-check";guard.tabIndex=-1;
  guard.innerHTML='<div class="panel"><h2 id="account-check-title">'+t("正在确认账户","Checking your account")+'</h2><p id="account-check-description" role="status">'+t("正在确认当前登录状态。","Checking your current session.")+'</p></div>';
  const attributes=["aria-label","aria-labelledby","aria-describedby"],
    topMeta=top?Object.fromEntries(attributes.map(key=>[key,top.getAttribute(key)])):null,
    accessible=top||guard;
  accessible.removeAttribute("aria-label");
  accessible.setAttribute("aria-labelledby","account-check-title");
  accessible.setAttribute("aria-describedby","account-check-description");
  if(top)top.prepend(guard);else{
    guard.setAttribute("role","dialog");guard.setAttribute("aria-modal","true");
    document.body.append(guard);
  }
  // The fixed fallback is a temporary modal too; the rest of the document
  // is inert, and keyboard focus cannot escape to visually hidden content.
  guard.addEventListener("keydown",e=>{
    if(e.key!=="Tab")return;
    const controls=$$("button:not(:disabled),a[href]",guard).filter(node=>node.getClientRects().length);
    if(!controls.length){e.preventDefault();e.stopPropagation();guard.focus({preventScroll:true});return;}
    const first=controls[0],last=controls.at(-1),active=document.activeElement;
    if((e.shiftKey&&active===first)||(!e.shiftKey&&active===last)||active===guard){
      e.preventDefault();e.stopPropagation();(e.shiftKey?last:first).focus({preventScroll:true});
    }
  });
  const keepDialog=e=>{
    e.preventDefault();
    // Do not dismiss an unverified account view. A pure confirmation may
    // remember Escape, unlike an editor with entries that must be preserved.
    if(accountOverlay?.top===top && top?.hasAttribute("data-confirm-cancel-safe"))
      accountOverlay.cancelConfirmation=true;
  };
  top?.addEventListener("cancel",keepDialog);
  accountOverlay={previous,guard,focus,top,topMeta,keepDialog,pageScroll,scrollContainers};
  guard.focus({preventScroll:true});
}
function releaseAccountOverlay({discard=false,verified=false}={}) {
  const overlay=accountOverlay;accountOverlay=null;
  if(!overlay)return;
  overlay.top?.removeEventListener("cancel",overlay.keepDialog);
  if(discard) {
    for(const d of $$("dialog[open]"))d.close("cancel");
    const oldToast=$("#toast");if(oldToast){oldToast.textContent="";oldToast.classList.remove("show");}
  }
  if(overlay.top&&overlay.topMeta)for(const [key,value] of Object.entries(overlay.topMeta))
    if(value===null)overlay.top.removeAttribute(key);else overlay.top.setAttribute(key,value);
  overlay.previous.forEach(({node,visibility,display,inert})=>{node.style.visibility=visibility;node.style.display=display;node.inert=inert;});
  overlay.guard.remove();
  if(!discard) {
    if(overlay.focus?.isConnected)overlay.focus.focus({preventScroll:true});
    for(const {node,x,y} of overlay.scrollContainers)if(node.isConnected){node.scrollLeft=x;node.scrollTop=y;}
    window.scrollTo({left:overlay.pageScroll.x,top:overlay.pageScroll.y,behavior:"instant"});
    // Only the reverified account may restore this prompt. Close it with a
    // cancellation result, never a confirmation or an unverified dismissal.
    if(verified && overlay.cancelConfirmation && overlay.top?.open && overlay.top.hasAttribute("data-confirm-cancel-safe"))
      overlay.top.close("cancel");
  }
}
function showAccountCheckFailure() {
  if(!accountOverlay)return;
  const guard=accountOverlay.guard;
  guard.innerHTML='<div class="panel"><h2 id="account-check-title">'+t("暂时无法确认账户","Could not check your account")+'</h2><p id="account-check-description" role="status">'+t("当前内容已保留。请重新核对登录状态后继续。","Your entries are kept. Check your session again to continue.")+'</p><div class="actions"><button type="button" class="btn primary">'+t("重新核对","Check again")+'</button><a class="btn quiet" href="/">'+t("回到首页","Back to home")+'</a></div></div>';
  $("button",guard).onclick=()=>checkAccount({suspend:true,react:true});
  $("button",guard).focus({preventScroll:true});
}
window.addEventListener("rl:account-updated",e=>{
  alignDraftOwner();
  if(deferredAppointmentSettlement&&state.identityKnown){
    const pending=deferredAppointmentSettlement;deferredAppointmentSettlement=null;
    const receiver=state.onAppointmentDraftSettled;
    queueMicrotask(()=>{
      if(pending.owner===accountKey()&&state.identityKnown&&state.path==="/appointment-types"&&state.onAppointmentDraftSettled===receiver)
        receiver?.(pending.result);
    });
  }
  if(e.detail.announce)announceAccountChange();
});
function checkAccount({suspend=false,react=true,initial=false,force=false,signedOutDestination=null,announce=false}={}) {
  if(suspend) {
    // Hide old account data until this real identity check settles; the DOM
    // and unsent fields remain intact when the same account returns.
    window.dispatchEvent(new Event("rl:account-check-start"));
    suspendAccountView();state.identityKnown=false;chrome();
  }
  if(accountCheck&&!force)return accountCheck;
  const version=++checkVersion,epoch=state.accountEpoch,prior=accountKey();
  if(initial)state.authLoading=true;
  const pending=(async()=>{
    try {
      const {user}=await api("/api/me", "GET", undefined, 8000);
      if(version!==checkVersion || epoch!==state.accountEpoch)return {known:state.identityKnown,user:state.user,changed:false};
      const changed=(user?.id||null)!==prior;
      const bound=state.accountBoundView,discard=changed&&react&&bound;
      if(discard){
        // Invalidate handlers before exposing the newly verified account.
        ++state.generation;state.translateVote=null;state.captureDraft=null;
        releaseAccountOverlay({discard:true});
        cancelMotion(main());main().replaceChildren();
      }
      setAuthenticatedUser(user,{announce});
      state.authLoading=false;chrome();
      if(discard){
        setAppShell(state.path,false);
        // Only a verified signed-out state may choose the auth action's
        // destination; another signed-in account keeps the current page.
        if(!user && ["/","/login"].includes(signedOutDestination))
          history.replaceState({...history.state},"",signedOutDestination);
        const updated=route({identityVerified:true}),generation=state.generation;
        void updated.then(()=>{if(state.generation===generation)toast(t("登录账号已更换，页面已更新。","Your signed-in account changed. The page has been updated."));});
      } else if(changed&&react)state.onAccountChanged?.();
      else if(bound && state.user && !routing && resolveRoute(state.path)?.private) {
        setAppShell(state.path,true);
      }
      // Restore the old scroll only after the verified header and rail have
      // settled, so their layout cannot shift the recorded position.
      if(!discard)releaseAccountOverlay({verified:!changed});
      return {known:true,user:state.user,changed};
    } catch(e) {
      if(version!==checkVersion || epoch!==state.accountEpoch)return {known:state.identityKnown,user:state.user,changed:false};
      state.identityKnown=false;
      showAccountCheckFailure();
      return {known:false,user:null,changed:false};
    } finally {
      if(version===checkVersion){state.authLoading=false;chrome();}
    }
  })();
  accountCheck=pending;state.authReady=pending;
  pending.finally(()=>{if(accountCheck===pending)accountCheck=null;});
  return pending;
}
state.recheckAccount=(options={})=>checkAccount({react:false,force:true,...options});
const accountSignal=()=>checkAccount({suspend:true,react:true,force:true});
if(accountChannel)accountChannel.onmessage=e=>{if(e.data==="changed")accountSignal();};
window.addEventListener("storage",e=>{if(e.key==="rl:account-context"&&e.newValue)accountSignal();});
window.addEventListener("rl:account-context-invalid",accountSignal);
// Focus and restored tabs also verify when a cookie changed without a signal.
let wasAway=false;
function visibleCheck(){
  if(document.hidden || !wasAway)return;
  wasAway=false;accountSignal();
}
window.addEventListener("blur",()=>{wasAway=true;});
window.addEventListener("focus",visibleCheck);
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="hidden")wasAway=true;else visibleCheck();
});
window.addEventListener("pageshow",e=>{if(e.persisted)accountSignal();});
checkAccount({initial:true,react:false});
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
  route({restore,historyReturn,keyboardRestore:e.isTrusted?keyboardRestoreIntent():null});
}
window.addEventListener("popstate",e=>historyNavigation(e));
window.addEventListener("hashchange",e=>historyNavigation(e,true));
await route({ initial: true });

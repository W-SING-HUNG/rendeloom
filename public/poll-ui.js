import { personalComparisonControl, bindPersonalComparison } from "./invitation-calendar.js";
import { t as rlText, locale, publicLink } from "./i18n.js";
import { compactDisclosureOpen, bindCompactDisclosure, rememberCompactDisclosure, revealRecordedResponse, focusVisible } from "./mobile-flow.js";
import {
  $,
  $$,
  put,
  ic,
  kicker,
  esc,
  api,
  invitationScope,
  state,
  go,
  bindForm,
  errbox,
  formError,
  toast,
  linkButton,
  durationLabel,
  day,
  occurrenceDateTime,
  occurrenceClock,
  zones,
  TZ,
  copy,
  confirmAction,
  canShareInvitation,
  shareInvitation,
} from "./ui.js";
import {
  eventLabel,
  repliesOpen,
  replyNotice,
  readOnlyResponses,
  lifecyclePanel,
  bindLifecycle,
  shareText,
} from "./lifecycle-ui.js";
import { responseProgress, bindResponseProgress, ballotFormData, bindBallotForm, recordedResponse } from "./response-progress.js";
import { voteMatrixRows } from "./vote-matrix.js";
import { restoredMessage } from "./compose-draft.js";
import { transferAction, bindResponseTransfer } from "./response-transfer-entry.js";
import { bindCandidateEditor, candidateAction, candidateCounts, candidateRisk, pendingSlots, responseHeading, responseGroups, candidateProfile, bindCandidateProfile, respondableSlots, pastResponses, activeDraft, isFutureCandidate } from "./candidate-ui.js";
const symbols = { yes: "check", maybe: "maybe", no: "no" };
let demoBallot = null;
function tallyDemo(original) {
  const r = structuredClone(original);
  if (!demoBallot) return r;
  r.mine = structuredClone(demoBallot);
  r.poll.responseCount++;
  for (let s of r.ranking) s[demoBallot.choices[s.slotId]]++;
  r.ranking.sort(
    (a, b) =>
      a.requiredNo - b.requiredNo ||
      a.requiredMaybe - b.requiredMaybe ||
      a.no - b.no ||
      b.yes - a.yes ||
      String(r.poll.slots.find((s) => s.id === a.slotId)?.start).localeCompare(
        String(r.poll.slots.find((s) => s.id === b.slotId)?.start),
      ),
  );
  return r;
}
const detailFields = ["title", "description", "location"];
export function detailValues(value) {
  return Object.fromEntries(
    detailFields.map((key) => [key, String(value[key] ?? "")]),
  );
}
export function detailsPayload(form, original) {
  const next = detailValues(form);
  for (const key of detailFields) next[key] = next[key].trim().normalize("NFC");
  if (!next.title) throw Error(rlText("请填写邀约标题。", "Enter a title for this group poll."));
  for (const [key, max, label] of [
    ["title", 120, rlText("邀约标题", "Poll title")],
    ["description", 1000, rlText("活动说明", "Description")],
    ["location", 180, rlText("地点", "Location")],
  ]) {
    if (Array.from(next[key]).length > max)
      throw Error(label + rlText("最多填写 ", " can contain up to ") + max + rlText(" 个字符。", " characters."));
  }
  return { ...next, previous: detailValues(original) };
}
// Keep the chosen view for same-account history returns, never in a
// share URL or on-disk account record. Page/order are public display settings.
const resultViewMemory = new Map();
export async function pollPage(id, valid = () => true) {
  const navigation=state.navigationDraft;
  const demo = id === null,
    base = demo ? "" : "/api/polls/" + encodeURIComponent(id);
  let scope=demo?null:await invitationScope(base,valid);
  let current=demo?await api("/demo-data.json"):scope.data;
  if (!valid()) return;
  const visitorRequest=scope?.visitor;
  let needsAccountReview=!demo&&(!state.identityKnown||scope.review);
  const setViewScope=()=>{if(!demo&&valid())state.accountBoundView=!!scope?.account&&(!!current.isOwner||!!current.workspace);};
  setViewScope();
  const original = demo ? current : null;
  const guestShareState = { compactOpen: false }, ballotHistory = {};
  const resultPageSize = 8, resultKey = id || "demo", historyEntry = history.state?.rlEntry;
  const audience = () => current.isOwner ? "organizer" : "participant";
  const accountIdentity = () => state.identityKnown ? state.user?.id || null : undefined;
  const storedView = resultViewMemory.get(historyEntry);
  const sameContext = storedView?.key === resultKey && storedView.audience === audience() &&
    storedView.account === accountIdentity() && storedView.epoch === state.accountEpoch;
  const preference = history.state?.pollResults;
  const storedResults = preference?.key === resultKey && preference.audience === audience() &&
    (!storedView || sameContext) ? preference : null;
  let resultPage = Number.isSafeInteger(storedResults?.page) && storedResults.page >= -1 ? storedResults.page : 0,
    resultOrder = storedResults?.order === "time" ? "time" : "rank";
  const rememberResults = () => {
    if (!valid()) return;
    history.replaceState({...history.state, pollResults:{key:resultKey,audience:audience(),page:resultPage,order:resultOrder}}, "", location.href);
    if (historyEntry && accountIdentity() !== undefined) {
      resultViewMemory.delete(historyEntry);
      resultViewMemory.set(historyEntry,{key:resultKey,audience:audience(),account:accountIdentity(),epoch:state.accountEpoch,view:tab});
      while (resultViewMemory.size > 24) resultViewMemory.delete(resultViewMemory.keys().next().value);
    }
  };
  if (demo) current = tallyDemo(original);
  let zone = TZ,
    tab =
      current.poll.status === "final" ? "results" :
      sameContext && (storedView.view === "vote" || storedView.view === "results") ? storedView.view :
      current.isOwner ? "results" : "vote",
    draft = null,
    detailsDraft = null, answeredExpanded = false, profileExpanded = false, pastExpanded = false, candidateDraftStale = false,
    recoveredDraft=false, responseChangedNotice="";
  const responseId=()=>current.mine?.id||null;
  const savedName=()=>current.mine?.name || (scope?.host?state.user?.name:"") || "";
  const savedDraft=()=>activeDraft(current.poll,current.mine?.choices);
  const remembered=!demo ? navigation?.take("vote-poll") : null;
  if(remembered && repliesOpen(current.poll) && remembered.responseId===responseId()){
    draft={name:remembered.name,choices:activeDraft(current.poll,current.mine?.choices,remembered.choices)};
    zone=remembered.zone||zone;
    tab=remembered.tab==="results"?"results":remembered.tab==="host"&&current.isOwner?"host":"vote";
    answeredExpanded=!!remembered.answeredExpanded;profileExpanded=!!remembered.profileExpanded;pastExpanded=!!remembered.pastExpanded;
    recoveredDraft=true;
  }
  const markResponseChanged=(previousId)=>{
    draft=null;candidateDraftStale=false;recoveredDraft=false;navigation?.forget();
    responseChangedNotice=previousId && !responseId()
      ? rlText("这份回应已不在此设备。请在持有它的设备修改；如需另行参与，可重新填写。","This response is no longer on this device. Edit it on the device that holds it, or start a new response.")
      : rlText("此设备上的回应已变更。请核对当前回应再操作。","The response on this device has changed. Review the current response before editing.");
  };
  const reload = async (options={}) => {
    const previousId=responseId();
    current = demo ? tallyDemo(original) : await scope.read(base);
    if(!demo && scope.account)scope=current.isOwner?{...scope,host:scope.read}
      :current.workspace?{...scope,host:null}:{...scope,host:null,account:null,read:visitorRequest};
    setViewScope();
    const identityChanged=previousId!==responseId();
    if(options.accountRecovered&&valid()){
      // Choices entered before the account could be identified cannot be
      // attributed to the now verified account.
      draft=null;recoveredDraft=false;candidateDraftStale=false;navigation?.forget();
      if(state.captureDraft)state.captureDraft.owner=state.user?.id||null;
      if(options.hadUnverifiedDraft)responseChangedNotice=rlText("先前未确认账户时填写的回应未保留，请重新填写。","Choices entered before your account was confirmed were not retained. Please review your response.");
    }else{
      if(identityChanged && draft)markResponseChanged(previousId);
      if (draft) draft = { ...draft, choices:activeDraft(current.poll,current.mine?.choices,draft.choices) };
    }
    if (valid()) {
      const active = document.activeElement,
        within = active?.closest("#main") || active === document.body;
      draw();
      if (within) $('[data-tab="' + tab + '"]')?.focus({ preventScroll: true });
    }
    return identityChanged;
  };
  function capture() {
    let f = $("#vote");
    if (!f) return;
    let fd = ballotFormData(f);
    draft = {
      name: fd.get("name") || "",
      choices: Object.fromEntries(
        respondableSlots(current.poll)
          .filter((s) => fd.has("s:" + s.id))
          .map((s) => [s.id, fd.get("s:" + s.id)]),
      ),
    };
  }
  if(!demo)state.captureDraft={owner:state.user?.id||null,read:()=>{
    if(!valid() || !repliesOpen(current.poll))return null;
    capture();
    if(!draft)return null;
    const choices=activeDraft(current.poll,draft.choices);
    if(draft.name===savedName() && JSON.stringify(choices)===JSON.stringify(savedDraft()))return null;
    return {kind:"vote-poll",value:{responseId:responseId(),name:draft.name,choices,zone,tab,
      answeredExpanded:$("#candidate-answered")?.open??answeredExpanded,profileExpanded:$("#candidate-profile")?.open??profileExpanded,pastExpanded:$("#candidate-past")?.open??pastExpanded}};
  }};
  async function restoreResponseStatus(previousId) {
    draft=null;tab="vote";candidateDraftStale=false;recoveredDraft=false;navigation?.forget();
    await reload();
    if(!valid())return;
    markResponseChanged(previousId);draw();focusVisible($("#response-changed-notice"));
  }
  function resetAccountDraft(unverified=false) {
    const hadDraft=!!state.captureDraft?.read();
    draft=null;detailsDraft=null;candidateDraftStale=false;recoveredDraft=false;navigation?.forget();
    if(state.captureDraft)state.captureDraft.owner=state.user?.id||null;
    if(hadDraft)responseChangedNotice=unverified
      ?rlText("先前未确认账户时填写的选择未保留，请重新填写。","Choices entered before your account was confirmed were not retained. Please review your response.")
      :rlText("登录账号已更换，请核对当前回应。","Your signed-in account changed. Review the current response.");
  }
  if(!demo)state.onAccountChanged=()=>{
    if(!valid()||scope?.account)return;
    resetAccountDraft();needsAccountReview=true;draw();
  };
  async function checkManagementAccount(button) {
    if(!valid()||!button.isConnected)return;
    button.disabled=true;
    const priorOwner=state.captureDraft?.owner, oldId=responseId();
    try {
      capture();
      const verified=await state.recheckAccount();
      if(!valid())return;
      if(!verified.known)throw Error(rlText("暂时无法核对账户，仍可正常回应。","Could not check your account. You can still respond."));
      const next=await invitationScope(base,valid);
      if(!valid())return;
      if(priorOwner!==(state.user?.id||null))resetAccountDraft(true);
      scope=next;current=next.data;setViewScope();needsAccountReview=false;
      if(oldId!==responseId()&&draft)markResponseChanged(oldId);
      if(current.isOwner)tab="results";
      draw();focusVisible($("#main h1"));
    } catch(error) { if(valid())toast(error.message); }
    finally {if(button.isConnected)button.disabled=false;}
  }
  function draw() {
    if (!valid() || (scope?.account && (!state.identityKnown || state.user?.id!==scope.account))) return;
    const accountRequest=scope?.host;
    rememberCompactDisclosure($("#guest-share"), guestShareState);
    if ($("#candidate-answered")) answeredExpanded = $("#candidate-answered").open;
    if ($("#candidate-profile")) profileExpanded = $("#candidate-profile").open;
    if ($("#candidate-past")) pastExpanded = $("#candidate-past").open;
    const val = { yes: rlText("可以", "Yes"), maybe: rlText("待定", "Maybe"), no: rlText("不方便", "No") };
    let { poll: p, isOwner: host, ranking, mine, people = [] } = current,
      final = p.status === "final";
    if (demo && locale() === "en") p = { ...p, title: "Weekend pottery get-together", description: "Four friends, one studio. Find an afternoon to make pottery and have tea together.", location: "Riverside Pottery Studio" };
    const guest = !demo && !host;
    // Result browsing has no private form to re-enter. Translate in place so
    // the current result range is not reset by a full document navigation.
    state.translateVote = guest || demo || tab === "results" ? () => { capture(); draw(); } : null;
    if ((demo && final && tab === "vote") || (!host && tab === "host"))
      tab = "results";
    let chosen = p.slots.find((s) => s.id === p.finalSlotId),
      rows = ranking
        .map((r) => ({ ...r, slot: p.slots.find((s) => s.id === r.slotId) }))
        .filter((r) => r.slot),
      selected = draft || mine || { name:savedName(), choices: {} };
    const best = rows.find(
      (r) =>
        (demo || isFutureCandidate(p,r.slot)) &&
        (!host || !current.blockedSlots?.includes(r.slotId)) &&
        r.yes > 0 && !r.requiredNo && !r.requiredMaybe && !r.requiredUnanswered && !r.unanswered,
    );
    let invitation = {
      title: p.title + " · RendeLoom",
      text: rlText("一起来选个合适的时间。", "Let's find a time that works."),
      url: publicLink("/p/" + encodeURIComponent(id || "")),
    };
    if (!demo)
      invitation.text = shareText(p, invitation.url)
        .split("\n")
        .slice(0, -1)
        .join("\n");
    let nativeShare = !demo && canShareInvitation(invitation);
    let header =
      '<div class="crumb"><a href="' +
      (host ? "/dashboard" : "/") +
      '">' +
      (host ? rlText("我的邀约", "My polls") : rlText("首页", "Home")) +
      "</a> / " +
      (demo ? rlText("示例邀约", "Example poll") : rlText("邀约详情", "Poll details")) +
      '</div><div class="poll-head"><div><div class="eyeline"><span class="pill ' +
      (final ? "done" : "") +
      '">' +
      eventLabel(p) +
      '</span><span class="meta">' +
      (demo
        ? rlText("互动示例", "Interactive demo")
        : current.workspace
          ? esc(current.workspace.name)
          : host
            ? rlText("由你发起", "Organized by you")
            : rlText("邀请你参与", "You're invited")) +
      "</span></div><h1>" +
      esc(p.title) +
      "</h1>" +
      (p.description ? '<p class="pre">' + esc(p.description) + "</p>" : "") +
      '<div class="facts"><span>' +
      ic("clock") +
      esc(durationLabel(p.duration)) +
      "</span>" +
      (p.location ? "<span>" + ic("pin") + esc(p.location) + "</span>" : "") +
      "<span>" +
      ic("group") +
      Number(p.responseCount) +
      rlText(" 人已回应</span>", " responded</span>") +
      (candidateCounts(p) ? "<span>" + candidateCounts(p) + "</span>" : "") +
      '</div></div><div class="head-action">' +
      (guest ? '<details id="guest-share" class="compact-disclosure guest-share"' + (compactDisclosureOpen(guestShareState) ? " open" : "") + '><summary><span>' + ic("link",16) + " " + rlText("分享邀请", "Share invitation") + '</span></summary><div class="compact-disclosure-body">' : "") +
      (demo
        ? linkButton("/new", rlText("发起自己的邀约", "Create your own group poll"), "plus")
        : (nativeShare
            ? '<button type="button" class="btn primary" id="native-share">' +
              ic("arrow") +
              rlText("分享邀约</button>", "Share invitation</button>")
            : "") +
          '<button type="button" class="btn quiet" id="share">' +
          ic("link") +
          rlText("复制邀请链接</button>", "Copy invitation link</button>")) +
      (guest ? "</div></details>" : "") + "</div></div>";
    const zoneUi =
      '<label class="tz-select">' +
      ic("globe", 16) +
      rlText('<span class="sr">显示时区</span><select id="zone">', "<span class=\"sr\">Display time zone</span><select id=\"zone\">") +
      zones(zone) +
      "</select></label>";
    let banner = chosen
      ? '<section class="final-banner"><span>' +
        ic("flag") +
        rlText(" 时间定好了</span><strong>", " Confirmed time</span><strong>") +
        esc(
          occurrenceDateTime(chosen.start, zone, {
            year: "numeric",
            month: "long",
            day: "numeric",
            weekday: "long",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }),
        ) +
        '</strong><a href="' +
        base +
        '/calendar.ics" download class="btn white">' +
        ic("save") +
        rlText(" 加入日历</a></section>", " Add to calendar</a></section>")
      : "";
    let tabs =
      rlText('<div class="poll-tools"><div class="tabs" role="group" aria-label="邀约视图"><button data-tab="vote" aria-pressed="', "<div class=\"poll-tools\"><div class=\"tabs\" role=\"group\" aria-label=\"Poll view\"><button data-tab=\"vote\" aria-pressed=\"") +
      (tab === "vote") +
      '" ' +
      (demo && final ? "disabled" : "") +
      rlText('>我的回应</button><button data-tab="results" aria-pressed="', ">My response</button><button data-tab=\"results\" aria-pressed=\"") +
      (tab === "results") +
      rlText('">时段汇总</button>', "\">Results</button>") +
      (host
        ? '<button data-tab="host" aria-pressed="' +
          (tab === "host") +
          rlText('">管理</button>', "\">Manage</button>")
        : "") +
      "</div>" +
      zoneUi +
      "</div>";
    function vote() {
      if (!demo && !repliesOpen(p)) return readOnlyResponses(p, mine, zone) +
        (mine ? '<div class="actions response-transfer-actions">'+transferAction(mine)+"</div>" : "");
      return (
        '<section class="panel ballot"><div class="panel-heading"><div><h2>' +
        (mine ? rlText("修改我的回应", "Edit my response") : rlText("你的时间合适吗？", "Which times work for you?")) +
        rlText('</h2><p>为每个时段选一个意向；尚不确定能否参加时，选待定。</p></div></div>', "</h2><p>Choose your availability for each time. Select Maybe if you are not sure you can attend.</p></div></div>") +
        '<form id="vote">' + responseHeading(p,mine,candidateDraftStale) +
        candidateProfile(p,mine,selected.name,
        rlText('<label class="voter-name">你的称呼<input name="name" required maxlength="60" autocomplete="nickname" aria-describedby="voter-name-help" value="', "<label class=\"voter-name\">Your name<input name=\"name\" required maxlength=\"60\" autocomplete=\"nickname\" aria-describedby=\"voter-name-help\" value=\"") +
        esc(selected.name) +
        rlText('" placeholder="大家怎么称呼你？"></label><p class="hint" id="voter-name-help">管理者可见你的称呼；其他参与者只看自己的回应与时段汇总。</p><div id="busy-check"></div>', "\" placeholder=\"How should the organizer address you?\"></label><p class=\"hint\" id=\"voter-name-help\">People who manage this poll can see your name. Other participants see their own responses and the time-slot totals.</p><div id=\"busy-check\"></div>"),profileExpanded) +
      (!demo && !host ? personalComparisonControl() : "") +
        responseProgress(respondableSlots(p), selected.choices) +
        responseGroups(p, mine, slots => '<div class="ballot-slots vote-matrix">' +
          voteMatrixRows(slots, zone, {
            labels: val, symbols, values: selected.choices, nameForSlot: id => "s:" + id,
            kind: "poll", duration: p.duration,
          }) + "</div>", answeredExpanded) +
        pastResponses(p,mine,zone,pastExpanded) +
        errbox +
        '<div class="actions"><button type="submit" class="btn primary">' +
        (mine ? (pendingSlots(p,mine).length ? rlText("提交更新","Submit updated response") : rlText("保存更改", "Save changes")) : rlText("保存回应", "Save response")) +
        ic("check") +
        "</button>" +
        (mine
          ? rlText('<button type="button" class="text-button" id="withdraw">撤回回应</button>', "<button type=\"button\" class=\"text-button\" id=\"withdraw\">Withdraw response</button>")
          : "") +
        (!demo ? transferAction(mine) : "") +
        '</div><p class="hint">' +
        (demo
          ? rlText("示例选择只在当前页面生效。", "Demo responses stay on this page.")
          : rlText("在同一浏览器打开邀请链接，可以修改自己的回应。", "To edit your response, open the same invitation link in this browser.")) +
        "</p></form></section>"
      );
    }
    function results() {
      const pageCount = Math.max(1, Math.ceil(rows.length / resultPageSize));
      if (pageCount === 1) { resultPage = 0; resultOrder = "rank"; }
      if (!p.responseCount) resultOrder = "rank";
      resultPage = Math.min(resultPage, pageCount - 1);
      const showAll = resultPage === -1;
      const rankOf = new Map(rows.map((row, index) => [row.slotId, index + 1]));
      const ordered = resultOrder === "time" ? [...rows].sort((a,b) =>
        Date.parse(a.slot.start) - Date.parse(b.slot.start) || rankOf.get(a.slotId) - rankOf.get(b.slotId)) : rows;
      const start = showAll ? 0 : resultPage * resultPageSize, end = showAll ? rows.length : Math.min(rows.length, start + resultPageSize);
      const paginated = pageCount > 1;
      const range = showAll ? rlText("全部 " + ordered.length + " 项", "All " + ordered.length + " times") :
        rlText("第 " + (start + 1) + "–" + end + " 项，共 " + ordered.length + " 项",
          (start + 1) + "–" + end + " of " + ordered.length + " times");
      const tools = paginated ? '<div class="poll-rank-tools"><p id="poll-rank-range" role="status" tabindex="-1">' +
        esc(range) + '</p><div class="poll-rank-selects">' +
        (p.responseCount ? '<select id="poll-rank-order" aria-label="' + esc(rlText("排序方式", "Sort by")) +
        '"><option value="rank"' + (resultOrder === "rank" ? " selected" : "") + '>' +
        rlText("优选排序", "Best fit") + '</option><option value="time"' + (resultOrder === "time" ? " selected" : "") + '>' +
        rlText("时间顺序", "Date and time") + '</option></select>' : '') +
        '<select id="poll-rank-page" aria-label="' + esc(rlText("查看范围", "Show times")) + '">' + Array.from({length:pageCount}, (_,i) => {
          const from = i * resultPageSize + 1, to = Math.min(rows.length, (i + 1) * resultPageSize);
          return '<option value="' + i + '"' + (i === resultPage ? ' selected' : '') + '>' +
            esc(from + "–" + to + " / " + rows.length) + '</option>';
        }).join("") + '<option value="-1"' + (showAll ? ' selected' : '') + '>' +
        esc(rlText("全部 " + rows.length + " 项", "All " + rows.length)) + '</option></select></div></div>' : "";
      const pagination = paginated && !showAll ? '<nav class="poll-rank-nav" aria-label="' + esc(rlText("候选时段分页", "Result pages")) + '">' +
        '<button class="btn small quiet" type="button" id="poll-rank-prev"' + (resultPage === 0 ? ' disabled' : '') +
        '>' + ic("back",16) + rlText("上一页", "Previous") + '</button><span>' +
        esc(rlText("第 " + (resultPage + 1) + " / " + pageCount + " 页", "Page " + (resultPage + 1) + " of " + pageCount)) +
        '</span><button class="btn small quiet" type="button" id="poll-rank-next"' + (resultPage === pageCount - 1 ? ' disabled' : '') +
        '>' + rlText("下一页", "Next") + ic("right",16) + '</button></nav>' : "";
      const recommendation = paginated && best && !final && p.responseCount ?
        '<div class="poll-rank-best"><div><span>' +
        esc(best.yes === p.responseCount ? rlText("所有人可参加", "Everyone available") : rlText("当前优选", "Best available")) +
        '</span><strong id="poll-rank-best-time">' + esc(day(best.slot.start,zone) + " · " + occurrenceClock(best.slot.start,zone)) +
        '</strong><small>' + esc(rlText(best.yes + " 人可以参加", best.yes + " available")) +
        '</small></div><button type="button" class="btn quiet small" id="poll-rank-best" aria-describedby="poll-rank-best-time">' +
        rlText("查看时段", "View time") + ic("right",16) + '</button></div>' : "";
      return (
        rlText('<section class="panel poll-rank-panel"><div class="panel-heading poll-rank-heading"><h2>时段汇总</h2>', "<section class=\"panel poll-rank-panel\"><div class=\"panel-heading poll-rank-heading\"><h2>Results</h2>") +
        (demo
          ? ""
          : rlText('<button class="btn quiet small" id="refresh">刷新</button>', "<button class=\"btn quiet small\" id=\"refresh\">Refresh</button>")) +
        "</div>" + recommendation + '<p class="poll-rank-guidance">' +
        (p.responseCount
          ? rlText("优先避开必要成员的冲突，再比较不方便和可以的人数。", "Times are ranked by conflicts for required attendees first, then the group's availability.")
          : rlText("还没有人回应。把链接发给朋友，结果会出现在这里。", "No responses yet. Share the link with participants to collect their availability.")) +
        "</p>" +
        (host && !demo && !final
          ? '<div class="candidate-result-actions">' + candidateAction(p) +
            (!best && p.responseCount ? '<p class="hint">' + esc(
              rows.some(r => r.unanswered) ? rlText("还有候选时间尚未获得完整回应。", "Some candidate times still need responses.") :
              rlText("目前没有符合优选条件的候选，建议协调后再定时间。", "No time currently meets the recommendation criteria. Coordinate before confirming.")) + "</p>" : "") +
            '</div><div id="candidate-update-result"></div>' : "") +
        (mine ? (pendingSlots(p,mine).length && repliesOpen(p) ? responseHeading(p,mine) +
          '<button type="button" class="btn quiet small" id="review-new-times">' + esc(rlText("补充回应","Review new times")) + "</button>" :
          (!pendingSlots(p,mine).length ? recordedResponse({demo}) : "")) : "") +
        (!demo && mine ? '<div class="actions response-transfer-actions">'+transferAction(mine)+"</div>" : "") +
        tools + '<div class="rank-list" aria-label="' + esc(rlText("候选时段", "Candidate times")) + '">' +
        ordered.slice(start, end)
          .map(
            (r, i) =>
              '<article class="rank-row" data-result-slot="' + esc(r.slotId) + '"><div class="rank-index" aria-label="' + esc(
                resultOrder === "time" ? rlText("第 " + (start+i+1) + " 个时段", "Time " + (start+i+1)) :
                  rlText("排名第 " + rankOf.get(r.slotId), "Rank " + rankOf.get(r.slotId))) +'">' +
              String(start + i + 1).padStart(2, "0") +
              '</div><div class="rank-main"><div class="rank-title"><strong id="poll-rank-slot-' + esc(r.slotId) + '">' +
              esc(day(r.slot.start, zone)) +
              " · " +
              esc(occurrenceClock(r.slot.start, zone)) +
              "</strong>" +
              (p.finalSlotId === r.slotId
                ? rlText('<span class="tag">已选定</span>', "<span class=\"tag\">Selected</span>")
                : r.slotId === best?.slotId && !final && p.responseCount
                  ? (r.yes === p.responseCount
                    ? rlText('<span class="tag">所有人可参加</span>', '<span class="tag">Everyone available</span>')
                    : rlText('<span class="tag">当前优选</span>', '<span class="tag">Best available</span>'))
                  : "") +
              "</div>" +
              (p.responseCount ? '<div class="stack" aria-hidden="true">' +
              [...Object.keys(val), "unanswered"]
                .map(
                  (k) =>
                    '<i class="' +
                    k +
                    '" style="flex:' +
                    Number(r[k] || 0) +
                    '"></i>',
                )
                .join("") +
              rlText('</div><div class="counts"><span class="y">可以 ', "</div><div class=\"counts\"><span class=\"y\">Yes ") +
              Number(r.yes) +
              rlText('</span><span class="m">待定 ', "</span><span class=\"m\">Maybe ") +
              Number(r.maybe) +
              rlText('</span><span class="n">不方便 ', "</span><span class=\"n\">No ") +
              Number(r.no) +
              "</span>" + (r.unanswered ? '<span class="u">' + esc(rlText("未回应 ", "Unanswered ")) + Number(r.unanswered) + "</span>" : "") + "</div>" +
              (r.requiredNo || r.requiredMaybe || r.requiredUnanswered
                ? rlText('<p class="hint">必要成员：', "<p class=\"hint\">Required attendees: ") +
                  Number(r.requiredNo) +
                  rlText(" 人不方便，", " unavailable, ") +
                  Number(r.requiredMaybe) +
                  rlText(" 人待定", " uncertain") +
                  (r.requiredUnanswered ? rlText("，", ", ") + Number(r.requiredUnanswered) + rlText(" 人未回应", " unanswered") : "") + "</p>"
                : "") : "") +
              "</div>" +
              (host && !final
                ? !isFutureCandidate(p,r.slot)
                  ? rlText('<span class="pill">时间已过</span>', "<span class=\"pill\">Past time</span>")
                  : current.blockedSlots?.includes(r.slotId)
                    ? rlText('<span class="pill">已有安排</span>', "<span class=\"pill\">Already busy</span>")
                    : '<button class="btn small quiet choose-final" aria-describedby="poll-rank-slot-' + esc(r.slotId) + '" data-slot="' +
                      esc(r.slotId) +
                      rlText('">定在此时</button>', "\">Confirm this time</button>")
                : "") +
              "</article>",
          )
          .join("") +
        "</div>" + pagination + "</section>"
      );
    }
    function management() {
      const fields = detailsDraft?.fields || detailValues(p);
      return (
        (p.status === "open" ? '<section class="panel"><div class="candidate-result-actions">' + candidateAction(p) +
          '</div><div id="candidate-update-result"></div></section>' : "") +
        '<details class="panel edit-details" id="event-details" ' +
        (detailsDraft?.expanded ? "open" : "") +
        rlText("><summary>编辑活动信息</summary>", "><summary>Edit event details</summary>") +
        rlText("<p>修改名称、地点或说明不会改变邀请链接、候选时段和已有回应。", "<p>Changing the title, location or description keeps the invitation link, candidate times and existing responses.") +
        (final ? rlText("活动已定档，修改后请通知参加者重新下载日历。", " The time is confirmed. Ask participants to download the updated calendar after editing.") : "") +
        "</p>" +
        rlText('<form id="edit-details"><label>邀约标题<input name="title" required maxlength="120" value="', "<form id=\"edit-details\"><label>Poll title<input name=\"title\" required maxlength=\"120\" value=\"") +
        esc(fields.title) +
        '"></label>' +
        rlText('<label>地点或会议链接<input name="location" maxlength="180" value="', "<label>Location or meeting link<input name=\"location\" maxlength=\"180\" value=\"") +
        esc(fields.location) +
        '"></label>' +
        rlText('<label>活动说明<textarea name="description" rows="4" maxlength="1000">', "<label>Description<textarea name=\"description\" rows=\"4\" maxlength=\"1000\">") +
        esc(fields.description) +
        "</textarea></label>" +
        errbox +
        rlText('<div class="actions"><button class="btn primary" type="submit">保存活动信息</button><button type="button" class="btn quiet" id="reload-details" ', "<div class=\"actions\"><button class=\"btn primary\" type=\"submit\">Save event details</button><button type=\"button\" class=\"btn quiet\" id=\"reload-details\" ") +
        (detailsDraft?.conflict ? "" : "hidden") +
        rlText(">重新加载活动信息</button></div></form></details>", ">Reload event details</button></div></form></details>") +
        rlText('<section class="panel"><h2>必要成员</h2><p>标记必须到场的人，排序会优先考虑他们的空闲时间。</p><div class="roster">', "<section class=\"panel\"><h2>Required attendees</h2><p>Mark participants who must attend. Their availability gets priority in the ranking.</p><div class=\"roster\">") +
        (people.length
          ? people
              .map((u, index) => {
                const ref = String(u.id).slice(0, 8).toUpperCase();
                const personTitle = u.name + " · #" + ref;
                return (
                  '<div class="roster-person"><div class="roster-identity"><i class="initial">' +
                  esc([...u.name][0]) +
                  "</i><span><strong>" +
                  esc(u.name) +
                  rlText("</strong><small>回应 #", "</strong><small>Response #") +
                  esc(ref) +
                  '</small></span></div><div class="roster-actions"><label class="required-box"><input type="checkbox" data-person="' +
                  esc(u.id) +
                  '" aria-label="' +
                  esc(personTitle + rlText("，标记为必要成员", ", mark as required")) +
                  '" ' +
                  (u.required ? "checked " : "") +
                  (final ? "disabled" : "") +
                  rlText("> 必要成员</label>", "> Required</label>") +
                  (!final
                    ? '<button type="button" class="remove-person" data-remove="' +
                      esc(u.id) +
                      '" aria-label="' +
                      esc(rlText("移除 ", "Remove ") + personTitle + rlText(" 的回应", "'s response")) +
                      rlText('">移除</button>', "\">Remove</button>")
                    : "") +
                  "</div></div>"
                );
              })
              .join("")
          : rlText('<p class="hint">有人回应后，就能在这里标记。</p>', "<p class=\"hint\">Participants will appear here after they respond.</p>")) +
        rlText('</div></section><div class="panel"><h2>邀约设置</h2>', "</div></section><div class=\"panel\"><h2>Poll settings</h2>") +
        (final
          ? rlText('<p>需要另选时间？重新开放后，大家可以修改回应。</p><button class="btn quiet" id="reopen">重新征集时间</button>', "<p>Need a different time? Reopen responses to let participants update their availability.</p><button class=\"btn quiet\" id=\"reopen\">Reopen responses</button>")
          : "") +
        (current.canMove && !demo
          ? rlText('<form id="move-poll"><label>所属空间<select name="workspaceId"><option>正在读取…</option></select></label>', "<form id=\"move-poll\"><label>Team space<select name=\"workspaceId\"><option>Loading…</option></select></label>") +
            errbox +
            rlText('<button type="submit" class="btn quiet small" disabled>移动邀约</button></form>', "<button type=\"submit\" class=\"btn quiet small\" disabled>Move poll</button></form>")
          : "") +
        (!demo ? lifecyclePanel(p) : "") +
        rlText('<details class="danger"><summary>删除邀约</summary><p>所有回应和这个邀请链接都会被移除。</p><button class="btn danger-btn" id="delete-poll">删除这个邀约</button></details></div>', "<details class=\"danger\"><summary>Delete poll</summary><p>All responses and this invitation link will be removed.</p><button class=\"btn danger-btn\" id=\"delete-poll\">Delete this poll</button></details></div>")
      );
    }
    put(
      '<section class="wrap page poll-page' + (guest ? " guest-poll-page" : "") + '">' +
        header +
        (mine && !demo
          ? rlText('<p class="response-ref">你的回应编号 #', "<p class=\"response-ref\">Your response #") +
            esc(String(mine.id).slice(0, 8).toUpperCase()) +
            "</p>"
          : "") +
        banner +
        (!demo ? replyNotice(p, zone) : "") +
        (guest && needsAccountReview ? '<div class="notice invitation-account-check"><span>'+esc(rlText("需要管理这份邀约？请核对当前登录状态。你仍可正常回应。","Need to manage this poll? Check your account. You can still respond."))+'</span><button class="btn quiet small" type="button" id="check-invitation-account">'+esc(rlText("核对账户","Check account"))+'</button></div>':"") +
        (recoveredDraft ? restoredMessage() : "") +
        (responseChangedNotice ? '<p id="response-changed-notice" class="draft-restored" role="status">' + esc(responseChangedNotice) + "</p>" : "") +
        tabs +
        (tab === "vote" ? vote() : tab === "host" ? management() : results()) +
        (!demo && !host && (final || (mine && tab === "results")) ? '<aside class="actions" aria-label="' + rlText("开始另一份邀约", "Start another poll") + '"><span class="hint">' + rlText("还想安排下一次见面？", "Planning your next get-together?") + "</span>" + linkButton("/new", rlText("发起自己的邀约", "Create your own group poll"), "plus", "quiet") + "</aside>" : "") +
        "</section>",
      p.title,
    );
    rememberResults();
    $("#check-invitation-account")?.addEventListener("click",e=>checkManagementAccount(e.currentTarget));
    if(!demo)bindResponseTransfer({base,route:"/p/"+encodeURIComponent(id),mine,event:p,valid,request:visitorRequest,
      getMine:()=>current.mine,refresh:reload,onSourceChanged:()=>restoreResponseStatus(mine?.id||null),
      hasUnsavedDraft:()=>!!state.captureDraft?.read(),
      onClaimed:()=>{
        draft=null;recoveredDraft=false;candidateDraftStale=false;responseChangedNotice="";navigation?.forget();
        navigation?.forgetUnsubmittedResponse("vote-poll");tab="vote";
        draw();focusVisible($(".candidate-response-notice")||$(".ballot h2")||$(".lifecycle-readonly h2")||$("[data-tab=vote]"));
      }});
    if (host && !demo && (tab === "results" || tab === "host"))
      bindCandidateEditor({ event:p, zone, base, kind:"poll", refresh:reload, valid, invitation:invitation.url,
        getLatest:()=>current.isOwner ? current.poll : null,canCheckCalendar:()=>!!current.canMove,account:scope.account,request:accountRequest });
    $("#review-new-times")?.addEventListener("click",()=>{ tab="vote"; draw(); focusVisible($(".candidate-response-notice")); });
    if (!demo && host && tab === "host")
      bindLifecycle({
        event: p,
        base,
        urlPrefix: "/p/",
        workspace: current.workspace,
        refresh: reload,
        valid,request:accountRequest,
      });
    const move = $("#move-poll");
    if (move)
      accountRequest("/api/workspaces")
        .then(({ workspaces = [] }) => {
          if (!move.isConnected) return;
          $("select", move).innerHTML =
            rlText('<option value="">个人空间</option>', "<option value=\"\">Personal workspace</option>") +
            workspaces
              .filter((w) => ["owner", "editor"].includes(w.role))
              .map(
                (w) =>
                  '<option value="' +
                  esc(w.id) +
                  '" ' +
                  (current.workspace?.id === w.id ? "selected" : "") +
                  ">" +
                  esc(w.name) +
                  "</option>",
              )
              .join("");
          $("button", move).disabled = false;
          bindForm(move, async (fd) => {
            if (
              !(await confirmAction(
                rlText("移动邀约", "Move poll"),
                rlText("变更所属空间会同时改变管理权限。", "Changing the team space also changes who can manage the poll."),
                rlText("确认移动", "Confirm move"),
              ))
            )
              return;
            await accountRequest(base + "/workspace", "PUT", {
              workspaceId: fd.get("workspaceId") || null,
            });
            await reload();
            toast(rlText("邀约已移动", "Poll moved"));
          });
        })
        .catch(() => {
          if (move.isConnected)
            $("select", move).innerHTML =
              rlText("<option>工作区暂不可用，请刷新。</option>", "<option>Team spaces unavailable. Refresh to try again.</option>");
        });
    if (guest) bindCompactDisclosure($("#guest-share"), guestShareState);
    if (!demo) $("#share").onclick = () => copy(invitation.url);
    if (nativeShare)
      $("#native-share").onclick = () =>
        shareInvitation(invitation).catch(() =>
          toast(rlText("暂时无法打开分享，请使用复制链接。", "Sharing is unavailable. Please copy the link instead.")),
        );
    $$("[data-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          capture();
          tab = b.dataset.tab;
          draw();
          $('[data-tab="' + tab + '"]').focus({ preventScroll: true });
        }),
    );
    $("#zone").onchange = (e) => {
      capture();
      zone = e.target.value;
      draw();
      $("#zone").focus({ preventScroll: true });
    };
    $("#poll-rank-best")?.addEventListener("click", () => {
      if (!best) return;
      if (resultPage !== -1) {
        const ordered = resultOrder === "time" ? [...rows].sort((a,b) => Date.parse(a.slot.start) - Date.parse(b.slot.start)) : rows;
        resultPage = Math.floor(ordered.findIndex(row => row.slotId === best.slotId) / resultPageSize);
      }
      draw(); focusVisible($("#poll-rank-slot-" + CSS.escape(best.slotId)));
    });
    $("#poll-rank-order")?.addEventListener("change", event => {
      resultOrder = event.currentTarget.value === "time" ? "time" : "rank";
      resultPage = 0;
      draw(); focusVisible($("#poll-rank-order"));
    });
    $("#poll-rank-page")?.addEventListener("change", event => {
      resultPage = Number(event.currentTarget.value);
      draw(); focusVisible($("#poll-rank-page"));
    });
    for (const [selector,delta] of [["#poll-rank-prev",-1],["#poll-rank-next",1]]) {
      $(selector)?.addEventListener("click", () => {
        resultPage += delta;
        draw(); focusVisible($("#poll-rank-range"));
      });
    }
    const refresh = $("#refresh");
    if (refresh)
      refresh.onclick = async () => {
        refresh.disabled = true;
        try {
          await reload();
          toast(rlText("汇总已更新", "Results refreshed"));
        } catch (e) {
          toast(e.message);
        } finally {
          refresh.disabled = false;
        }
      };
    let f = $("#vote");
    if (f) {
      bindResponseProgress(f, respondableSlots(p), (id) => "s:" + id, {
        history: ballotHistory, scope: JSON.stringify([state.user?.id, mine?.id, p.candidateRevision]), saved: mine?.choices,
      });
      bindCandidateProfile(f);
      bindPersonalComparison(f,{kind:"polls",id,event:p,slots:respondableSlots(p),valid});
      const mount = $("#busy-check");
      import("./busy-calendar.js")
        .then((x) => {
          if (mount.isConnected)
            x.mountBusyCheck(mount, {
              slots: respondableSlots(p),
              duration: p.duration,
              timezone: zone,
            }, occurrenceDateTime);
        })
        .catch(() => {});
      bindBallotForm(f, [...$$("[data-tab]"), $("#zone"), $("#check-invitation-account")], async (fd) => {
        const name = fd.get("name").trim(),
          choices = Object.fromEntries(
            respondableSlots(p).map((s) => [s.id, fd.get("s:" + s.id)]),
          );
        if (!name) throw Error(rlText("请填写称呼。", "Enter your name."));
        if (demo) demoBallot = { id: "self", name, choices };
        else {
          try {
            await visitorRequest(base + "/ballot", "PUT", { name, choices, candidateRevision:p.candidateRevision,responseId:mine?.id||null });
          } catch (error) {
            if(error.code==="response_changed"){await restoreResponseStatus(mine?.id||null);return;}
            if (error.code !== "candidates_changed") throw error;
            draft = { name, choices };
            candidateDraftStale = true;
            tab = "vote";
            const identityChanged=await reload();
            if (valid()) {
              const notice = identityChanged ? $("#response-changed-notice") : $(".candidate-response-notice") || $(".ballot h2") || $("[data-tab=vote]");
              if (notice) focusVisible(notice);
              if (!repliesOpen(current.poll))
                toast(rlText("候选时间已更新，当前回应已关闭。","Candidate times changed; responses are currently closed."));
            }
            return;
          }
        }
        draft = null; candidateDraftStale = false;recoveredDraft=false;responseChangedNotice="";navigation?.forget();
        tab = "results";
        await reload();
        if (valid() && current.mine) {
          revealRecordedResponse();
          toast(rlText("回应已保存", "Response saved"));
        }
      });
      let w = $("#withdraw");
      if (w)
        w.onclick = async () => {
          if (
            !(await confirmAction(
              rlText("撤回你的回应？", "Withdraw your response?"),
              rlText("撤回后，你的选择将从汇总中移除。", "Your choices will be removed from the results."),
              rlText("撤回", "Withdraw"),
            ))
          )
            return;
          try {
            if (demo) demoBallot = null;
            else await visitorRequest(base + "/ballot", "DELETE", {responseId:mine?.id||null});
            draft = null; candidateDraftStale = false;recoveredDraft=false;responseChangedNotice="";navigation?.forget();
            await reload();
            toast(rlText("回应已撤回", "Response withdrawn"));
          } catch (e) {
            if(e.code==="response_changed") {try{await restoreResponseStatus(mine?.id||null);}catch(error){toast(error.message);}}
            else toast(e.message);
          }
        };
    }
    $$(".choose-final").forEach(
      (b) =>
        (b.onclick = async () => {
          let slot = p.slots.find((s) => s.id === b.dataset.slot);
          if (
            !(await confirmAction(
              rlText("定在这个时间？", "Confirm this time?"),
              occurrenceDateTime(slot.start, zone) + rlText("。定下后将关闭回应，并开放日历下载。", ". Confirming closes responses and makes the calendar download available.") + candidateRisk([ranking.find(r=>r.slotId===slot.id)]),
              rlText("定下时间", "Confirm time"),
            ))
          )
            return;
          b.disabled = true;
          try {
            await accountRequest(base + "/finalize", "POST", { slotId: slot.id, candidateRevision:p.candidateRevision });
            await reload();
            toast(rlText("时间已定好", "Time confirmed"));
          } catch (e) {
            if (e.code === "candidates_changed") {
              try { await reload(); toast(rlText("候选时间已更新，请重新核对后确定。","Candidate times changed. Review the current results before confirming.")); }
              catch (error) { toast(error.message); }
            } else toast(e.message);
          } finally {
            b.disabled = false;
          }
        }),
    );
    $$("[data-person]").forEach(
      (b) =>
        (b.onchange = async () => {
          b.disabled = true;
          try {
            await accountRequest(
              base + "/people/" + encodeURIComponent(b.dataset.person),
              "PUT",
              { required: b.checked },
            );
            await reload();
            toast(rlText("必要成员已更新", "Required attendees updated"));
          } catch (e) {
            b.disabled = false;
            b.checked = !b.checked;
            toast(e.message);
          }
        }),
    );
    $$("[data-remove]").forEach(
      (b) =>
        (b.onclick = async () => {
          const person = people.find((x) => x.id === b.dataset.remove);
          if (!person) return;
          const name =
            person.name + " · #" + String(person.id).slice(0, 8).toUpperCase();
          if (
            !(await confirmAction(
              rlText("移除此回应？", "Remove this response?"),
              name + rlText(" 的选择将从汇总中移除。该参与者之后仍可重新回应。", "'s choices will be removed from the results. They can respond again later."),
              rlText("移除回应", "Remove response"),
            ))
          )
            return;
          b.disabled = true;
          try {
            await accountRequest(
              base + "/people/" + encodeURIComponent(person.id),
              "DELETE",
            );
            await reload();
            toast(rlText("这份回应已移除", "Response removed"));
          } catch (e) {
            b.disabled = false;
            toast(e.message);
          }
        }),
    );
    const editor = $("#edit-details");
    if (editor) {
      const disclosure = $("#event-details"),
        refresh = $("#reload-details");
      const original = detailsDraft?.previous || detailValues(p);
      const remember = () => {
        if (!editor.isConnected) return;
        const fields = Object.fromEntries(new FormData(editor));
        detailsDraft = {
          previous: original,
          fields,
          expanded: disclosure.open,
          conflict: !!detailsDraft?.conflict,
        };
      };
      disclosure.addEventListener("toggle", remember);
      editor.addEventListener("input", remember);
      refresh.addEventListener("click", async () => {
        if (
          !(await confirmAction(
            rlText("重新加载活动信息？", "Reload event details?"),
            rlText("将使用最新的活动信息，并清除本次未保存的编辑。", "Load the latest details and discard your unsaved changes."),
            rlText("重新加载", "Reload"),
          ))
        )
          return;
        try {
          const latest = await accountRequest(base);
          if (!valid()) return;
          current = latest;
          detailsDraft = {
            previous: detailValues(current.poll),
            fields: detailValues(current.poll),
            expanded: true,
            conflict: false,
          };
          draw();
          $("#event-details summary")?.focus();
          toast(rlText("已加载最新活动信息", "Latest event details loaded"));
        } catch (e) {
          toast(e.message);
        }
      });
      bindForm(editor, async (fd) => {
        const payload = detailsPayload(Object.fromEntries(fd), original);
        remember();
        const inputs = $$("input, textarea", editor);
        inputs.forEach((i) => (i.readOnly = true));
        try {
          await accountRequest(base + "/details", "PUT", payload);
        } catch (e) {
          if (e.status === 409) {
            detailsDraft.conflict = true;
            refresh.hidden = false;
            throw Error(rlText("活动信息刚刚更新，请刷新后再编辑。", "The event details changed. Refresh before editing again."));
          }
          throw e;
        } finally {
          inputs.forEach((i) => (i.readOnly = false));
        }
        detailsDraft = null;
        try {
          await reload();
          if (valid()) toast(rlText("活动信息已保存", "Event details saved"));
        } catch (e) {
          if (valid()) {
            current.poll = { ...current.poll, ...detailValues(payload) };
            draw();
            toast(rlText("活动信息已保存。重新加载可查看最新回应。", "Event details saved. Reload to see the latest responses."));
          }
        }
      });
    }
    let re = $("#reopen");
    if (re)
      re.onclick = async () => {
        if (
          !(await confirmAction(
            rlText("重新征集时间？", "Reopen responses?"),
            rlText("已下载的日历不会自动更新。", "Downloaded calendars will not update automatically."),
            rlText("重新开放", "Reopen"),
          ))
        )
          return;
        try {
          await accountRequest(base + "/reopen", "POST", {});
          tab = "results";
          await reload();
          toast(rlText("已重新开放回应", "Responses reopened"));
        } catch (e) {
          toast(e.message);
        }
      };
    let del = $("#delete-poll");
    if (del)
      del.onclick = async () => {
        if (
          !(await confirmAction(
            rlText("永久删除这个邀约？", "Permanently delete this poll?"),
            rlText("所有回应和邀请链接都无法恢复。", "All responses and invitation links will be lost."),
            rlText("永久删除", "Delete permanently"),
          ))
        )
          return;
        try {
          await accountRequest(base, "DELETE");
          go("/dashboard");
          toast(rlText("邀约已删除", "Poll deleted"));
        } catch (e) {
          toast(e.message);
        }
      };
  }
  draw();
}

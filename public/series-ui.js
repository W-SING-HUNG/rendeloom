import { personalComparisonControl, bindPersonalComparison } from "./invitation-calendar.js";
import { mountCandidateCalendarCheck, candidateCalendarRows } from "./lifecycle-ui.js";
import { captureCompose, composeChanged, restoreCompose, restoredMessage } from "./compose-draft.js";
import { transferAction, bindResponseTransfer } from "./response-transfer-entry.js";
import { t as rlText, publicLink } from "./i18n.js";
import { reveal } from "./motion.js";
import { compactDisclosureOpen, bindCompactDisclosure, rememberCompactDisclosure, focusVisible, revealRecordedResponse } from "./mobile-flow.js";
import { createSeriesCalendarExport, seriesScheduleText, sessionTime } from "./series-calendar-ui.js";
import { selectedSeriesConflicts } from "./series-calendar.js";
import { activityMode, activityMatches, activityCounts, activityLabel, activityFilterOptions } from "./activity-overview.js";
import {
  $,
  $$,
  put,
  api,
  invitationScope,
  accountApi,
  state,
  go,
  ic,
  esc,
  kicker,
  linkButton,
  bindForm,
  errbox,
  toast,
  confirmAction,
  copy,
  shareInvitation,
  canShareInvitation,
  dt,
  zones,
  TZ,
  localDate,
  durationLabel,
} from "./ui.js";
import {
  eventLabel,
  repliesOpen,
  replyNotice,
  readOnlyResponses,
  lifecyclePanel,
  bindLifecycle,
  shareText,
  newDeadlineFields,
  deadlineFromForm,
} from "./lifecycle-ui.js";
import { responseProgress, bindResponseProgress, bindBallotForm, recordedResponse } from "./response-progress.js";
import { voteMatrixRows } from "./vote-matrix.js";
import { bindCandidateEditor, candidateAction, candidateCounts, candidateRisk, pendingSlots, responseHeading, responseGroups, candidateProfile, bindCandidateProfile, respondableSlots, pastResponses, activeDraft, isFutureCandidate } from "./candidate-ui.js";
async function workspacesForWrite(api) {
  const r = await api("/api/workspaces");
  return (r.workspaces || []).filter((x) =>
    ["owner", "editor"].includes(x.role),
  );
}
const spaceOption = (spaces, wid) =>
  rlText('<option value="">个人空间</option>', "<option value=\"\">Personal workspace</option>") +
  spaces
    .map(
      (w) =>
        '<option value="' +
        esc(w.id) +
        '" ' +
        (w.id === wid ? "selected" : "") +
        ">" +
        esc(w.name) +
        "</option>",
    )
    .join("");
const slug = (s) => encodeURIComponent(s);
const note = (s) => '<p class="hint">' + esc(s) + "</p>";
const fmt = (s, z) =>
  dt(s.start, z, {
    year: "numeric",
    month: "short",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
const choices = () => ({ yes: rlText("可以", "Yes"), maybe: rlText("待定", "Maybe"), no: rlText("不方便", "No") });
const button = (title, id, clazz = "btn quiet") =>
  '<button type="button" class="' +
  clazz +
  '" id="' +
  id +
  '">' +
  title +
  "</button>";
export async function renderSeriesHome(valid) {
  const api=accountApi(valid);
  const { series } = await api("/api/series");
  if (!valid()) return;
  const navigation=state.navigationDraft,owner=state.user?.id,remembered=navigation?.take("series-list");
  put(
    '<section class="wrap page series-page activity-workbench"><div class="page-heading"><div>' +
      kicker(rlText("系列排程", "Series plans")) +
      rlText("<h1>多次相聚，一次敲定</h1><p>一起安排读书会、训练或轮值等多场活动，兼顾每位参与者能出席的场次。</p></div>", "<h1>Plan several meetings at once</h1><p>Arrange reading groups, practice sessions or shifts together, taking each person's attendance into account.</p></div>") +
      (series.length ? linkButton("/series/new", rlText("新建系列", "New series"), "plus") : "") +
      "</div>" +
      (series.length
        ? '<div class="activity-summary"><div class="list-tools series-list-tools"><label><span class="sr">' +
          rlText("查看状态", "Filter by status") +
          '</span><select id="series-filter">' +
          activityFilterOptions(series) +
          '</select></label><label class="search activity-search"><span class="sr">' +
          rlText("搜索系列", "Search series") +
          '</span><input id="series-search" placeholder="' +
          rlText("搜索系列标题", "Search series titles") +
          '" type="search"></label></div><p id="series-result-summary" class="hint" role="status"></p></div><div class="poll-list" id="series-items"></div>'
        : '<div class="activity-empty"><div class="activity-start"><div class="activity-start-copy"><span class="tile-icon">' +
          ic("calendar", 26) +
          '</span>' +
          rlText("<h2>下次不止约一次</h2><p>一次计划 2–5 场，在最多 18 个候选时间中找到适合大家的组合。</p>", "<h2>Make time for more than one meeting</h2><p>Plan 2–5 sessions together from as many as 18 candidate times.</p>") +
          linkButton("/series/new", rlText("创建第一个系列", "Create your first series"), "plus") +
          '</div><div class="activity-start-steps"><div>' + ic("calendar", 20) +
          '<span><strong>' + rlText("给出候选时间", "Suggest possible times") +
          '</strong><small>' + rlText("大家一次回应所有候选。", "Everyone responds to the same plan.") +
          '</small></span></div><div>' + ic("group", 20) +
          '<span><strong>' + rlText("一起敲定多场活动", "Choose a series of meetings") +
          '</strong><small>' + rlText("比较每个人可以参加的场次。", "Compare how many sessions each person can attend.") +
          "</small></span></div></div></div></div>") +
      "</section>",
    rlText("系列排程", "Series plans"),
  );
  const list = $("#series-items");
  if (!list) return;
  const filter = $("#series-filter"), search = $("#series-search"), summary = $("#series-result-summary");
  search.value=typeof remembered?.query==="string"?remembered.query:"";
  filter.value=["current","open","closed","final","archived"].includes(remembered?.mode)?remembered.mode:"current";
  state.captureDraft={owner,read(){
    return search.value||filter.value!=="current"?{kind:"series-list",value:{query:search.value,mode:filter.value}}:null;
  }};
  function draw(updateCounts = false) {
    const q = search.value.trim().normalize("NFC").toLowerCase();
    const mode = filter.value;
    const matched = series.filter((x) => x.title.normalize("NFC").toLowerCase().includes(q));
    if (updateCounts) {
      filter.innerHTML = activityFilterOptions(matched);
      filter.value = mode;
    }
    const rows = matched.filter((x) => activityMatches(x, mode));
    summary.textContent = rlText("显示 " + rows.length + " 个系列", "Showing " + rows.length + (rows.length === 1 ? " series plan" : " series plans"));
    list.innerHTML = rows.length
      ? rows.map((s) => {
        const status = activityMode(s);
        const meta = [
          s.sessionCount + rlText(" 场", " sessions"),
          durationLabel(s.duration) + rlText("/场", " per session"),
          s.responseCount + rlText(" 人回应", s.responseCount === 1 ? " response" : " responses"),
        ];
        if (s.workspaceName) meta.push(s.workspaceName);
        if (status === "archived") meta.push(eventLabel(s));
        const deadline = status === "open" && s.replyDeadline
          ? rlText("截止：", "Deadline: ") + dt(s.replyDeadline, TZ, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", hourCycle:"h23", timeZoneName:"short" })
          : "";
        return '<a class="poll-tile activity-list-row" href="/s/' +
          slug(s.id) + '"><span class="tile-icon">' + ic("calendar", 23) +
          '</span><div class="tile-main"><strong>' + esc(s.title) +
          '</strong><span class="activity-meta">' +
          meta.map((v) => "<span>" + esc(v) + "</span>").join("") +
          (deadline ? '<span class="activity-deadline">' + esc(deadline) + "</span>" : "") +
          '</span></div><span class="pill ' + status + '">' + esc(activityLabel(status)) +
          "</span>" + ic("right") + "</a>";
      }).join("")
      : (() => {
        const noMatch = q ? rlText("没有匹配的系列", "No matching series") : {
          current: rlText("没有当前系列", "No current series"),
          open: rlText("没有征集中的系列", "No series collecting responses"),
          closed: rlText("没有已关闭回应的系列", "No series with responses closed"),
          final: rlText("没有已确定的系列", "No confirmed series"),
          archived: rlText("没有已归档的系列", "No archived series"),
        }[mode];
        const counts = activityCounts(series);
        const archivedOnly = !q && mode === "current" && counts.archived > 0;
        const msg = archivedOnly ? rlText("归档的活动仍可查看。", "Archived plans are still available.") :
          q || mode !== "current" ? rlText("清除筛选，查看其他系列。", "Clear the filters to see other plans.") :
          rlText("新建一个系列，安排下次相聚。", "Start a series to plan your next meetings.");
        return '<div class="activity-no-results"><h2>' + esc(noMatch) + '</h2><p>' + esc(msg) + '</p>' +
          (archivedOnly ?
          '<button class="btn quiet small" type="button" id="series-see-archived">' + rlText("查看归档", "View archived") + '</button>' :
          (q || mode !== "current") ?
          '<button class="btn quiet small" type="button" id="series-clear-filters">' + rlText("清除筛选", "Clear filters") + '</button>' : "") + '</div>';
      })();
    $("#series-see-archived")?.addEventListener("click", () => {
      filter.value = "archived";
      draw();
      filter.focus({ preventScroll: true });
    });
    $("#series-clear-filters")?.addEventListener("click", () => {
      search.value = "";
      filter.value = "current";
      draw(true);
      search.focus({ preventScroll: true });
    });
  }
  search.oninput = () => draw(true);
  filter.onchange = () => { draw(); reveal(summary, { kind: "switch" }); };
  draw(true);
}
export async function renderSeriesNew(valid) {
  const navigation=state.navigationDraft,expectedAccount=state.user?.id;
  const api=accountApi(valid,expectedAccount,{lateWrites:true});
  const [spaces,{candidateFields}]=await Promise.all([
    workspacesForWrite(api),import("./candidate-fields.js")
  ]);
  if (!valid()) return;
  const preferred = new URL(location.href).searchParams.get("workspace"),
    today = localDate(Date.now(), TZ);
  const optionalState = { compactOpen: false };
  const restored=navigation?.take("compose-series");
  let baseline=null,completed=false,calendarCheck;
  function render(draft=null,recovered=false) {
    if(!valid())return;
    calendarCheck?.dispose();
    optionalState.compactOpen=!!draft?.extraOpen;
  put(
    rlText('<section class="wrap page series-page"><div class="crumb"><a href="/series">系列排程</a> / 新建系列</div><div class="page-heading"><div>', "<section class=\"wrap page series-page\"><div class=\"crumb\"><a href=\"/series\">Series plans</a> / New series</div><div class=\"page-heading\"><div>") +
      kicker(rlText("系列计划", "Series plan")) +
      rlText('<h1>把接下来几次都约好</h1><p>为每场活动使用相同的时长。参与者对所有候选时段回应。</p></div></div><form id="series-create" class="compose"><div><section class="panel"><div class="panel-heading"><span class="chapter">01</span><h2>系列信息</h2></div><label>系列名称<input name="title" placeholder="例如：一月读书会" required maxlength="120"></label><label>所属空间<select name="workspaceId">', "<h1>Find time for your next few meetings</h1><p>Use the same duration for each session. Participants respond to all the candidate times.</p></div></div><form id=\"series-create\" class=\"compose\"><div><section class=\"panel\"><div class=\"panel-heading\"><span class=\"chapter\">01</span><h2>Series details</h2></div><label>Series title<input name=\"title\" placeholder=\"e.g. January book club\" required maxlength=\"120\"></label><label>Team space<select name=\"workspaceId\">") +
      spaceOption(spaces, preferred) +
      rlText('</select></label><div class="row"><label>计划场次<select name="sessionCount">', "</select></label><div class=\"row\"><label>Number of sessions<select name=\"sessionCount\">") +
      [2, 3, 4, 5].map((n) => "<option>" + n + "</option>").join("") +
      rlText('</select></label><label>每场时长<select name="duration">', "</select></label><label>Duration per session<select name=\"duration\">") +
      [15, 30, 45, 60, 90, 120, 180, 240]
        .map(
          (n) =>
            '<option value="' +
            n +
            '" ' +
            (n === 60 ? "selected" : "") +
            ">" +
            durationLabel(n) +
            "</option>",
        )
        .join("") +
      '</select></label></div><details class="compact-disclosure compose-extra"' + (compactDisclosureOpen(optionalState) ? " open" : "") +
      '><summary><span>' + rlText("地点与说明", "Location and details") + '</span><small>' + rlText("选填", "Optional") + '</small></summary><div class="compact-disclosure-body">' +
      rlText('<label>地点或会议链接 <small>选填</small><input name="location" maxlength="180"></label><label>活动说明 <small>选填</small><textarea name="description" maxlength="1000" rows="3"></textarea></label>', '<label>Location or meeting link <small>Optional</small><input name="location" maxlength="180"></label><label>Description <small>Optional</small><textarea name="description" maxlength="1000" rows="3"></textarea></label>') +
      '</div></details></section>' +
      rlText('<section class="panel"><div class="panel-heading"><span class="chapter">02</span><h2>候选日期</h2></div><label>参考时区<select name="timezone">', '<section class="panel"><div class="panel-heading"><span class="chapter">02</span><h2>Candidate dates</h2></div><label>Reference time zone<select name="timezone">') +
      zones(TZ) +
      "</select></label>" +
      note(rlText("至少 3 个、最多 18 个候选时间。请留出更多选择，确保场次不重叠。", "Choose 3–18 candidate times. Include enough options to schedule all sessions without overlap.")) +
      '<div id="series-dates"></div>' +
      button(ic("plus", 16) + rlText(" 添加候选", " Add a candidate"), "series-add", "btn quiet small") +
      newDeadlineFields() +
      "</section>" +
      errbox +
      rlText('<button class="btn primary" type="submit">创建并分享 ', "<button class=\"btn primary\" type=\"submit\">Create and share ") +
      ic("arrow") +
      '</button></div><aside class="compose-aside"><div class="aside-mark">' +
      ic("group", 30) +
      rlText("</div><h2>更多时间，照顾更多人</h2><p>推荐组合先尽量避免必到成员无法参加，再考虑哪些人可能在整个系列中缺席。你可以选用推荐，也可以自行决定每场时间。</p><hr><p>", "</div><h2>More times, more opportunities to attend</h2><p>The recommendation prioritizes required attendees, then considers who might miss the entire series. Use it or choose the times yourself.</p><hr><p>") +
      ic("shield", 16) +
      rlText(" 管理者可查看回应者称呼和参与覆盖；参与者可查看自己的回应。</p></aside></form></section>", " Organizers see respondent names and individual attendance totals; participants see their own responses.</p></aside></form></section>"),
    rlText("新建系列", "New series"),
  );
  const rows = $("#series-dates"),
    form = $("#series-create");
  bindCompactDisclosure($(".compose-extra", form), optionalState);
  const getSlots = candidateFields(form, rows, {
    addButton: $("#series-add"), min: 3, max: 18, initial: [1, 3, 5, 8], increment: 2, base: today,draftRows:draft?.rows,draftState:draft?.candidateState,valid,
  });
  restoreCompose(form,draft);
  calendarCheck=mountCandidateCalendarCheck({form,rows,before:rows.previousElementSibling?.classList.contains("candidate-compact")?rows.previousElementSibling:rows,kind:"series",action:"create",valid,account:expectedAccount,request:accountApi(valid,expectedAccount),allowed:()=>state.user?.id===expectedAccount,
    read:()=>({entries:candidateCalendarRows(rows,form.elements.timezone.value),duration:Number(form.elements.duration.value),sessions:Number(form.elements.sessionCount.value)})});
  if(!baseline && !draft)baseline=captureCompose(form,rows);
  if(recovered)form.insertAdjacentHTML("beforebegin",restoredMessage());
  state.captureDraft={owner:state.user?.id||null,read:()=>{
    if(completed || !form.isConnected)return null;
    const value=captureCompose(form,rows);
    return !baseline || composeChanged(value,baseline) ? {kind:"compose-series",value} : null;
  }};
  state.translateVote=()=>render(captureCompose(form,rows),recovered);
  bindForm(form, async (f) => {
    const organizer=expectedAccount;
    if(state.user?.id!==organizer)return;
    const slots=getSlots(),duration=Number(f.get("duration")),sessions=Number(f.get("sessionCount"));
    const deadline=deadlineFromForm(f,f.get("timezone"));
    if(calendarCheck && !(await calendarCheck.allowSave(slots,duration,sessions)))return;
    if(!valid()||!form.isConnected||state.user?.id!==organizer)return;
    if(JSON.stringify([...f])!==JSON.stringify([...new FormData(form)]))
      throw Error(rlText("填写内容已变更，请检查后重新提交。","Your entries changed. Review them before submitting again."));
    const { id } = await api("/api/series", "POST", {
      expectedAccount,
      title: f.get("title"),
      location: f.get("location"),
      description: f.get("description"),
      workspaceId: f.get("workspaceId") || null,
      timezone: f.get("timezone"),
      duration,
      sessionCount: sessions,
      replyDeadline: deadline,
      slots,
    });
    completed=true; navigation?.forget();
    if (!valid() || state.user?.id !== organizer) {
      if (organizer && state.user?.id === organizer)
        toast(rlText(
          "系列已创建。可在系列计划中查看；若列表已打开，请刷新。",
          "Series created. Find it in Series plans; refresh the list if it is already open.",
        ));
      return;
    }
    go("/s/" + slug(id));
    toast(rlText("系列已创建", "Series created"));
  });
  }
  render(restored,!!restored);
}
export async function renderSeriesDetail(id, valid) {
  const navigation=state.navigationDraft;
  const url = "/api/series/" + slug(id);
  let scope=await invitationScope(url,valid);
  let data=scope.data,
    mode=data.isOwner?"manage":"vote",
    zone = TZ,
    selected = new Set(),
    values = {},
    draftName = "", answeredExpanded = false, profileExpanded = false, pastExpanded = false, candidateDraftStale = false,
    recoveredDraft=false,responseChangedNotice="";
  if (!valid()) return;
  const visitorRequest=scope.visitor;
  let needsAccountReview=!state.identityKnown||scope.review;
  const setViewScope=()=>{if(valid())state.accountBoundView=!!scope.account&&(!!data.isOwner||!!data.workspace);};
  setViewScope();
  async function readEvent() {
    const next=await scope.read(url);
    if(!valid())return next;
    data=next;
    if(scope.account)scope=data.isOwner?{...scope,host:scope.read}
      :data.workspace?{...scope,host:null}:{...scope,host:null,account:null,read:visitorRequest};
    setViewScope();
    return data;
  }
  const guestShareState = { compactOpen: false }, ballotHistory = {};
  let originalResponseOpen=false;
  const calendarExport=createSeriesCalendarExport({
    getView:()=>({event:data.series,mine:data.mine,account:state.user?.id||null}),valid,path:url+"/calendar.ics",refresh:()=>refresh(),
  });
  const restore = () => {
    selected = new Set(
      data.series.status === "final"
        ? data.series.finalSlots
        : trustedRecommendation() ? data.result.slotIds : [],
    );
    values = { ...(data.mine?.choices || {}) };
    draftName = data.mine?.name || "";
  };
  restore();
  const responseId=()=>data.mine?.id||null;
  const remembered=navigation?.take("vote-series");
  if(remembered && repliesOpen(data.series) && remembered.responseId===responseId()){
    draftName=remembered.name;values=activeDraft(data.series,data.mine?.choices,remembered.choices);
    mode=remembered.mode==="manage"&&data.isOwner?"manage":"vote";
    zone=remembered.zone||zone;answeredExpanded=!!remembered.answeredExpanded;profileExpanded=!!remembered.profileExpanded;pastExpanded=!!remembered.pastExpanded;
    recoveredDraft=true;
  }
  const markResponseChanged=(previousId)=>{
    candidateDraftStale=false;recoveredDraft=false;navigation?.forget();
    responseChangedNotice=previousId&&!responseId()
      ? rlText("这份回应已不在此设备。请在持有它的设备修改；如需另行参与，可重新填写。","This response is no longer on this device. Edit it on the device that holds it, or start a new response.")
      : rlText("此设备上的回应已变更。请核对当前回应再操作。","The response on this device has changed. Review the current response before editing.");
  };
  state.captureDraft={owner:state.user?.id||null,read:()=>{
    if(!valid() || !repliesOpen(data.series))return null;
    const accepted=activeDraft(data.series,values),stored=activeDraft(data.series,data.mine?.choices);
    if(draftName===(data.mine?.name||"") && JSON.stringify(accepted)===JSON.stringify(stored))return null;
    return {kind:"vote-series",value:{responseId:responseId(),name:draftName,choices:accepted,zone,mode,
      answeredExpanded:$("#candidate-answered")?.open??answeredExpanded,profileExpanded:$("#candidate-profile")?.open??profileExpanded,pastExpanded:$("#candidate-past")?.open??pastExpanded}};
  }};
  async function restoreResponseStatus(previousId){
    mode="vote";recoveredDraft=false;candidateDraftStale=false;navigation?.forget();
    await refresh();
    if(!valid())return;
    markResponseChanged(previousId);draw();focusVisible($("#response-changed-notice"));
  }
  async function refreshForTransfer(){
    const prior=responseId(),name=draftName,choices=values;
    await readEvent();
    if(!valid())return;
    if(prior===responseId()){draftName=name;values=activeDraft(data.series,data.mine?.choices,choices);}
    else{restore();recoveredDraft=false;candidateDraftStale=false;navigation?.forget();}
    if(!data.isOwner)mode="vote";
    draw();
  }
  async function refresh(options={}) {
    await readEvent();
    if (valid()) {
      if (!data.isOwner) mode = "vote";
      restore(); candidateDraftStale = false;
      if(options.accountRecovered){
        recoveredDraft=false;navigation?.forget();
        if(state.captureDraft)state.captureDraft.owner=state.user?.id||null;
        if(options.hadUnverifiedDraft)responseChangedNotice=rlText("先前未确认账户时填写的回应未保留，请重新填写。","Choices entered before your account was confirmed were not retained. Please review your response.");
      }
      draw();
    }
  }
  async function action(request,p,m,b) {
    await request(url+p,m,b);
    await refresh();
  }
  function trustedRecommendation() {
    return data.result && data.result.totalYes > 0 && !data.result.requiredNo && !data.result.requiredMaybe &&
      !data.result.requiredUnanswered && !data.result.totalUnanswered;
  }
  const returnToResponse = () => !data.isOwner && data.mine && repliesOpen(data.series)
    ? '<button type="button" class="btn quiet small series-result-jump" id="series-back-response">' + rlText("返回我的回应", "Return to my response") + "</button>" : "";
  function resultHTML({split=false,asideContent=""}={}) {
    const r = data.result,
      s = data.series;
    if (!r)
      return '<section class="panel series-results">' + (data.series.responseCount
        ? (s.pendingResponseCount > 0
          ? rlText('<div class="empty"><h3 id="series-results-heading">还需补充回应</h3><p>需要足够已获完整回应且互不重叠的时间，才能给出组合。</p></div>',
            '<div class="empty"><h3 id="series-results-heading">Waiting for more responses</h3><p>A combination needs enough non-overlapping times with complete responses.</p></div>')
          : rlText('<div class="empty"><h3 id="series-results-heading">当前没有可行组合</h3><p>部分候选已过或与既有安排冲突，剩余时间不足以排完全部场次。</p></div>', '<div class="empty"><h3 id="series-results-heading">No feasible combination right now</h3><p>Some candidates are in the past or conflict with existing commitments, leaving too few times for all sessions.</p></div>'))
        : rlText('<div class="empty"><h3 id="series-results-heading">等待第一份回应</h3><p>收集后将显示多场组合与参与覆盖情况。</p></div>', "<div class=\"empty\"><h3 id=\"series-results-heading\">Waiting for the first response</h3><p>Recommended session combinations and attendance coverage appear after participants respond.</p></div>")) + returnToResponse() + "</section>";
    const chosen = r.slotIds
      .map((sid, i) => {
        const slot = s.slots.find((x) => x.id === sid),
          a = r.perSession[i];
        return (
          '<li class="series-session'+(s.status==="final"?' series-calendar-session':'')+'"><div>'+
          (s.status==="final"?calendarExport.choicesFor(slot,i,zone):
            '<span class="chapter" aria-hidden="true">0'+(i+1)+'</span><strong>'+esc(fmt(slot,zone))+"</strong>") +
          '</div><div class="series-count"><span class="pill done">' +
          a.yes +
          rlText(' 可以</span><span class="pill">', " yes</span><span class=\"pill\">") +
          a.maybe +
          rlText(" 待定</span><span>", " maybe</span><span>") +
          a.no +
          rlText(" 不便</span>", " no</span>") +
          (a.unanswered ? '<span class="pill candidate-unknown">' + a.unanswered + rlText(" 未回应"," unanswered") + "</span>" : "") +
          "</div></li>"
        );
      })
      .join("");
    const hist = r.histogram
      .map(
        (n, i) =>
          '<div class="series-bar-row"><span>' +
          i +
          rlText(' 场</span><div class="series-bar"><span style="width:', (i === 1 ? " session" : " sessions") + "</span><div class=\"series-bar\"><span style=\"width:") +
          Math.round((n / Math.max(1, s.responseCount)) * 100) +
          '%"></span></div><b>' +
          n +
          rlText(" 人</b></div>", (n === 1 ? " participant" : " participants") + "</b></div>"),
      )
      .join("");
    const primary =
      '<section class="panel series-results'+(split?' series-calendar-primary':'')+'"><div class="panel-heading">' +
      ic("calendar", 25) +
      '<div><h2 id="series-results-heading">' +
      (s.status === "final" ? rlText("系列已定档", "Series confirmed") :
        trustedRecommendation()
          ? (r.totalYes === s.responseCount*s.sessionCount ? rlText("所有人可参加的组合", "Everyone can attend") : rlText("当前优选组合", "Best available combination"))
          : rlText("当前组合 · 尚需协调", "Current combination · coordination needed")) +
      '</h2><p class="hint">' +
      (s.status === "final"
        ? rlText("选择要加入日历的场次。", "Choose sessions to add to your calendar.")
        : rlText("优先必到成员，尽量让更多人有确认可参与的场次。", "Prioritize required attendees and give more participants a chance to attend.")) +
      '</p></div></div>' + returnToResponse() + '<ol class="series-sessions">' +
      chosen + '</ol>' + (s.status==="final"?calendarExport.tools():"");
    const stats =
      (split?'<h2 id="series-attendance-heading">':'<h3>')+
      rlText("每个人能确认参与几场","Number of sessions each participant can attend")+
      (split?'</h2>':'</h3>')+
      '<div class="series-bars" role="group" aria-label="'+esc(rlText("参与场次人数分布","Distribution of confirmed attendance"))+'">'+
      hist +
      '</div><div class="series-outcome"><span><strong>' +
      r.totalYes +
      rlText("</strong> 人次确认可以</span><span><strong>", (r.totalYes === 1 ? "</strong> confirmed attendance</span><span><strong>" : "</strong> confirmed attendances</span><span><strong>")) +
      r.requiredNo +
      rlText("</strong> 必到人次冲突</span>", (r.requiredNo === 1 ? "</strong> conflict for required attendees</span>" : "</strong> conflicts for required attendees</span>")) +
      (r.totalUnanswered ? '<span><strong>' + r.totalUnanswered + rlText("</strong> 人次未回应</span>", "</strong> unanswered responses</span>") : "") +
      "</div>" +
      (r.requiredUnanswered || r.requiredMaybe ? '<p class="hint">' + esc(rlText("其中必要成员 " + (r.requiredMaybe||0) + " 人次待定，" + (r.requiredUnanswered||0) + " 人次未回应。", "Required attendees: " + (r.requiredMaybe||0) + " maybe, " + (r.requiredUnanswered||0) + " unanswered.")) + "</p>" : "") +
      (r.mine
        ? rlText('<p class="notice">按你的回应，你能确定参加 ', "<p class=\"notice\">Based on your response, you can attend ") +
          r.mine.yes +
          " / " +
          s.sessionCount +
          rlText(" 场。</p>", " sessions.</p>")
        : "") +
      (data.isOwner && r.coverage?.length
        ? rlText('<details><summary>查看每位参与者的覆盖情况</summary><ul class="plain-list">', "<details><summary>View attendance coverage for each participant</summary><ul class=\"plain-list\">") +
          r.coverage
            .map(
              (p) =>
                "<li><b>" +
                esc(data.people.find((x) => x.id === p.id)?.name) +
                "</b><span>" +
                p.yes +
                rlText(" 场可以 · ", " yes · ") +
                (p.possible - p.yes) +
                rlText(" 场待定", " maybe") +
                (p.unanswered ? rlText(" · ", " · ") + p.unanswered + rlText(" 场未回应", " unanswered") : "") + "</span></li>",
            )
            .join("") +
          "</ul></details>"
        : "");
    return split?primary+'</section><aside class="series-final-response-tools"><section class="panel series-attendance" aria-labelledby="series-attendance-heading">'+stats+'</section>'+asideContent+'</aside>':
      primary+stats+'</section>';
  }
  function voteHTML() {
    const s = data.series;
    if (s.status === "final")
      return resultHTML({split:true,asideContent:data.mine?
        '<details id="series-original-response" class="panel series-original-response"'+(originalResponseOpen?" open":"")+
        '><summary>'+esc(rlText("查看原回应","View your earlier responses"))+'</summary>'+readOnlyResponses(s,data.mine,zone)+'</details>'+
        '<div class="actions response-transfer-actions">'+transferAction(data.mine)+"</div>":""});

    if (!repliesOpen(s))
      return readOnlyResponses(s, data.mine, zone) + (data.mine ? '<div class="actions response-transfer-actions">'+transferAction(data.mine)+"</div>" : "") + resultHTML();
    return (
      '<section class="panel"><div class="panel-heading">' +
      ic("group", 24) +
      rlText('<div><h2 id="series-response-heading">你的时间意向</h2><p class="hint">选出每个候选时段的真实情况；不确定就选待定。</p></div></div>', '<div><h2 id="series-response-heading">Your availability</h2><p class="hint">Choose your availability for every time. Select Maybe if you are unsure.</p></div></div>') +
      '<form id="series-vote">' +
      ((pendingSlots(s,data.mine).length || candidateDraftStale) ? responseHeading(s,data.mine,candidateDraftStale) : data.mine ? recordedResponse({editable:true}) : "") +
      candidateProfile(s,data.mine,draftName,
        rlText('<label>你的称呼<input name="name" required maxlength="60" aria-describedby="series-name-help" value="', '<label>Your name<input name="name" required maxlength="60" aria-describedby="series-name-help" value="') +
        esc(draftName) + rlText('"></label><p class="hint" id="series-name-help">管理者可见你的称呼与参与场次统计；其他参与者只能看自己的回应、参与场次及汇总。</p><div id="series-busy-check"></div>', '"></label><p class="hint" id="series-name-help">People who manage this plan can see your name and your attendance totals. Other participants see their own responses, their attendance totals, and the group results.</p><div id="series-busy-check"></div>'), profileExpanded) +
      (data.mine && !data.isOwner && !pendingSlots(s,data.mine).length ? '<button type="button" class="btn quiet small series-result-jump" id="series-view-results">' + rlText("查看组合结果", "View results") + " " + ic("right",16) + "</button>" : "") +
      (!data.isOwner ? personalComparisonControl() : "") +
      responseProgress(respondableSlots(s), values) +
      responseGroups(s, data.mine, slots => '<div class="series-ballot vote-matrix">' +
        voteMatrixRows(slots, zone, {
          labels: choices(), symbols: { yes: "check", maybe: "maybe", no: "no" },
          values, nameForSlot: id => "choice-" + slug(id), kind: "series", duration: s.duration,
        }) + "</div>", answeredExpanded) +
      pastResponses(s,data.mine,zone,pastExpanded) +
      errbox +
      '<div class="actions"><button class="btn primary" type="submit">' +
      (data.mine ? (pendingSlots(s,data.mine).length ? rlText("提交更新","Submit updated response") : rlText("更新回应", "Update response")) : rlText("提交回应", "Submit response")) +
      ic("check") +
      "</button>" +
      (data.mine ? button(rlText("撤回回应", "Withdraw response"), "withdraw") + transferAction(data.mine) : "") +
      (data.mine && !data.isOwner && pendingSlots(s,data.mine).length ? '<button type="button" class="btn quiet small series-result-jump" id="series-view-results">' + rlText("查看组合结果", "View results") + " " + ic("right",16) + "</button>" : "") +
      "</div></form></section>" +
      resultHTML()
    );
  }
  function manageHTML() {
    const s = data.series;
    return (
      '<section class="panel"><div class="panel-heading">' +
      ic("flag", 24) +
      rlText("<div><h2>安排 ", "<div><h2>Schedule ") +
      s.sessionCount +
      rlText(' 场活动</h2><p class="hint">', " sessions</h2><p class=\"hint\">") +
      (s.status === "final"
        ? rlText("如需更换日期，可重新开放已有回应。", "Reopen responses if you need to change the dates.")
        : rlText("选择符合场次要求的时段，有合适的组合也可直接采用。", "Choose dates for the required number of sessions, or adopt a suitable combination when available.")) +
      "</p></div></div>" +
      (s.status === "final"
        ? button(rlText("重新开放", "Reopen responses"), "reopen")
        : '<div class="candidate-result-actions">' + candidateAction(s) +
          (trustedRecommendation() ? button(rlText("采用优选", "Use best combination"), "recommend") :
            (data.result && data.result.totalYes ? '<p class="hint">' + esc(rlText("当前组合仍有不便或未确认的必要成员，请先协调。","The current combination has required attendees who are unavailable or have not confirmed. Coordinate before choosing.")) + "</p>" : "")) +
          '<div id="candidate-update-result"></div>' +
          '</div><form id="series-finalize"><div class="series-selection-summary"><p id="selected-count" role="status" aria-atomic="true"></p>' +
          '<button type="button" class="btn quiet small" id="series-selection-jump" hidden></button></div>' +
          '<fieldset aria-describedby="selected-count"><legend class="sr">'+esc(rlText("选择系列日期","Select series dates"))+'</legend><div class="series-final-choices">' +
          s.slots
            .map(
              (x) => {
                const {day,time}=sessionTime(x,s.duration,zone),slotId=slug(x.id),errorId="series-conflict-"+slotId;
                return '<label class="series-check"><input type="checkbox" name="slot" value="' +
                slotId + '" aria-describedby="'+errorId+'" ' +
                (selected.has(x.id) ? "checked" : "") +
                (data.blockedSlots?.includes(x.id) ||
                !isFutureCandidate(s,x)
                  ? " disabled"
                  : "") +
                '><span class="series-selection-info"><span class="series-selection-period"><strong>' +
                esc(day)+'</strong><span>'+esc(time)+'</span></span>' +
                (!isFutureCandidate(s,x)
                  ? '<small>'+rlText("时间已过", "Past time")+'</small>'
                  : data.blockedSlots?.includes(x.id)
                    ? '<small>'+rlText("已有安排", "Already busy")+'</small>'
                    : "") +
                (data.ranking?.length ? '<small class="series-candidate-counts">' + (()=> {
                  const row = data.ranking.find(r=>r.slotId===x.id);
                  if (!row) return "";
                  return esc(rlText("可以 ", "Yes ") + row.yes + rlText(" · 待定 ", " · Maybe ") + row.maybe +
                    rlText(" · 不便 ", " · No ") + row.no +
                    (row.unanswered ? rlText(" · 未回应 ", " · Unanswered ") + row.unanswered : ""));
                })() + "</small>" : "") +
                '<small id="'+errorId+'" class="series-selection-error" hidden></small></span></label>';
              },
            )
            .join("") +
          '</div></fieldset><p class="hint" data-selection-end aria-hidden="true"></p>' +
          errbox +
          rlText('<button class="btn primary" type="submit">确定这些日期 ', "<button class=\"btn primary\" type=\"submit\">Confirm these dates ") +
          ic("check") +
          "</button></form>") +
      rlText("<hr><h3>参与者 · ", "<hr><h3>Participants · ") +
      s.responseCount +
      "</h3>" +
      (data.people.length
        ? '<ul class="plain-list">' +
          data.people
            .map(
              (p) =>
                "<li><span>" +
                esc(p.name) +
                " <small>#" +
                esc(p.id.slice(0, 6)) +
                '</small></span><div class="actions">' +
                (s.status === "open"
                  ? '<label class="series-required"><input type="checkbox" data-required="' +
                    slug(p.id) +
                    '" ' +
                    (p.required ? "checked" : "") +
                    rlText('> 必到</label><button type="button" class="btn quiet small" data-remove="', "> Required</label><button type=\"button\" class=\"btn quiet small\" data-remove=\"") +
                    slug(p.id) +
                    rlText('">移除</button>', "\">Remove</button>")
                  : p.required
                    ? rlText('<span class="pill">必到</span>', "<span class=\"pill\">Required</span>")
                    : "") +
                "</div></li>",
            )
            .join("") +
          "</ul>"
        : rlText('<p class="hint">还没有参与者。把邀请链接发给大家。</p>', "<p class=\"hint\">No participants yet. Share the invitation link with the group.</p>")) +
      (data.canMove
        ? rlText('<hr><form id="series-move"><label>移动到空间<select name="space"><option>正在读取…</option></select></label>', "<hr><form id=\"series-move\"><label>Move to team space<select name=\"space\"><option>Loading…</option></select></label>") +
          errbox +
          rlText('<button class="btn quiet" type="submit">移动系列</button></form>', "<button class=\"btn quiet\" type=\"submit\">Move series</button></form>")
        : "") +
      rlText('<hr><details><summary>编辑系列信息</summary><form id="series-edit"><label>系列名称<input name="title" required maxlength="120" value="', "<hr><details><summary>Edit series details</summary><form id=\"series-edit\"><label>Series title<input name=\"title\" required maxlength=\"120\" value=\"") +
      esc(s.title) +
      rlText('"></label><label>地点<input name="location" maxlength="180" value="', "\"></label><label>Location<input name=\"location\" maxlength=\"180\" value=\"") +
      esc(s.location) +
      rlText('"></label><label>说明<textarea name="description" rows="3" maxlength="1000">', "\"></label><label>Description<textarea name=\"description\" rows=\"3\" maxlength=\"1000\">") +
      esc(s.description) +
      "</textarea></label>" +
      (s.status === "final"
        ? note(rlText("日期已确定，保存后提醒参加者再次下载日历。", "Dates are confirmed. Ask participants to download the updated calendar after saving."))
        : "") +
      errbox +
      rlText('<button type="submit" class="btn quiet">保存系列信息</button></form></details><hr>', "<button type=\"submit\" class=\"btn quiet\">Save series details</button></form></details><hr>") +
      lifecyclePanel(s) +
      button(rlText("删除这个系列", "Delete this series"), "delete-series", "btn quiet") +
      "</section>" +
      resultHTML()
    );
  }
  function resetAccountDraft(unverified=false) {
    const hadDraft=!!state.captureDraft?.read();
    restore();recoveredDraft=false;candidateDraftStale=false;navigation?.forget();
    if(state.captureDraft)state.captureDraft.owner=state.user?.id||null;
    if(hadDraft)responseChangedNotice=unverified
      ?rlText("先前未确认账户时填写的选择未保留，请重新填写。","Choices entered before your account was confirmed were not retained. Please review your response.")
      :rlText("登录账号已更换，请核对当前回应。","Your signed-in account changed. Review the current response.");
  }
  state.onAccountChanged=()=>{
    if(!valid()||scope.account)return;
    resetAccountDraft();needsAccountReview=true;draw();
  };
  async function checkManagementAccount(button) {
    if(!valid()||!button.isConnected)return;
    button.disabled=true;
    const priorOwner=state.captureDraft?.owner, oldId=responseId();
    try {
      const verified=await state.recheckAccount();
      if(!valid())return;
      if(!verified.known)throw Error(rlText("暂时无法核对账户，仍可正常回应。","Could not check your account. You can still respond."));
      const next=await invitationScope(url,valid);
      if(!valid())return;
      if(priorOwner!==(state.user?.id||null))resetAccountDraft(true);
      scope=next;data=next.data;setViewScope();needsAccountReview=false;
      if(oldId!==responseId()){restore();markResponseChanged(oldId);}
      if(data.isOwner){mode="manage";selected=new Set(data.series.status==="final"?data.series.finalSlots:trustedRecommendation()?data.result.slotIds:[]);}
      draw();focusVisible($("#main h1"));
    } catch(error) {if(valid())toast(error.message);}
    finally {if(button.isConnected)button.disabled=false;}
  }
  function draw() {
    if (!valid() || (scope.account && (!state.identityKnown || state.user?.id!==scope.account))) return;
    const accountRequest=scope.host;
    rememberCompactDisclosure($("#series-guest-share"), guestShareState);
    if ($("#candidate-answered")) answeredExpanded = $("#candidate-answered").open;
    if ($("#candidate-profile")) profileExpanded = $("#candidate-profile").open;
    if ($("#candidate-past")) pastExpanded = $("#candidate-past").open;
    if($("#series-original-response"))originalResponseOpen=$("#series-original-response").open;
    calendarExport.sync();
    const s = data.series, guest = !data.isOwner;
    const invitationLink=publicLink("/s/"+slug(id)), invitationText=s.status==="final"?seriesScheduleText(s,invitationLink):shareText(s,invitationLink),
      shareInfo={title:s.title,text:invitationText.split("\n").slice(0,-1).join("\n"),url:invitationLink};
    const shareLabel=s.status==="final"?(canShareInvitation(shareInfo)?rlText("分享安排","Share schedule"):rlText("复制确定安排","Copy schedule")):rlText("分享","Share");
    put(
      '<section class="wrap page series-page' + (guest ? " guest-poll-page" : "") + '"><div class="page-heading' + (guest ? " series-guest-header" : "") + '"><div>' +
        kicker(rlText("多场系列计划", "Multi-session plan")) +
        "<h1>" +
        esc(s.title) +
        "</h1><p>" +
        s.sessionCount +
        rlText(" 场 · ", " sessions · ") +
        durationLabel(s.duration) +
        rlText("/场 · ", " per session · ") +
        s.responseCount +
        rlText(" 人已回应", " responded") +
        (candidateCounts(s) ? " · " + candidateCounts(s) : "") +
        (data.workspace ? " · " + esc(data.workspace.name) : "") +
        "</p>" +
        (s.location
          ? "<p>" + ic("pin", 18) + " " + esc(s.location) + "</p>"
          : "") +
        (s.description
          ? '<p class="series-description">' + esc(s.description) + "</p>"
          : "") +
        '</div><span class="pill ' +
        (s.status === "final" ? "done" : "") +
        '">' +
        eventLabel(s) +
        '</span></div><div class="actions' + (guest ? " series-guest-actions" : "") + '">' +
        (guest ? '<details id="series-guest-share" class="compact-disclosure guest-share"' + (compactDisclosureOpen(guestShareState) ? " open" : "") + '><summary><span>' + ic("link",16) + " " + rlText("分享邀请", "Share invitation") + '</span></summary><div class="compact-disclosure-body">' : "") +
        button(ic("link")+" "+shareLabel, "series-share", "btn primary") +
        button(rlText("复制链接", "Copy link"), "series-copy") +
        (guest ? "</div></details>" : "") +
        button(rlText("刷新", "Refresh"), "series-refresh", "btn quiet") +
        (data.isOwner
          ? '<div class="tabs"><button type="button" data-mode="vote" aria-pressed="' +
            (mode === "vote") +
            rlText('">参与</button><button type="button" data-mode="manage" aria-pressed="', "\">Respond</button><button type=\"button\" data-mode=\"manage\" aria-pressed=\"") +
            (mode === "manage") +
            rlText('">管理</button></div>', "\">Manage</button></div>")
          : "") +
        "</div>" +
        replyNotice(s, zone) +
        (guest && needsAccountReview ? '<div class="notice invitation-account-check"><span>'+esc(rlText("需要管理这份计划？请核对当前登录状态。你仍可正常回应。","Need to manage this plan? Check your account. You can still respond."))+'</span><button class="btn quiet small" type="button" id="check-invitation-account">'+esc(rlText("核对账户","Check account"))+'</button></div>':"") +
        (recoveredDraft ? restoredMessage() : "") +
        (responseChangedNotice ? '<p id="response-changed-notice" class="draft-restored" role="status">' + esc(responseChangedNotice) + "</p>" : "") +
        rlText('<label class="series-zone">显示时区<select id="series-zone">', "<label class=\"series-zone\">Display time zone<select id=\"series-zone\">") +
        zones(zone) +
        '</select></label><div class="series-layout">' +
        (mode === "manage" ? manageHTML() : voteHTML()) +
        "</div>" + (!data.isOwner && (data.mine || s.status === "final") ? '<aside class="actions" aria-label="' + rlText("开始另一份计划", "Start another plan") + '"><span class="hint">' + rlText("还想安排下一组活动？", "Planning another set of events?") + "</span>" + linkButton("/series/new", rlText("创建自己的系列计划", "Create your own series plan"), "plus", "quiet") + "</aside>" : "") + "</section>",
      s.title,
    );
    state.translateVote = guest ? draw : null;
    calendarExport.bind($(".series-results"));
    const sourceMine=data.mine;
    $("#check-invitation-account")?.addEventListener("click",e=>checkManagementAccount(e.currentTarget));
    bindResponseTransfer({base:url,route:"/s/"+slug(id),mine:sourceMine,event:s,valid,request:visitorRequest,
      getMine:()=>data.mine,refresh:refreshForTransfer,onSourceChanged:()=>restoreResponseStatus(sourceMine?.id||null),
      hasUnsavedDraft:()=>!!state.captureDraft?.read(),
      onClaimed:()=>{
        recoveredDraft=false;candidateDraftStale=false;responseChangedNotice="";navigation?.forget();
        navigation?.forgetUnsubmittedResponse("vote-series");mode="vote";restore();
        draw();focusVisible($("#series-results-heading")&&data.series.status==="final"?$("#series-results-heading"):($(".candidate-response-notice")||$("#series-response-heading")||$(".lifecycle-readonly h2")||$("#main")));
      }});
    if (data.isOwner && mode === "manage")
      bindCandidateEditor({event:s,zone,base:url,kind:"series",refresh,valid,
        invitation:publicLink("/s/"+slug(id)),getLatest:()=>data.isOwner ? data.series : null,canCheckCalendar:()=>!!data.canMove,account:scope.account,request:accountRequest});
    if (data.isOwner && mode === "manage")
      bindLifecycle({
        event: s,
        base: url,
        urlPrefix: "/s/",
        workspace: data.workspace,
        refresh,
        valid,request:accountRequest,
      });
    if (guest) bindCompactDisclosure($("#series-guest-share"), guestShareState);
    $("#series-view-results")?.addEventListener("click", () => focusVisible($("#series-results-heading")));
    $("#series-back-response")?.addEventListener("click", () => focusVisible($("#series-response-heading")));
    $("#series-share").onclick=()=>shareInvitation(shareInfo,navigator,s.status==="final"?()=>copy(invitationText):copy).catch(()=>toast(rlText("暂时无法分享，请使用复制链接。","Could not share. Use Copy link instead.")));
    $("#series-copy").onclick = () => copy(publicLink("/s/" + slug(id)));
    $("#series-refresh").onclick = async () => {
      if (
        $("#series-vote") &&
        Object.keys(values).length &&
        !(await confirmAction(
          rlText("刷新统计", "Refresh results"),
          rlText("尚未提交的时间选择将恢复为已保存的回应。", "Unsaved choices will be replaced with your saved response."),
          rlText("刷新", "Refresh"),
        ))
      )
        return;
      try {
        await refresh();
        toast(rlText("统计已更新", "Results updated"));
      } catch (e) {
        toast(e.message);
      }
    };
    $$("[data-mode]").forEach(
      (b) =>
        (b.onclick = () => {
          mode = b.dataset.mode;
          draw();
          $('[data-mode="' + mode + '"]').focus();
        }),
    );
    $("#series-zone").onchange = (e) => {
      zone = e.target.value;
      draw();
      $("#series-zone").focus();
    };
    const vote = $("#series-vote");
    if (vote) {
      bindResponseProgress(vote, respondableSlots(s), (id) => "choice-" + slug(id), {
        history: ballotHistory, scope: JSON.stringify([state.user?.id, data.mine?.id, s.candidateRevision]), saved: data.mine?.choices,
        onBatch(id, value) { if (value) values[id] = value; else delete values[id]; },
      });
      bindCandidateProfile(vote);
      bindPersonalComparison(vote,{kind:"series",id,event:s,slots:respondableSlots(s),valid});
      vote.oninput = (e) => {
        if (e.target.name === "name") draftName = e.target.value;
      };
      vote.onchange = (e) => {
        if (e.target.name.startsWith("choice-"))
          values[e.target.name.slice(7)] = e.target.value;
      };
      const busy = $("#series-busy-check");
      if (busy)
        import("./busy-calendar.js")
          .then((x) => {
            if (busy.isConnected)
              x.mountBusyCheck(busy, {
                slots: respondableSlots(s),
                duration: s.duration,
                timezone: zone,
              });
          })
          .catch(() => {});
      bindBallotForm(vote, [...$$("[data-mode]"), $("#series-zone"), $("#series-refresh"), $("#check-invitation-account")], async (f) => {
        const name = f.get("name"), choices = Object.fromEntries(respondableSlots(s).map((x) => [x.id, f.get("choice-" + x.id)]));
        const previousId=responseId();
        try {
          await action(visitorRequest,"/ballot", "PUT", { name, choices, candidateRevision:s.candidateRevision,responseId:previousId });
          recoveredDraft=false;responseChangedNotice="";navigation?.forget();if(valid())draw();
        }
        catch (error) {
          if(error.code==="response_changed"){await restoreResponseStatus(previousId);return;}
          if (error.code !== "candidates_changed") throw error;
          await readEvent();
          if (!valid()) return;
          mode = "vote";
          restore();
          if(previousId!==responseId()){
            markResponseChanged(previousId);draw();focusVisible($("#response-changed-notice"));return;
          }
          candidateDraftStale = true;
          draftName = name;
          values = activeDraft(data.series,values,choices);
          draw();
          focusVisible($(".candidate-response-notice") || $("#series-response-heading"));
          if (!repliesOpen(data.series))
            toast(rlText("候选时间已更新，当前回应已关闭。","Candidate times changed; responses are currently closed."));
          return;
        }
        if (valid() && data.mine) {
          revealRecordedResponse();
          toast(rlText("回应已保存", "Response saved"));
        }
      });
      if ($("#withdraw"))
        $("#withdraw").onclick = async () => {
          if (
            !(await confirmAction(
              rlText("撤回这份回应", "Withdraw this response?"),
              rlText("组织者的统计将删除你的回应。", "Your response will be removed from the organizer's results."),
              rlText("撤回", "Withdraw"),
            ))
          )
            return;
          try {
            await action(visitorRequest,"/ballot", "DELETE",{responseId:data.mine?.id||null});
            recoveredDraft=false;responseChangedNotice="";navigation?.forget();if(valid())draw();
            toast(rlText("已撤回", "Response withdrawn"));
          } catch (e) {
            if(e.code==="response_changed"){try{await restoreResponseStatus(data.mine?.id||null);}catch(error){toast(error.message);}}
            else toast(e.message);
          }
        };
    }
    const finalize = $("#series-finalize");
    if (finalize) {
      const submit=$("button[type=submit]",finalize),summary=$("#selected-count"),jump=$("#series-selection-jump"),
        end=$("[data-selection-end]",finalize),inputs=$$("input[name=slot]",finalize);
      const slotFor=id=>s.slots.find(x=>x.id===id);
      const describe=(id,relativeTo)=>{
        const x=slotFor(id);if(!x)return "";
        const {day,time}=sessionTime(x,s.duration,zone),own=slotFor(relativeTo);
        // A same-date conflict needs only the other time range. Keep the
        // date when it differs and offsets when daylight saving changes.
        return own&&localDate(own.start,zone)===localDate(x.start,zone)?time:day+" · "+time;
      };
      const checkSelection=(ids)=>{
        const overlaps=selectedSeriesConflicts(s.slots,ids,s.duration);
        const unavailable=[...ids].filter(id=>{
          const x=slotFor(id);
          return !x||data.blockedSlots?.includes(id)||!isFutureCandidate(s,x)||Date.parse(x.start)<=Date.now();
        });
        return {overlaps,unavailable,ok:ids.size===s.sessionCount&&!overlaps.size&&!unavailable.length};
      };
      const sync=()=>{
        selected=new Set(inputs.filter(x=>x.checked).map(x=>x.value));
        const result=checkSelection(selected),{overlaps,unavailable}=result;
        const count=selected.size,required=s.sessionCount;
        let text=rlText("已选择 "+count+" / "+required+" 场","Selected "+count+" / "+required+" sessions");
        if(overlaps.size)text+=" · "+rlText(overlaps.size+" 个选中时段重叠，请取消冲突的选择。",
          overlaps.size+" selected times overlap. Uncheck a conflicting time.");
        else if(unavailable.length)text+=" · "+rlText("有时段已过或不可用，请更换。","Some selected times are past or unavailable. Choose others.");
        else if(count>required)text+=" · "+rlText("请取消 "+(count-required)+" 个时段。","Uncheck "+(count-required)+(count-required===1?" time.":" times."));
        else if(count===required)text+=" · "+rlText("时间不重叠","No overlap");
        if(summary.textContent!==text)summary.textContent=text;
        end.textContent=text;
        summary.dataset.invalid=String(!!overlaps.size||!!unavailable.length||count>required);
        jump.hidden=!overlaps.size&&!unavailable.length&&!result.ok;
        jump.textContent=overlaps.size?rlText("查看重叠时段","Review overlaps"):
          unavailable.length?rlText("查看不可用时段","Review unavailable times"):rlText("前往确定","Go to confirm");
        for(const input of inputs){
          const row=input.closest(".series-check"),message=$(".series-selection-error",row),
            peers=overlaps.get(input.value)||[],invalid=peers.length>0||unavailable.includes(input.value);
          row.dataset.invalid=String(invalid);
          if(invalid)input.setAttribute("aria-invalid","true");else input.removeAttribute("aria-invalid");
          const peer=peers.length?describe(peers[0],input.value):"";
          const text=peers.length?(peers.length>1?
            rlText("与 "+peer+" 等 "+peers.length+" 个时段重叠","Overlaps "+peer+" and "+(peers.length-1)+" more"):
            rlText("与 "+peer+" 重叠","Overlaps "+peer)):
            unavailable.includes(input.value)?rlText("此时段已过或不可用","This time is past or unavailable"):"";
          if(message.textContent!==text)message.textContent=text;
          message.hidden=!text;
        }
        submit.disabled=!result.ok||!!finalize.dataset.busy;
        return result;
      };
      function focusProblem(result){
        const id=inputs.find(x=>result.overlaps.has(x.value)||result.unavailable.includes(x.value))?.value,
          input=inputs.find(x=>x.value===id&&!x.disabled);
        focusVisible(input||summary,{block:"center",blockMargin:8});
      }
      finalize.onchange=sync;
      jump.onclick=()=>{
        const result=sync();
        if(result.ok)focusVisible(submit,{block:"center",blockMargin:8});
        else focusProblem(result);
      };
      // Validate before opening the confirmation, including keyboard or a
      // programmatic form submission. The server still checks fresh conflicts.
      finalize.addEventListener("submit",event=>{
        const result=sync();
        if(!result.ok){event.preventDefault();event.stopImmediatePropagation();focusProblem(result);}
      },true);
      sync();
      const recommend=$("#recommend");
      if(recommend){
        recommend.disabled=!trustedRecommendation();
        recommend.onclick=()=>{
          const ids=new Set(data.result.slotIds);
          for(const input of inputs)input.checked=ids.has(input.value);
          sync();
        };
      }
      bindBallotForm(finalize,[recommend,$("#series-zone"),$("#series-refresh"),...$$("[data-mode]")],async f=>{
        const ids=new Set(f.getAll("slot"));
        try{
          if (
          await confirmAction(
            rlText("确定这组时间？", "Confirm these times?"),
            rlText("参与者可以下载包含全部活动的日历。", "Participants can download a calendar containing every session.") +
              candidateRisk(f.getAll("slot").map(sid=>data.ranking?.find(r=>r.slotId===sid)), "sessions"),
            rlText("确定", "Confirm"),
          )
        ) {
          if(!valid()||!finalize.isConnected)return;
          if(!checkSelection(ids).ok)throw Error(rlText("所选时间已经变化，请重新核对。","Selected times have changed. Review your selection."));
          try {
            await action(accountRequest,"/finalize", "POST", { slotIds: [...ids], revision:s.revision, candidateRevision:s.candidateRevision });
            toast(rlText("系列日期已确定", "Series dates confirmed"));
          } catch (error) {
            if (error.code !== "candidates_changed") throw error;
            await refresh();
            if (valid()) {
              selected = new Set(); draw();
              focusVisible($("#edit-candidates"));
              toast(rlText("候选时间已更新，请重新核对后确定。","Candidate times changed. Review the current results before confirming."));
            }
          }
        }
        }finally{
          // The shared form wrapper restores controls when the request or
          // confirmation settles. Revalidate elapsed times after that restore.
          setTimeout(()=>{if(finalize.isConnected&&valid())sync();},0);
        }
      });
    }
    $$("[data-required]").forEach(
      (b) =>
        (b.onchange = async () => {
          const previous = !b.checked;
          b.disabled = true;
          try {
            await action(accountRequest,"/people/" + b.dataset.required, "PUT", {
              required: b.checked,
            });
          } catch (e) {
            b.checked = previous;
            b.disabled = false;
            toast(e.message);
          }
        }),
    );
    $$("[data-remove]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (
            await confirmAction(
              rlText("移除回应", "Remove response"),
              rlText("该参与者的回应将从统计中移除。", "This participant's response will be removed from the results."),
              rlText("移除", "Remove"),
            )
          )
            try {
              await action(accountRequest,"/people/" + b.dataset.remove, "DELETE");
            } catch (e) {
              toast(e.message);
            }
        }),
    );
    if ($("#reopen"))
      $("#reopen").onclick = async () => {
        if (
          await confirmAction(
            rlText("重新开放", "Reopen responses"),
            rlText("原有回应仍将保存。旧日历的日期随后可能变更。", "Existing responses will be kept. Confirmed dates can then change."),
            rlText("重新开放", "Reopen"),
          )
        )
          try {
            await action(accountRequest,"/reopen", "POST", {});
          } catch (e) {
            toast(e.message);
          }
      };
    if ($("#delete-series"))
      $("#delete-series").onclick = async () => {
        if (
          await confirmAction(
            rlText("永久删除系列", "Permanently delete this series?"),
            rlText("全部回应也会删除，邀请链接不再可用。", "All responses will be deleted and the invitation link will stop working."),
            rlText("删除", "Delete"),
          )
        )
          try {
            await accountRequest(url, "DELETE", {});
            go("/series");
            toast(rlText("系列已删除", "Series deleted"));
          } catch (e) {
            toast(e.message);
          }
      };
    const details = $("#series-edit");
    if (details)
      bindForm(details, async (f) => {
        await action(accountRequest,"/details", "PUT", {
          title: f.get("title"),
          location: f.get("location"),
          description: f.get("description"),
          revision: s.revision,
        });
        toast(rlText("系列信息已保存", "Series details saved"));
      });
    const move = $("#series-move");
    if (move) {
      $("button", move).disabled = true;
      workspacesForWrite(accountRequest)
        .then((spaces) => {
          if (!move.isConnected) return;
          $("select", move).innerHTML = spaceOption(spaces, s.workspaceId);
          $("button", move).disabled = false;
          bindForm(move, async (f) => {
            if (
              await confirmAction(
                rlText("移动系列", "Move series"),
                rlText("改变系列所属空间及对应的管理权限。", "Change the team space and the associated management permissions."),
                rlText("确认移动", "Confirm move"),
              )
            ) {
              await action(accountRequest,"/workspace", "PUT", {
                workspaceId: f.get("space") || null,
              });
              toast(rlText("系列已移动", "Series moved"));
            }
          });
        })
        .catch((e) => {
          $("select", move).innerHTML = rlText("<option>暂时无法读取工作区</option>", "<option>Team spaces unavailable</option>");
          toast(e.message);
        });
    }
  }
  draw();
}

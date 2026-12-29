import { t as rlText } from "./i18n.js";
import { compactDisclosureOpen, bindCompactDisclosure, focusVisible } from "./mobile-flow.js";
import {
  $,
  $$,
  put,
  ic,
  kicker,
  esc,
  api,
  state,
  go,
  bindForm,
  errbox,
  toast,
  linkButton,
  durationLabel,
  dt,
  zones,
  TZ,
  localDate,
  wallToISO,
} from "./ui.js";
import {
  eventLabel,
  repliesOpen,
  newDeadlineFields,
  deadlineFromForm,
} from "./lifecycle-ui.js";
import {
  activityMode,
  activityMatches,
  activityLabel,
  activityFilterOptions,
} from "./activity-overview.js";

function noPollsHTML() {
  return '<div class="activity-empty"><div class="activity-start"><div class="activity-start-copy">' +
    kicker(rlText("从这里开始", "Start here")) +
    '<h2>' + esc(rlText("把下一次相聚定下来", "Make your next get-together happen")) +
    '</h2><p>' + esc(rlText("发起几个候选时间，把链接发给伙伴，再选择大家合适的时段。参与者无需注册。", "Suggest a few times, share the link, and find the option that works for everyone. Guests do not need an account.")) +
    '</p>' + linkButton("/new", rlText("发起第一个邀约", "Create your first group poll"), "plus") +
    '</div><div class="activity-start-steps">' +
    [["calendar", rlText("提出候选", "Suggest times"), rlText("选出你考虑的日期与时间", "Add the dates and times you are considering")],
     ["link", rlText("分享链接", "Share a link"), rlText("收集伙伴的时间意向", "Collect everyone's availability")],
     ["check", rlText("确认相聚", "Confirm the time"), rlText("查看结果，确定最终时间", "Review the results and confirm the plan")]]
      .map(([icon, title, text]) => '<div>' + ic(icon, 24) + '<span><strong>' + esc(title) + '</strong><small>' + esc(text) + '</small></span></div>').join("") +
    '</div></div><div class="activity-empty-links">' +
    [["/series/new", "calendar", rlText("安排多场相聚", "Plan a series")],
     ["/appointment-types", "link", rlText("创建预约链接", "Create a booking link")]]
      .map(([url, icon, title]) => '<a href="' + url + '">' + ic(icon, 19) + '<span>' + esc(title) + '</span>' + ic("right", 16) + '</a>').join("") +
    '</div></div>';
}

function pollRow(p) {
  const mode = activityMode(p);
  const count = Number(p.responseCount);
  const details = [
    durationLabel(p.duration),
    rlText(count + " 人已回应", count + (count === 1 ? " response" : " responses")),
    p.location || "",
    p.workspaceName || "",
    mode === "archived" ? eventLabel(p) : "",
  ].filter(Boolean);
  const deadline = p.replyDeadline && mode === "open"
    ? rlText("截止 ", "Deadline ") + dt(p.replyDeadline, TZ, {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName:"short"})
    : "";
  return '<a class="poll-tile activity-list-row" href="/p/' + encodeURIComponent(p.id) +
    '"><span class="tile-icon">' + ic("calendar", 23) + '</span><div class="tile-main"><strong>' +
    esc(p.title) + '</strong><div class="activity-meta">' +
    details.map((item) => '<span>' + esc(item) + '</span>').join("") +
    (deadline ? '<span class="activity-deadline">' + esc(deadline) + '</span>' : "") +
    '</div></div><span class="pill ' + mode + (mode === "final" ? " done" : "") + '">' +
    esc(mode === "archived" ? activityLabel("archived") : eventLabel(p)) + '</span>' + ic("right") + '</a>';
}

export async function dashboard(valid = () => true) {
  const { polls } = await api("/api/polls");
  if (!valid()) return;
  put(
    '<section class="wrap page activity-workbench"><div class="page-heading"><div>' +
      kicker(rlText("工作台", "Workspace")) +
      rlText(
        "<h1>我的邀约</h1><p>收集回应、确定时间，管理每一个邀约。</p></div>",
        "<h1>My group polls</h1><p>Collect responses, decide times, and manage your plans.</p></div>",
      ) + (polls.length ? linkButton("/new", rlText("发起邀约", "Create a group poll"), "plus") : "") +
      '</div>' + (polls.length
        ? '<div class="activity-summary"><div class="list-tools activity-filter-tools"><label class="search activity-search"><span class="sr">' +
          esc(rlText("搜索邀约标题", "Search poll titles")) + '</span><input type="search" id="search" placeholder="' +
          esc(rlText("搜索邀约标题…", "Search poll titles…")) +
          '"></label><label class="activity-filter-field"><span>' + esc(rlText("状态","Status")) +
          '</span><select id="filters">' + activityFilterOptions(polls,{currentValue:"all"}) +
          '</select></label><label class="activity-filter-field"><span>' +
          esc(rlText("所属空间", "Space")) + '</span><select id="poll-space"></select></label></div><div id="list-status" class="sr" role="status" aria-live="polite"></div><div id="list"></div></div>'
        : noPollsHTML()) + '</section>',
    rlText("我的邀约", "My group polls"),
  );
  if (!polls.length) return;
  let mode = "all", space = "all";
  const spaces = [...new Map(polls.filter((p) => p.workspaceId).map((p) => [p.workspaceId, p.workspaceName])).entries()];
  $("#poll-space").innerHTML = rlText('<option value="all">所有空间</option><option value="">个人空间</option>', '<option value="all">All spaces</option><option value="">Personal space</option>') +
    spaces.map(([key, name]) => '<option value="' + esc(key) + '">' + esc(name) + '</option>').join("");
  function draw() {
    const q = $("#search").value.trim().toLowerCase();
    const visible = polls.filter((p) => p.title.toLowerCase().includes(q) && (space === "all" || (p.workspaceId || "") === space));
    $("#filters").innerHTML=activityFilterOptions(visible,{currentValue:"all"});
    $("#filters").value=mode;
    const items = visible.filter((p) => activityMatches(p, mode));
    $("#list-status").textContent = rlText("共 " + items.length + " 个邀约", items.length + (items.length === 1 ? " poll" : " polls"));
    $("#list").innerHTML = items.length
      ? '<div class="poll-list" data-activity-list>' + items.map(pollRow).join("") + '</div>'
      : '<div class="empty activity-no-results"><span class="tile-icon">' + ic("calendar", 26) + '</span><h2>' +
        esc(rlText("没有匹配的邀约", "No matching polls")) + '</h2><p>' +
        esc(rlText("试试其他关键词、工作区或状态。", "Try a different search, space or status.")) +
        '</p><button type="button" class="btn quiet" id="clear-poll-filters">' + esc(rlText("清除筛选", "Clear filters")) + '</button></div>';
    const reset = $("#clear-poll-filters");
    if (reset) reset.onclick = () => {
      mode = "all";
      space = "all";
      $("#poll-space").value = "all";
      $("#search").value = "";
      $("#filters").value="all";
      draw();
      $("#search").focus();
    };
  }
  $("#poll-space").onchange = (e) => { space = e.target.value; draw(); };
  $("#filters").onchange = (e) => {
    mode = e.target.value;
    draw();
  };
  $("#search").oninput = draw;
  draw();
}
function offsetDate(date, add) {
  let d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
}
export async function compose(valid = () => true) {
  const { workspaces = [] } = await api("/api/workspaces");
  if (!valid()) return;
  const wid = new URL(location.href).searchParams.get("workspace");
  const spaceChoices =
    rlText(
      '<option value="">个人空间</option>',
      '<option value="">Personal space</option>',
    ) +
    workspaces
      .filter((w) => ["owner", "editor"].includes(w.role))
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
  const base = localDate(Date.now(), TZ);
  const optionalState = { compactOpen: false };
  put(
    rlText(
      '<section class="wrap page"><div class="crumb"><a href="/dashboard">我的邀约</a> / 发起邀约</div><div class="page-heading"><div>',
      '<section class="wrap page"><div class="crumb"><a href="/dashboard">My group polls</a>  / Create a group poll</div><div class="page-heading"><div>',
    ) +
      kicker(rlText("新邀约", "New group poll")) +
      rlText(
        '<h1>发起一个邀约</h1><p>先给出几个可选时间，让大家一起决定。</p></div></div><form id="create" class="compose"><div><section class="panel"><div class="panel-heading"><span class="chapter">01</span><h2>约什么？</h2></div><label>邀约标题<input name="title" placeholder="例如：周末一起吃饭" required maxlength="120" autocomplete="off"></label><label>所属空间<select name="workspaceId">',
        '<h1>Plan a get-together</h1><p>Suggest a few possible times and decide together.</p></div></div><form id="create" class="compose"><div><section class="panel"><div class="panel-heading"><span class="chapter">01</span><h2>What\'s the occasion?</h2></div><label>Poll title<input name="title" placeholder="e.g. Weekend dinner" required maxlength="120" autocomplete="off"></label><label>Space<select name="workspaceId">',
      ) +
      spaceChoices +
      rlText(
        '</select></label>',
        '</select></label>',
      ) +
      '<details class="compact-disclosure compose-extra"' + (compactDisclosureOpen(optionalState) ? " open" : "") +
      '><summary><span>' + rlText("地点与说明", "Location and details") + '</span><small>' + rlText("选填", "Optional") +
      '</small></summary><div class="compact-disclosure-body">' +
      rlText(
        '<label>地点或会议链接 <small>选填</small><input name="location" maxlength="180" placeholder="在哪里碰面？"></label><label>给大家的话 <small>选填</small><textarea name="description" maxlength="1000" rows="3" placeholder="补充活动安排、集合方式等"></textarea></label>',
        '<label>Location or meeting link <small>Optional</small><input name="location" maxlength="180" placeholder="Where will you meet?"></label><label>Message for participants <small>Optional</small><textarea name="description" maxlength="1000" rows="3" placeholder="Add plans, directions or other details"></textarea></label>',
      ) +
      '</div></details></section>' +
      rlText(
        '<section class="panel"><div class="panel-heading"><span class="chapter">02</span><h2>哪些时间合适？</h2></div><div class="row"><label>活动时长<select name="duration"><option value="15">15 分钟</option><option value="30">30 分钟</option><option value="45">45 分钟</option><option value="60" selected>1 小时</option><option value="90">1 小时 30 分钟</option><option value="120">2 小时</option><option value="180">3 小时</option><option value="240">4 小时</option><option value="480">8 小时</option></select></label><label>填写时区<select name="timezone">',
        '<section class="panel"><div class="panel-heading"><span class="chapter">02</span><h2>Which times work?</h2></div><div class="row"><label>Event duration<select name="duration"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="45">45 minutes</option><option value="60" selected>1 hour</option><option value="90">1 hour 30 minutes</option><option value="120">2 hours</option><option value="180">3 hours</option><option value="240">4 hours</option><option value="480">8 hours</option></select></label><label>Planning time zone<select name="timezone">',
      ) +
      zones(TZ) +
      rlText(
        '</select></label></div><p class="hint">按所选时区填写；受邀者打开时，看到的是自己的当地时间。</p><fieldset class="slots"><legend>候选时段</legend><div id="date-rows"></div><button class="btn quiet small" id="addslot" type="button">',
        '</select></label></div><p class="hint">Enter times in the selected zone. Invitees will see them in their own local time.</p><fieldset class="slots"><legend>Candidate times</legend><div id="date-rows"></div><button class="btn quiet small" id="addslot" type="button">',
      ) +
      ic("plus", 15) +
      rlText(" 添加时段</button></fieldset>", " Add time</button></fieldset>") +
      newDeadlineFields() +
      "</section>" +
      errbox +
      rlText(
        '<button class="btn primary" type="submit">生成邀请链接 ',
        '<button class="btn primary" type="submit">Create invitation link ',
      ) +
      ic("arrow") +
      '</button></div><aside class="compose-aside"><div class="aside-mark">' +
      ic("link", 30) +
      rlText(
        "</div><h2>发一个链接就好。</h2><p>收到邀约的人无需账户，就能选出方便的时间。</p><hr><p>",
        "</div><h2>One link is all you need.</h2><p>Invitees can choose convenient times without an account.</p><hr><p>",
      ) +
      ic("shield", 16) +
      rlText(
        " 参与者可以查看自己的回应和时段汇总，组织者可以管理回应。</p></aside></form></section>",
        " Participants see their own responses and aggregated results for each time. Organizers can manage responses.</p></aside></form></section>",
      ),
    rlText("发起邀约", "Create a group poll"),
  );
  const f = $("#create"),
    rows = $("#date-rows");
  bindCompactDisclosure($(".compose-extra", f), optionalState);
  let checkedSlots=[];
  function clearSlotIssue() {
    const issue=$(".slot-issue",rows);
    if(!issue)return;
    const row=issue.closest(".slot-input"),field=$('[aria-invalid="true"]',row);
    field?.removeAttribute("aria-invalid");field?.removeAttribute("aria-describedby");issue.remove();
  }
  function pointToSlot(row,fieldName,message) {
    const field=$('input[name="'+fieldName+'"]',row),issue=document.createElement("p");
    issue.id="candidate-issue";issue.className="form-error slot-issue";
    issue.textContent=message;row.append(issue);
    field.setAttribute("aria-invalid","true");field.setAttribute("aria-describedby",issue.id);
    focusVisible(field);
  }
  function add(date, time = "18:00") {
    if (rows.children.length >= 32) {
      toast(rlText("最多添加 32 个时段", "You can add up to 32 times"));
      return;
    }
    const div=document.createElement("div");
    div.className = "slot-input";
    div.innerHTML='<label><span class="sr"></span><input type="date" required name="date" value="'+esc(date)+'"></label>'+
      '<label><span class="sr"></span><input type="time" required name="time" value="'+esc(time)+'"></label>'+
      '<button type="button" class="icon-btn remove">'+ic("no",17)+'</button>';
    rows.append(div);
    $(".remove", div).onclick = () => {
      if (rows.children.length === 2) return;
      const neighbour=div.nextElementSibling||div.previousElementSibling;
      clearSlotIssue();div.remove();count();focusVisible($("input[name=date]",neighbour));
    };
    count();
    return div;
  }
  function count() {
    let size = rows.children.length;
    [...rows.children].forEach((row,i)=>{
      const n=i+1,labels=$$("label .sr",row);
      labels[0].textContent=rlText("候选日期 ","Candidate date ")+n;
      labels[1].textContent=rlText("开始时间 ","Start time ")+n;
      const remove=$(".remove",row);
      remove.disabled=size<=2;remove.setAttribute("aria-label",rlText("删除第 "+n+" 个候选时段","Remove candidate "+n));
    });
    $("#addslot").disabled = size >= 32;
  }
  add(offsetDate(base, 1));
  add(offsetDate(base, 2));
  $("#addslot").onclick = () => {
    let last = rows.lastElementChild;
    let d = add(
      offsetDate($("input[name=date]", last).value || base, 1),
      $("input[name=time]", last).value || "18:00",
    );
    if (d) $("input", d).focus();
  };
  rows.addEventListener("input",clearSlotIssue);
  $('[name="timezone"]',f).addEventListener("change",clearSlotIssue);
  f.addEventListener("submit",event=>{
    if(f.dataset.busy)return;
    clearSlotIssue();checkedSlots=[];
    const timezone=$('[name="timezone"]',f).value,first=new Map(),now=Date.now();
    for(const [index,row] of [...rows.children].entries()){
      const date=$("input[name=date]",row).value,time=$("input[name=time]",row).value;
      let iso,field="time",message;
      try{iso=wallToISO(date,time,timezone);}
      catch(error){message=error.message;}
      if(!message&&first.has(iso)){
        const n=first.get(iso);
        message=rlText("与第 "+n+" 个候选时段重复，请更改日期或开始时间。","This matches candidate "+n+". Change the date or start time.");
      }else if(!message&&Date.parse(iso)<=now){
        field=date<localDate(now,timezone)?"date":"time";
        message=rlText("这个时段已经开始，请改为尚未开始的时间。","This time has already started. Choose a future date or time.");
      }
      if(message){
        event.preventDefault();event.stopImmediatePropagation();
        const summary=$("[data-error]",f);if(summary){summary.textContent="";summary.hidden=true;}
        pointToSlot(row,field,message);return;
      }
      first.set(iso,index+1);checkedSlots.push(iso);
    }
  });
  bindForm(f, async (fd) => {
    const timezone=fd.get("timezone"),slots=checkedSlots.slice();
    if (!String(fd.get("title")).trim())
      throw Error(rlText("请填写邀约标题。", "Enter a poll title."));
    const organizer = state.user?.id;
    let { poll } = await api("/api/polls", "POST", {
      title: fd.get("title").trim(),
      workspaceId: fd.get("workspaceId") || null,
      replyDeadline: deadlineFromForm(fd, timezone),
      location: fd.get("location").trim(),
      description: fd.get("description").trim(),
      timezone,
      duration: Number(fd.get("duration")),
      slots,
    });
    if (!valid() || state.user?.id !== organizer) {
      if (organizer && state.user?.id === organizer)
        toast(rlText(
          "邀约已创建。可在我的邀约中查看；若列表已打开，请刷新。",
          "Poll created. Find it in My group polls; refresh the list if it is already open.",
        ));
      return;
    }
    go("/p/" + encodeURIComponent(poll.id));
    toast(
      rlText(
        "邀约已创建，现在可以分享链接了",
        "Poll created. You can now share the link.",
      ),
    );
  });
}

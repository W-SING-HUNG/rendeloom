import { zonedFormatter } from "./iana-clock.js";
import { t as rlText, publicLink, localizedValues } from "./i18n.js";
import {
  $,
  $$,
  esc,
  ic,
  occurrenceDateTime,
  clock,
  localDate,
  wallToISO,
  bindForm,
  accountApi,
  errbox,
  go,
  toast,
  copy,
  confirmAction,
  viewDialogReady,
} from "./ui.js";

export const repliesOpen = (e) =>
  e.repliesOpen !== false && e.status !== "final";
export const eventLabel = (e) =>
  e.status === "final"
    ? rlText("已定时间", "Confirmed")
    : repliesOpen(e)
      ? rlText("征集中", "Collecting responses")
      : rlText("回应已关闭", "Responses closed");
const choiceLabels = localizedValues(() => ({
  yes: rlText("可以", "Yes"),
  maybe: rlText("待定", "Maybe"),
  no: rlText("不方便", "No"),
}));
const fmt = (v, zone) =>
  occurrenceDateTime(v, zone, {
    year: "numeric",
    month: "short",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
const dayMs = 86400000;
function dateValue(v) {
  return Date.parse(v + "T00:00:00Z");
}
export function dateShift(v, n) {
  return new Date(dateValue(v) + n * dayMs).toISOString().slice(0, 10);
}
export function shiftedSlots(slots, newDate, zone) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(newDate) ||
    !Number.isFinite(dateValue(newDate)) ||
    new Date(dateValue(newDate)).toISOString().slice(0, 10) !== newDate
  )
    throw Error(rlText("请选择有效日期。", "Choose a valid date."));
  const ordered = [...slots].sort(
    (a, b) => Date.parse(a.start) - Date.parse(b.start),
  );
  if (!ordered.length)
    throw Error(
      rlText(
        "原活动没有候选时段。",
        "The original activity has no candidate times.",
      ),
    );
  const first = localDate(ordered[0].start, zone);
  return ordered.map((s) => {
    const date = localDate(s.start, zone),
      time = clock(s.start, zone);
    const relative = (dateValue(date) - dateValue(first)) / dayMs;
    const base = wallToISO(dateShift(newDate, relative), time, zone);
    const second = Number(
      zonedFormatter("en-CA", {
        timeZone: zone,
        second: "2-digit",
      }).format(new Date(s.start)),
    );
    return new Date(
      Date.parse(base) +
        second * 1000 +
        (((Date.parse(s.start) % 1000) + 1000) % 1000),
    ).toISOString();
  });
}
export const deadlineFields = (value, zone) =>
  rlText(
    '<div class="lifecycle-deadline-row"><label>截止日期<input name="deadlineDate" type="date" value="',
    '<div class="lifecycle-deadline-row"><label>Deadline date<input name="deadlineDate" type="date" value="',
  ) +
  esc(value ? localDate(value, zone) : "") +
  rlText(
    '"></label><label>截止时间<input name="deadlineTime" type="time" value="',
    '"></label><label>Deadline time<input name="deadlineTime" type="time" value="',
  ) +
  esc(value ? clock(value, zone) : "") +
  '"></label></div>';
export function deadlineFromForm(fd, zone) {
  const date = String(fd.get("deadlineDate") || ""),
    time = String(fd.get("deadlineTime") || "");
  if (!date && !time) return null;
  if (!date || !time)
    throw Error(
      rlText(
        "请同时填写截止日期和时间，或将两项都留空。",
        "Enter both the deadline date and time, or leave both blank.",
      ),
    );
  return wallToISO(date, time, zone);
}
export const newDeadlineFields = () =>
  rlText(
    '<details class="lifecycle-optional"><summary>设置回应截止时间 <small>选填</small></summary><p class="hint">按上方选择的时区填写。截止应早于第一个候选活动开始时间；到时停止新增及编辑回应，组织者仍能定案。</p>',
    '<details class="lifecycle-optional"><summary>Set a response deadline <small>Optional</small></summary><p class="hint">Enter the deadline in the selected time zone. It must be before the first candidate starts; new and edited responses stop at that time, while the organizer can still confirm.</p>',
  ) +
  deadlineFields(null, "UTC") +
  "</details>";
export function replyNotice(e, zone) {
  if (e.status === "final") return "";
  let detail = "";
  if (e.repliesPaused)
    detail = rlText(
      "组织者已暂停收集回应。",
      "The organizer has paused responses.",
    );
  else if (e.replyClosedReason === "expired")
    detail = rlText(
      "剩余候选时间不足，组织者可以添加新时间并恢复收集。",
      "Not enough candidate times remain. The organizer can add new times and resume collecting responses.",
    );
  else if (e.repliesOpen === false)
    detail = rlText("回应截止时间已过。", "The response deadline has passed.");
  else if (e.replyDeadline)
    detail =
      rlText("回应截止：", "Response deadline: ") + fmt(e.replyDeadline, zone);
  return detail
    ? '<section class="lifecycle-banner ' +
        (e.repliesOpen === false ? "closed" : "") +
        '"><span>' +
        ic(e.repliesOpen === false ? "lock" : "clock", 19) +
        "</span><div><strong>" +
        esc(
          e.repliesOpen === false
            ? rlText("回应已关闭", "Responses closed")
            : rlText("回应时间", "Response time"),
        ) +
        "</strong><p>" +
        esc(detail) +
        (e.repliesOpen === false
          ? rlText(
              " 仍可以查看已有回应和时段汇总。",
              " You can still view existing responses and time summaries.",
            )
          : "") +
        "</p></div></section>"
    : "";
}
export function readOnlyResponses(e, mine, zone) {
  return (
    rlText(
      '<section class="panel lifecycle-readonly"><h2>我的回应</h2><p>',
      '<section class="panel lifecycle-readonly"><h2>My response</h2><p>',
    ) +
    (mine
      ? rlText("以下是你已经保存的回应。", "These are the choices you saved.")
      : rlText("当前没有你的回应。", "You have not responded yet.")) +
    "</p>" +
    (mine
      ? '<ul class="plain-list">' +
        e.slots
          .map(
            (s) =>
              "<li><span>" +
              esc(fmt(s.start, zone)) +
              "</span><b>" +
              esc(
                choiceLabels()[mine.choices?.[s.id]] ||
                  rlText("未回应", "No response"),
              ) +
              "</b></li>",
          )
          .join("") +
        "</ul>"
      : "") +
    "</section>"
  );
}
export function shareText(e, url) {
  const lines = [e.title];
  if (e.status === "final") {
    const ids = e.finalSlots || [e.finalSlotId],
      slots = e.slots.filter((s) => ids.includes(s.id));
    lines.push(
      rlText("时间已确定：", "Confirmed time: "),
      ...slots.map((s) => fmt(s.start, e.timezone)),
      rlText("参考时区：", "Time zone: ") + e.timezone,
      rlText(
        "请从链接下载最新日历。",
        "Download the latest calendar from the link.",
      ),
    );
  } else if (!repliesOpen(e)) {
    lines.push(
      rlText(
        "回应已关闭，当前汇总可在链接中查看。",
        "Responses are closed. View the current summary at the link.",
      ),
    );
  } else {
    lines.push(
      rlText(
        "请在链接中选择你方便的时间。",
        "Choose the times that work for you at the link.",
      ),
    );
    if (e.replyDeadline)
      lines.push(
        rlText("回应截止：", "Response deadline: ") +
          fmt(e.replyDeadline, e.timezone) +
          rlText("（", " (") +
          e.timezone +
          rlText("）", ")"),
      );
  }
  if (e.location) lines.push(rlText("地点：", "Location: ") + e.location);
  lines.push(url);
  return lines.join("\n");
}
export function lifecyclePanel(e) {
  const opened = e.status !== "final";
  return (
    rlText(
      '<div class="lifecycle-tools"><div class="lifecycle-title"><h3>回应与整理</h3><span class="pill">',
      '<div class="lifecycle-tools"><div class="lifecycle-title"><h3>Responses and organization</h3><span class="pill">',
    ) +
    esc(e.archived ? rlText("已归档", "Archived") : eventLabel(e)) +
    "</span></div>" +
    (opened
      ? '<form id="event-lifecycle"><label class="lifecycle-toggle"><input type="checkbox" name="paused" ' +
        (e.repliesPaused ? "checked" : "") +
        rlText(
          '> 暂停收集回应</label><p class="hint">暂停不会删除已提交的回应，组织者仍可确定时间。</p><label>回应截止 <small>选填 · ',
          '> Pause responses</label><p class="hint">Pausing does not delete responses. The organizer can still confirm a time.</p><label>Response deadline <small>Optional · ',
        ) +
        esc(e.timezone) +
        "</small></label>" +
        deadlineFields(e.replyDeadline, e.timezone) +
        rlText(
          '<p class="hint">清空日期和时间可取消截止设置。</p>',
          '<p class="hint">Clear both the date and time to remove the deadline.</p>',
        ) +
        errbox +
        rlText(
          '<button type="submit" class="btn quiet">保存回应设置</button></form>',
          '<button type="submit" class="btn quiet">Save response settings</button></form>',
        )
      : rlText(
          '<p class="hint">时间已确定。重新开放时也会重置原截止和暂停设置。</p>',
          '<p class="hint">A time is confirmed. Reopening resets its previous deadline and pause settings.</p>',
        )) +
    '<div class="lifecycle-actions"><button class="btn quiet small" type="button" id="lifecycle-archive">' +
    ic(e.archived ? "back" : "save", 15) +
    " " +
    (e.archived
      ? rlText("恢复到工作台", "Restore to current")
      : rlText("归档活动", "Archive activity")) +
    '</button><button class="btn quiet small" type="button" id="lifecycle-duplicate">' +
    ic("plus", 15) +
    rlText(
      ' 复制安排</button><button class="btn quiet small" type="button" id="lifecycle-share">',
      ' Duplicate activity</button><button class="btn quiet small" type="button" id="lifecycle-share">',
    ) +
    ic("link", 15) +
    rlText(
      ' 复制分享文案</button></div><p class="hint">归档只整理列表，不关闭公开链接、回应或已确定日历。复制会创建新的邀请链接。</p></div>',
      ' Copy sharing message</button></div><p class="hint">Archiving only organizes your list. It does not close the public link, responses or confirmed calendar. Duplicating creates a new invitation link.</p></div>',
    )
  );
}
export async function duplicateDialog(e, base, urlPrefix, workspace, valid, api=accountApi(valid)) {
  let spaces;
  try {
    spaces = (await api("/api/workspaces")).workspaces.filter((x) =>
      ["owner", "editor"].includes(x.role),
    );
  } catch (error) {
    toast(error.message);
    return;
  }
  if (!valid() || !viewDialogReady()) return;
  const d = document.createElement("dialog");
  d.className = "duplicate-dialog";
  d.setAttribute("aria-label", rlText("复制安排", "Duplicate activity"));
  const start = dateShift(localDate(Date.now(), e.timezone), 1);
  d.innerHTML =
    rlText(
      '<form id="new-copy"><h2>复制为新安排</h2><p>保留名称、说明、时长和候选时段的日期间隔，所有回应、已定时间和设置从空白开始。</p><label>新第一个候选日期<input name="firstDate" type="date" min="',
      '<form id="new-copy"><h2>Duplicate as new activity</h2><p>Keep the title, description, duration and date spacing of the candidate times. Responses, confirmed times and settings start fresh.</p><label>New first candidate date<input name="firstDate" type="date" min="',
    ) +
    localDate(Date.now(), e.timezone) +
    '" value="' +
    start +
    rlText(
      '" required></label><p class="hint">保持原本的本地时间 · ',
      '" required></label><p class="hint">Keep original local times · ',
    ) +
    esc(e.timezone) +
    rlText(
      '</p><label>保存至空间<select name="workspaceId"><option value="">个人空间</option>',
      '</p><label>Save to space<select name="workspaceId"><option value="">Personal space</option>',
    ) +
    spaces
      .map(
        (w) =>
          '<option value="' +
          esc(w.id) +
          '" ' +
          (w.id === workspace?.id ? "selected" : "") +
          ">" +
          esc(w.name) +
          "</option>",
      )
      .join("") +
    rlText(
      '</select></label><details open><summary>新候选时段</summary><ol class="lifecycle-preview"></ol></details>',
      '</select></label><details open><summary>New candidate times</summary><ol class="lifecycle-preview"></ol></details>',
    ) +
    errbox +
    rlText(
      '<div class="actions"><button type="button" class="btn quiet" data-close>取消</button><button type="submit" class="btn primary">创建新安排</button></div></form>',
      '<div class="actions"><button type="button" class="btn quiet" data-close>Cancel</button><button type="submit" class="btn primary">Create new activity</button></div></form>',
    );
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  $("[data-close]", d).onclick = () => d.close();
  const f = $("form", d),
    preview = $(".lifecycle-preview", d);
  function refresh() {
    try {
      const slots = shiftedSlots(
        e.slots,
        $("input[name=firstDate]", f).value,
        e.timezone,
      );
      preview.innerHTML = slots
        .map((s) => "<li>" + esc(fmt(s, e.timezone)) + "</li>")
        .join("");
    } catch (error) {
      preview.innerHTML = "<li>" + esc(error.message) + "</li>";
    }
  }
  const date = $("input[name=firstDate]", f);
  date.onchange = refresh;
  refresh();
  bindForm(f, async (fd) => {
    const slots = shiftedSlots(
      e.slots,
      String(fd.get("firstDate")),
      e.timezone,
    );
    const { id } = await api(base + "/duplicate", "POST", {
      slots,
      workspaceId: fd.get("workspaceId") || null,
    });
    d.close();
    if (valid()) {
      go(urlPrefix + encodeURIComponent(id));
      toast(
        rlText(
          "新安排已创建，原回应未复制。",
          "New activity created. Original responses were not copied.",
        ),
      );
    }
  });
  d.showModal();
}
export function bindLifecycle({
  event: e,
  base,
  urlPrefix,
  workspace,
  refresh,
  valid,
  request,
}) {
  const api=request||accountApi(valid);
  const f = $("#event-lifecycle");
  const payload = (patch = {}) => ({
    replyDeadline: e.replyDeadline || null,
    paused: !!e.repliesPaused,
    archived: !!e.archived,
    revision: e.lifecycleRevision,
    ...patch,
  });
  if (f)
    bindForm(f, async (fd) => {
      let deadline = deadlineFromForm(fd, e.timezone);
      if (
        e.replyDeadline &&
        fd.get("deadlineDate") === localDate(e.replyDeadline, e.timezone) &&
        fd.get("deadlineTime") === clock(e.replyDeadline, e.timezone)
      )
        deadline = e.replyDeadline;
      await api(
        base + "/lifecycle",
        "PUT",
        payload({ replyDeadline: deadline, paused: fd.has("paused") }),
      );
      await refresh();
      if(valid())toast(rlText("回应设置已保存", "Response settings saved"));
    });
  const archive = $("#lifecycle-archive");
  if (archive)
    archive.onclick = async () => {
      if (
        !(await confirmAction(
          e.archived
            ? rlText("恢复活动？", "Restore this activity?")
            : rlText("归档活动？", "Archive this activity?"),
          e.archived
            ? rlText(
                "活动会重新出现在当前列表。",
                "It will appear in your current list again.",
              )
            : rlText(
                "旧链接仍然有效，当前回应与日历不变。",
                "The original link, responses and calendar stay unchanged.",
              ),
          e.archived ? rlText("恢复", "Restore") : rlText("归档", "Archive"),
        ))
      )
        return;
      archive.disabled = true;
      try {
        await api(
          base + "/lifecycle",
          "PUT",
          payload({ archived: !e.archived }),
        );
        await refresh();
        if(valid())toast(
          e.archived
            ? rlText("已恢复", "Restored")
            : rlText("已归档", "Archived"),
        );
      } catch (error) {
        archive.disabled = false;
        toast(error.message);
      }
    };
  const clone = $("#lifecycle-duplicate");
  if (clone)
    clone.onclick = () => duplicateDialog(e, base, urlPrefix, workspace, valid, api);
  const share = $("#lifecycle-share");
  if (share)
    share.onclick = () =>
      copy(shareText(e, publicLink(urlPrefix + encodeURIComponent(e.id))));
}

// Equal lengths mean choosing the earliest finish is optimal.
export function nonOverlappingCount(starts, duration) {
  let count=0,end=-Infinity;
  for(const start of starts.map(Date.parse).sort((a,b)=>a-b)){
    if(start>=end){count++;end=start+duration*60000;}
  }
  return count;
}

export function candidateCalendarRows(rows, zone) {
  return [...rows.children].flatMap(row=>{
    const date=$("input[type=date]",row),time=$("input[type=time]",row);
    if(!date?.value || !time?.value)return [];
    try{return [{start:wallToISO(date.value,time.value,zone),element:row}];}
    catch{return [];}
  });
}

export function candidateCalendarShell(before){
  const region=document.createElement("div");
  region.className="candidate-calendar-check";
  region.innerHTML='<div class="candidate-calendar-heading"><strong>'+ic("calendar",16)+
    esc(rlText("我的 RendeLoom 日历","My RendeLoom calendar"))+'</strong>'+
    '<button type="button" class="calendar-check-again" hidden>'+esc(rlText("重新查看","Recheck"))+'</button></div>'+
    '<p class="candidate-calendar-status" role="status" aria-live="polite" tabindex="-1" data-calendar-check-status></p>';
  before.before(region);
  return {region,status:$("[data-calendar-check-status]",region),again:$("button",region)};
}

// Optional account-calendar assistance must not stop the form from opening.
let calendarModuleRetry=0;
export function mountCandidateCalendarCheck(options){
  if(!options.valid()||!options.allowed()||!options.form.isConnected)return null;
  const {region,status,again}=candidateCalendarShell(options.before);
  const active=()=>!disposed&&options.valid()&&options.allowed()&&options.form.isConnected;
  let disposed=false,instance,loading=null;
  function start(){
    if(!active()||loading)return;
    status.textContent=rlText("正在加载日历检查…","Loading calendar check…");
    const wasFocused=document.activeElement===again;
    if(wasFocused)status.focus({preventScroll:true});
    again.hidden=true;
    let timeout;
    const imported=(calendarModuleRetry
      ? import("./calendar-candidate-check.js?retry="+calendarModuleRetry)
      : import("./calendar-candidate-check.js")).catch(()=>null);
    const ready=Promise.race([imported,new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),1500);})]);
    loading=ready.then(module=>{
      clearTimeout(timeout);
      if(!module)calendarModuleRetry++;
      if(!active())return;
      if(module){
        try {
          instance=module.candidateCalendarCheck({...options,shell:{region,status,again}});
          if(instance)return;
        }catch{
          // Mounting an optional enhancement must not break the core form.
          calendarModuleRetry++;
          for(const block of $$(".candidate-calendar-check",options.form))
            if(block!==region)block.remove();
        }
      }
      status.textContent=rlText("暂时无法查看我的日历，仍可继续。","Your calendar could not be checked. You can continue.");
      again.textContent=rlText("重试","Retry");
      again.onclick=start;
      again.hidden=false;
      if(wasFocused&&document.activeElement===status)again.focus({preventScroll:true});
    }).finally(()=>{loading=null;});
  }
  again.onclick=start;start();
  return {
    schedule(){instance?.schedule();},
    dispose(){disposed=true;instance?.dispose();region.remove();},
    async allowSave(...args){
      if(loading)await loading;
      if(disposed||!options.valid()||!options.form.isConnected)return false;
      return instance ? instance.allowSave(...args) : true;
    },
  };
}

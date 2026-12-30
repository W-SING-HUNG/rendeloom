import { t } from "./i18n.js";
import { $, $$, state, dt, esc, ic, bindForm, errbox, confirmAction, localDate, clock, wallToISO, durationLabel, toast, formError, copy } from "./ui.js";
import { focusVisible } from "./mobile-flow.js";
import { candidateList, bindCandidateBatch, candidateRowValues, candidateInstant } from "./candidate-list.js";
import { isFutureCandidate } from "./candidate-ui.js";
import { mountCandidateCalendarCheck, candidateCalendarRows, nonOverlappingCount } from "./lifecycle-ui.js";

const full = (slot, zone) => dt(slot.start, zone, {
  year: "numeric", month: "short", day: "numeric", weekday: "short",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset",
});
export function openEditor({event: original, zone, base, kind, refresh, valid, invitation, getLatest, canCheckCalendar, trigger, account, request:api}) {
  let event = original, submitted = false, lock = false, finishMessage = "", pending = new Set(), calendarCheck, list;
  const expectedAccount=account;
  const maximum = kind === "series" ? 18 : 32;
  const minimum = kind === "series" ? Math.max(3, event.sessionCount) : 2;
  const d = document.createElement("dialog");
  d.className = "candidate-editor";
  d.setAttribute("aria-labelledby", "candidate-editor-title");
  d.innerHTML = '<form id="candidate-editor-form"><h2 id="candidate-editor-title">' + esc(t("编辑候选时间", "Edit candidate times")) +
    '</h2><p>' + esc(t("原邀请链接及回应保留。新增时间需要补答，撤回项不再参与投票。", "Keep the link and responses. Guests only need to answer new times. Withdrawn times leave the candidate list.")) +
    '</p><p id="candidate-closed-hint" class="notice" hidden></p><p class="candidate-zone"><b>' +
    esc(t("新增候选", "New times")) + "</b><small>" + esc(zone + " · " + durationLabel(event.duration)) +
    '</small></p><div id="candidate-new"></div><button type="button" id="candidate-new-add" class="btn quiet small">' +
    ic("plus", 16) + esc(t(" 添加时间", " Add a time")) +
    '</button><details id="candidate-existing" class="candidate-existing"><summary><span>' +
    esc(t("撤回已有时段", "Withdraw existing times")) + '</span><small id="candidate-existing-count"></small></summary><div class="compact-disclosure-body" id="candidate-existing-items"></div></details>' +
    '<details id="candidate-history" class="candidate-existing" hidden><summary><span>' +
    esc(t("已撤回时段", "Withdrawn times")) + '</span><small id="candidate-history-count"></small></summary><ul class="plain-list" id="candidate-history-items"></ul></details>' +
    '<p id="candidate-edit-summary" class="hint" role="status"></p>' + errbox +
    '<div class="actions"><button type="button" class="btn quiet" id="candidate-cancel">' + esc(t("取消", "Cancel")) +
    '</button><button type="submit" class="btn primary">' + esc(t("保存候选", "Save times")) + "</button></div></form>";
  document.body.append(d);
  const form = $("form", d), rows = $("#candidate-new", d), more = $("#candidate-new-add", d), save = $("[type=submit]", d);
  const allRows = () => [...rows.children];
  function clearError() {
    const issue = $(".slot-issue", rows);
    if (issue) {
      const field = $("[aria-invalid]", issue.parentElement);
      field?.removeAttribute("aria-invalid");
      if(field){
        const remaining=(field.getAttribute("aria-describedby")||"").split(/\s+/).filter(id=>id&&id!==issue.id);
        if(remaining.length)field.setAttribute("aria-describedby",remaining.join(" "));
        else field.removeAttribute("aria-describedby");
      }
      issue.remove();
    }
    formError(form, "");
  }
  function status() {
    const used = allRows().filter(row => $("input[type=date]", row).value || $("input[type=time]", row).value).length;
    const total = event.slots.length + used - pending.size;
    $("#candidate-edit-summary", d).textContent = t(
      "新增 " + used + " · 撤回 " + pending.size + " · 保存后 " + total + "/" + maximum + " 个候选",
      used + " new · " + pending.size + " withdrawn · " + total + "/" + maximum + " candidate times after saving");
    more.disabled = lock || allRows().length >= maximum;
    if(list)list.batch.disabled=lock;
    save.disabled = lock || (!used && !pending.size);
  }
  function numberRows() {
    allRows().forEach((row,i) => {
      const labels = $$("label .sr", row), n = i + 1;
      labels[0].textContent = t("新日期 ", "New date ") + n;
      labels[1].textContent = t("新开始时间 ", "New start time ") + n;
      $("button", row).setAttribute("aria-label", t("删除新增第 " + n + " 项", "Remove new time " + n));
    });
    status();
  }
  function addRow(date = "", time = "", move = false, renumber=true) {
    if(allRows().length>=maximum)return null;
    const row = document.createElement("div");
    row.className = "slot-input";
    row.innerHTML = '<label><span class="sr"></span><input type="date"></label><label><span class="sr"></span><input type="time"></label><button type="button" class="icon-btn remove">' + ic("no", 17) + "</button>";
    $("input[type=date]", row).value = date;
    $("input[type=time]", row).value = time;
    rows.append(row);
    $("button", row).onclick = () => {
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      list?.clearUndo();clearError(); row.remove(); numberRows();list?.render();
      focusVisible(neighbor ? $("input", neighbor) : more);
    };
    if(renumber)numberRows();
    if (move) focusVisible($("input", row));
    return row;
  }
  function buildExisting() {
    const closed = $("#candidate-closed-hint", d);
    closed.hidden = event.repliesOpen !== false;
    closed.textContent = t("回应当前已关闭。保存候选时间不会自动恢复收集；请在管理中的回应设置里重新开放。", "Responses are currently closed. Saving times will not reopen them. Use response settings under Manage to resume collection.");
    $("#candidate-existing-count", d).textContent = event.slots.length;
    $("#candidate-existing-items", d).innerHTML = event.slots.map(s =>
      '<label class="candidate-withdraw"><input type="checkbox" value="' + esc(s.id) + '"' +
      (pending.has(s.id) ? " checked" : "") + (!isFutureCandidate(event,s) ? " disabled" : "") +
      "><span>" + esc(full(s, zone)) + (!isFutureCandidate(event,s)
        ? ' <small>' + esc(t("时间已过", "Past time")) + "</small>" : "") + "</span></label>").join("");
    const history = event.withdrawnSlots || [];
    $("#candidate-history", d).hidden = !history.length;
    $("#candidate-history-count", d).textContent = history.length;
    $("#candidate-history-items", d).innerHTML = history.map(s => "<li><span>" + esc(full(s, zone)) +
      "</span><small>" + esc(t("撤回于 ", "Withdrawn ") + full({start:s.withdrawnAt}, zone)) + "</small></li>").join("");
    $$("#candidate-existing-items input", d).forEach(b => b.onchange = () => {
      if (b.checked) pending.add(b.value); else pending.delete(b.value);
      list?.clearUndo();clearError(); status();
    });
    status();
    calendarCheck?.schedule();
  }
  function setLocked(value) {
    lock = value;
    $$("input, #candidate-cancel, #candidate-new button, .candidate-actions button, .candidate-list-toggle, .candidate-compact-day, .candidate-batch-feedback button", d).forEach(el => {
      if (value) { el.dataset.candidateWasDisabled = String(el.disabled); el.disabled = true; }
      else { el.disabled = el.dataset.candidateWasDisabled === "true"; delete el.dataset.candidateWasDisabled; }
    });
    status();
  }
  function fieldError(row, field, message) {
    const issue = document.createElement("p");
    issue.className = "form-error slot-issue"; issue.id = "edit-candidate-issue";
    issue.textContent = message;
    row.append(issue);
    field.setAttribute("aria-invalid", "true"); field.setAttribute("aria-describedby",[field.getAttribute("aria-describedby"),issue.id].filter(Boolean).join(" "));
    list?.expand();focusVisible(field);
  }
  const beforeSave = (e) => {
    if (lock) return;
    clearError();
    const reject = (row, field, msg) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (field) fieldError(row, field, msg); else {list?.expand();formError(form, msg);}
    };
    const kept = event.slots.filter(s => !pending.has(s.id));
    const occupied = new Set(kept.map(s => Date.parse(s.start))), add = [];
    for (const row of allRows()) {
      const date = $("input[type=date]", row), time = $("input[type=time]", row);
      if (!date.value && !time.value) continue;
      if (!date.value || !time.value) return reject(row, date.value ? time : date, t("请补全日期与开始时间。","Enter the date and start time."));
      let iso;
      try { iso = wallToISO(date.value, time.value, zone); }
      catch (error) { return reject(row, time, error.message); }
      const ms = Date.parse(iso);
      if (ms <= Date.now()) return reject(row, date.value < localDate(Date.now(),zone) ? date : time, t("请选择尚未开始的时间。", "Choose a future time."));
      if (event.replyDeadline && Date.parse(event.replyDeadline)>Date.now() && ms<Date.parse(event.replyDeadline))
        return reject(row, time, t("时间早于回应截止。请选择截止之后的候选，或先调整截止设置。", "This time is before the response deadline. Choose a later time or adjust the deadline first."));
      if (occupied.has(ms)) return reject(row, time, t("这个候选时间已存在。请选择另一个时间。", "This candidate time already exists. Choose another time."));
      occupied.add(ms); add.push(iso);
    }
    if (!pending.size && !add.length) return reject(null,null,t("请添加或选择要撤回的时段。","Add a time or select times to withdraw."));
    const total = kept.length + add.length;
    if (total < minimum || total > maximum) return reject(null,null,t("请保留 " + minimum + " 至 " + maximum + " 个候选时间。","Keep between " + minimum + " and " + maximum + " candidate times."));
    const starts = [...occupied].filter(x => x > Date.now()).map(ms=>new Date(ms).toISOString());
    const fit=nonOverlappingCount(starts,event.duration);
    if (fit < (kind === "series" ? event.sessionCount : 1)) return reject(null,null,t("请保留足够不重叠的未来时段。","Keep enough non-overlapping future times."));
    form.payload = { revision:event.candidateRevision,add,remove:[...pending],expectedAccount };
    form.calendarStarts=starts;
  };
  form.addEventListener("submit", beforeSave);
  bindForm(form, async () => {
    const payload = form.payload;
    setLocked(true);
    try {
      if(calendarCheck && !(await calendarCheck.allowSave(form.calendarStarts,event.duration,kind==="series"?event.sessionCount:1)))return;
      if(!valid() || !d.isConnected || !d.open || state.user?.id!==expectedAccount)return;
      if (payload.remove.length && !(await confirmAction(t("撤回候选时间？","Withdraw candidate times?"),
        t("你将撤回 " + payload.remove.length + " 个时间，其历史记录由管理者保留；其他时段的回应不受影响。",
          "You are withdrawing " + payload.remove.length + " candidate times. Their history remains available to organizers, and other responses are unaffected."),
        t("撤回并保存","Withdraw and save")))) return;
      if(!valid() || !d.isConnected || !d.open || state.user?.id!==expectedAccount)return;
      await api(base + "/candidates","PUT",payload);
      submitted = true;
      finishMessage = t("候选已保存，原链接与已有回应保留。", "Times saved. Your invitation link and existing responses are retained.");
      try {
        await refresh();
      } catch {
        finishMessage += t(" 请刷新查看最新候选。", " Refresh to see the updated times.");
      }
      d.close();
    } catch (error) {
      if (error.code === "candidates_changed") {
        try {
          await refresh();
          const fresh = getLatest();
          if (!fresh || fresh.status !== "open" || fresh.candidateRevision == null) {
            d.close(); toast(error.message); return;
          }
          if (payload.add.every(time=>fresh.slots.some(slot=>slot.start===time)) &&
              payload.remove.every(id=>!fresh.slots.some(slot=>slot.id===id))) {
            submitted = true;
            finishMessage = t("这些候选更改已生效。原链接与已有回应保留。","These candidate changes are already in effect. Your invitation link and existing responses are retained.");
            d.close(); return;
          }
          event = fresh;
          list?.clearUndo();
          pending = new Set([...pending].filter(id=>fresh.slots.some(s=>s.id===id && isFutureCandidate(fresh,s))));
          setLocked(false); buildExisting();
          throw Error(t("其他人已修改候选时间。已保留你的新时间，请检查最新列表后再保存。","Someone changed the candidate times. Your new entries are retained; review the latest list before saving."));
        } catch (e) { throw e; }
      }
      throw error;
    } finally {
      if (d.isConnected && d.open && lock) setLocked(false);
    }
  });
  more.onclick = () => {list?.expand();list?.clearUndo();addRow("", "", true);};
  for(const type of ["input","change"])rows.addEventListener(type,()=>{list?.clearUndo();clearError();status();});
  d.addEventListener("cancel", e=>{if(lock || form.dataset.busy)e.preventDefault();});
  $("#candidate-cancel",d).onclick=()=>d.close();
  const leave=()=>{if(!valid()&&d.open)d.close();};
  window.addEventListener("popstate",leave);
  window.addEventListener("hashchange",leave);
  d.addEventListener("close",()=>{
    window.removeEventListener("popstate",leave);
    window.removeEventListener("hashchange",leave);
    calendarCheck?.dispose();
    d.remove();
    if (!valid()) return;
    focusVisible($("#edit-candidates") || trigger);
    if (submitted) {
      toast(finishMessage);
      const out = $("#candidate-update-result");
      if (out) {
        const message = t("候选时间已更新，点击链接补充回应。","Candidate times have changed. Open the invitation to update your response.");
        out.innerHTML = '<p role="status">' + esc(finishMessage) +
          '</p><button class="btn quiet small" type="button" id="copy-candidate-update">' +
          esc(t("复制更新通知", "Copy update message")) + "</button>";
        $("#copy-candidate-update", out).onclick = () => copy(message + "\n" + invitation);
      }
    }
  });
  addRow();
  list=candidateList({form,rows,addButton:more,newTimes:true});
  bindCandidateBatch(list.batch,()=>{
    const raw=candidateRowValues(rows),last=raw.filter(row=>row.date||row.time).at(-1);
    const first=event.slots.find(slot=>isFutureCandidate(event,slot));
    return {
      timezone:zone,min:minimum,max:maximum,published:true,replyDeadline:event.replyDeadline||null,
      initialDate:last?.date||(first?localDate(Date.parse(first.start),zone):null),
      initialTime:last?.time||(first?clock(first.start,zone):"18:00"),
      valid:()=>valid()&&d.isConnected&&d.open&&!form.dataset.busy&&!lock&&state.user?.id===expectedAccount,
      getExisting:()=>[
        ...event.slots.filter(slot=>!pending.has(slot.id)),
        ...allRows().filter(row=>$("input[type=date]",row).value||$("input[type=time]",row).value).map(row=>({start:candidateInstant(row,zone)})),
      ],
      apply(mode,plan){
        const previous={rows:candidateRowValues(rows),compact:list.isCollapsed()};
        clearError();
        // Empty templates are not new times. Partly entered rows remain.
        for(const row of allRows())if(!$("input[type=date]",row).value&&!$("input[type=time]",row).value)row.remove();
        let firstNew;
        for(const item of plan.add){const row=addRow(item.date,item.time,false,false);firstNew ||= row;}
        numberRows();
        list.afterBatch({
          message:t("已添加 "+plan.add.length+" 个候选时段。","Added "+plan.add.length+" candidate times."),
          firstNew,
          restore:()=>{
            clearError();rows.replaceChildren();
            for(const row of previous.rows)addRow(row.date,row.time,false,false);
            numberRows();list.restoreMode(previous.compact);
          },
        });
      },
    };
  });
  buildExisting(); d.showModal();
  if(canCheckCalendar?.())calendarCheck=mountCandidateCalendarCheck({
    form,rows,before:rows.previousElementSibling?.classList.contains("candidate-compact")?rows.previousElementSibling:rows,kind,action:"edit",valid:()=>valid()&&d.open,account:expectedAccount,request:api,allowed:()=>state.user?.id===expectedAccount&&canCheckCalendar?.(),
    read:()=>({duration:event.duration,sessions:kind==="series"?event.sessionCount:1,
      entries:[...candidateCalendarRows(rows,zone),...event.slots.filter(s=>!pending.has(s.id)&&isFutureCandidate(event,s))
        .map(s=>({start:s.start,element:$$("#candidate-existing-items input",d).find(input=>input.value===s.id)?.closest("label")}))]})
  });
  focusVisible($("input", rows));
}

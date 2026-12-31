import { t as rlText } from "./i18n.js";
import { $, $$, ic, localDate, wallToISO, toast, viewDialogReady } from "./ui.js";
import { focusVisible, bindCandidateFormFocus } from "./mobile-flow.js";
import { candidateList, bindCandidateBatch, candidateRowValues, candidateInstant } from "./candidate-list.js";
import { dateShift, nonOverlappingCount, deadlineFromForm } from "./lifecycle-ui.js";

// Both creation flows use the same editing and correction behavior.
export function candidateFields(form, rows, { addButton, min, max, initial, increment, base, draftRows, draftState, valid=()=>true }) {
  const timezone = form.elements.timezone;
  let checked = [], issueNode, issueField, list;
  let touched=draftState?.touched??!!draftRows;
  rows.dataset.candidateTouched=String(touched);
  function markTouched(){touched=true;rows.dataset.candidateTouched="true";list?.clearUndo();}
  bindCandidateFormFocus(form);

  function clearIssue() {
    if (!issueNode) return;
    if (issueField) {
      issueField.removeAttribute("aria-invalid");
      const remaining=(issueField.getAttribute("aria-describedby")||"").split(/\s+/).filter(id=>id&&id!==issueNode.id);
      if(remaining.length)issueField.setAttribute("aria-describedby",remaining.join(" "));
      else issueField.removeAttribute("aria-describedby");
    }
    issueNode.remove();
    issueNode = issueField = undefined;
  }
  function showIssue(field, parent, message, group = false) {
    const summary = $("[data-error]", form);
    if (summary) { summary.textContent = ""; summary.hidden = true; }
    issueNode = document.createElement("p");
    issueNode.id = "candidate-issue";
    issueNode.className = group ? "form-error" : "form-error slot-issue";
    issueNode.textContent = message;
    list?.expand();
    if (group) {
      (addButton.closest(".candidate-actions")||addButton).after(issueNode);
      issueNode.tabIndex = -1;
    } else {
      parent.append(issueNode);
    }
    if (field) {
      issueField = field;
      if (!group) field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"),issueNode.id].filter(Boolean).join(" "));
    }
    focusVisible(field || issueNode);
  }
  function numberRows() {
    const size = rows.children.length;
    [...rows.children].forEach((row, i) => {
      const n = i + 1, labels = $$("label .sr", row);
      labels[0].textContent = rlText("候选日期 ", "Candidate date ") + n;
      labels[1].textContent = rlText("开始时间 ", "Start time ") + n;
      const remove = $(".remove", row);
      remove.disabled = size <= min;
      remove.setAttribute("aria-label", rlText("删除第 " + n + " 个候选时段", "Remove candidate " + n));
    });
    addButton.disabled = size >= max;
  }
  function add(date, time = "18:00", renumber=true) {
    if (rows.children.length >= max) return;
    const row = document.createElement("div");
    row.className = "slot-input";
    row.innerHTML = '<label><span class="sr"></span><input type="date" required name="date"></label>' +
      '<label><span class="sr"></span><input type="time" required name="time"></label>' +
      '<button type="button" class="icon-btn remove">' + ic("no", 17) + '</button>';
    row.querySelector('[name="date"]').value = date;
    row.querySelector('[name="time"]').value = time;
    rows.append(row);
    $(".remove", row).onclick = () => {
      if (rows.children.length <= min) return;
      const neighbour = row.nextElementSibling || row.previousElementSibling;
      markTouched();clearIssue(); row.remove(); numberRows();list?.render();
      focusVisible($('[name="date"]', neighbour));
    };
    if(renumber)numberRows();
    return row;
  }
  if (Array.isArray(draftRows) && draftRows.length >= min && draftRows.length <= max)
    for (const row of draftRows) add(row.date,row.time);
  else for (const offset of initial) add(dateShift(base, offset));
  list=candidateList({form,rows,addButton,initiallyCompact:!!draftState?.compact});
  addButton.onclick = () => {
    list.expand();markTouched();
    const last = rows.lastElementChild;
    const date = $('[name="date"]', last).value || base;
    const row = add(dateShift(date, increment), $('[name="time"]', last).value || "18:00");
    if (row) {
      if (issueNode && !issueNode.closest(".slot-input")) clearIssue();
      focusVisible($('[name="date"]', row));
    }
  };
  for(const type of ["input","change"])rows.addEventListener(type,()=>{markTouched();clearIssue();});
  for(const field of [timezone,form.elements.sessionCount,form.elements.duration])
    field?.addEventListener("change",()=>{list.clearUndo();clearIssue();});
  function readDeadline(){
    try{return deadlineFromForm(new FormData(form),timezone.value);}
    catch{return null;}
  }
  function restoreRows(snapshot){
    clearIssue();rows.replaceChildren();
    for(const row of snapshot.rows)add(row.date,row.time,false);
    touched=snapshot.touched;rows.dataset.candidateTouched=String(touched);
    numberRows();list.restoreMode(snapshot.compact);
  }
  const candidateOptions=()=>{
    const current=candidateRowValues(rows),last=current.at(-1),first=current[0];
    return {
      timezone:timezone.value,min,max,pristine:!touched,
      initialDate:first?.date,initialTime:last?.time||"18:00",replyDeadline:readDeadline(),
      valid:()=>valid()&&form.isConnected&&!form.dataset.busy,
      getExisting:()=>[...rows.children].map(row=>({start:candidateInstant(row,timezone.value)})),
      apply(mode,plan){
        const previous={rows:candidateRowValues(rows),touched,compact:list.isCollapsed()};
        clearIssue();
        if(mode==="replace")rows.replaceChildren();
        let firstNew;
        for(const item of plan.add){
          const row=add(item.date,item.time,false);
          firstNew ||= row;
        }
        touched=true;rows.dataset.candidateTouched="true";numberRows();
        list.afterBatch({
          message:mode==="replace"
            ?rlText("已替换为 "+plan.add.length+" 个候选时段。","Replaced with "+plan.add.length+" candidate times.")
            :rlText("已添加 "+plan.add.length+" 个候选时段。","Added "+plan.add.length+" candidate times."),
          restore:()=>restoreRows(previous),firstNew,
        });
      },
    };
  };
  bindCandidateBatch(list.batch,candidateOptions);
  const compare=document.createElement("button"), regionPreferences=new Map();
  compare.type="button";compare.className="btn quiet small compare-trigger";
  compare.innerHTML=ic("globe",16);
  compare.append(document.createTextNode(rlText(" 对照时区"," Compare time zones")));
  list.batch.after(compare);
  let loadAttempt=0;
  compare.onclick=async()=>{
    if(!viewDialogReady(compare)||!valid()||compare.getAttribute("aria-busy")==="true")return;
    compare.setAttribute("aria-busy","true");
    try{
      const {openPlanner}=await (loadAttempt ? import("./zone-planner.js?retry="+loadAttempt) : import("./zone-planner.js"));
      if(valid()&&viewDialogReady(compare))openPlanner({trigger:compare,form,rows:candidateRowValues(rows),
        ...candidateOptions(),minutes:Number(form.elements.duration.value),preferences:regionPreferences});
    }catch{
      loadAttempt++;
      if(valid()&&viewDialogReady(compare))toast(rlText("时区对照暂时无法打开，请重试。","Could not open the time zone comparison. Try again."));
    }finally{compare.removeAttribute("aria-busy");}
  };
  form.addEventListener("submit", event => {
    if (form.dataset.busy) return;
    clearIssue(); checked = [];
    const first = new Map(), now = Date.now(), zone = timezone.value;
    function reject(field, parent, message, group = false) {
      event.preventDefault(); event.stopImmediatePropagation();
      showIssue(field, parent, message, group);
    }
    for (const [index, row] of [...rows.children].entries()) {
      const date = $('[name="date"]', row), time = $('[name="time"]', row);
      let iso;
      try { iso = wallToISO(date.value, time.value, zone); }
      catch (error) { return reject(time, row, error.message); }
      if (first.has(iso)) {
        const n = first.get(iso);
        return reject(time, row, rlText("与第 " + n + " 个候选时段重复，请更改日期或开始时间。",
          "This matches candidate " + n + ". Change the date or start time."));
      }
      if (Date.parse(iso) <= now) {
        return reject(date.value < localDate(now, zone) ? date : time, row,
          rlText("这个时段已经开始，请改为尚未开始的时间。", "This time has already started. Choose a future date or time."));
      }
      first.set(iso, index + 1); checked.push(iso);
    }
    if (!form.elements.sessionCount) return;
    const count = Number(form.elements.sessionCount.value), minutes = Number(form.elements.duration.value);
    if (checked.length < count) {
      const needed = count - checked.length;
      return reject(addButton, null, rlText("要安排 " + count + " 场，还需添加 " + needed + " 个候选时段。",
        "Add " + needed + " more candidate " + (needed === 1 ? "time" : "times") + " for " + count + " sessions."), true);
    }
    const available=nonOverlappingCount(checked,minutes);
    if (available < count) {
      return reject(null, null, rlText("按每场 " + minutes + " 分钟，这些时段最多能安排 " + available + " 场。请错开开始时间或缩短每场时长。",
        "At " + minutes + " minutes each, only " + available + (available === 1 ? " session fits." : " sessions fit.") +
        " Space the start times farther apart or shorten the sessions."), true);
    }
  });
  return () => checked.slice();
}

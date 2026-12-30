import { t as rlText } from "./i18n.js";
import { $, $$, ic, localDate, wallToISO } from "./ui.js";
import { focusVisible } from "./mobile-flow.js";
import { dateShift, nonOverlappingCount } from "./lifecycle-ui.js";

// Both creation flows use the same editing and correction behavior.
export function candidateFields(form, rows, { addButton, min, max, initial, increment, base, draftRows }) {
  const timezone = form.elements.timezone;
  let checked = [], issueNode, issueField;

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
    if (group) {
      addButton.after(issueNode);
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
  function add(date, time = "18:00") {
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
      clearIssue(); row.remove(); numberRows();
      focusVisible($('[name="date"]', neighbour));
    };
    numberRows();
    return row;
  }
  if (Array.isArray(draftRows) && draftRows.length >= min && draftRows.length <= max)
    for (const row of draftRows) add(row.date,row.time);
  else for (const offset of initial) add(dateShift(base, offset));
  addButton.onclick = () => {
    const last = rows.lastElementChild;
    const date = $('[name="date"]', last).value || base;
    const row = add(dateShift(date, increment), $('[name="time"]', last).value || "18:00");
    if (row) {
      if (issueNode && !issueNode.closest(".slot-input")) clearIssue();
      focusVisible($('[name="date"]', row));
    }
  };
  rows.addEventListener("input", clearIssue);
  timezone.addEventListener("change", clearIssue);
  form.elements.sessionCount?.addEventListener("change", clearIssue);
  form.elements.duration?.addEventListener("change", clearIssue);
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

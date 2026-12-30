import { $, esc } from "./ui.js";
import { t } from "./i18n.js";

const fields=["title","workspaceId","location","description","duration","timezone","sessionCount","deadlineDate","deadlineTime"];
// Unsubmitted form values are collected only for the current in-memory history
// entry. No passwords, files, or persistent browser storage are involved.
export function captureCompose(form, rows) {
  return {
    fields:Object.fromEntries(fields.filter(key=>form.elements[key]).map(key=>[
      key,key==="workspaceId" && form.elements[key].dataset.missingWorkspace
        ? form.elements[key].dataset.missingWorkspace
        : form.elements[key].value])),
    rows:[...rows.children].map(row=>({date:$('[name="date"]',row).value,time:$('[name="time"]',row).value})),
    candidateState:{touched:rows.dataset.candidateTouched==="true",compact:rows.dataset.candidateCompact==="true"},
    extraOpen:!!$(".compose-extra",form)?.open,
    deadlineOpen:!!form.elements.deadlineDate?.closest("details")?.open,
  };
}
export function composeChanged(left,right) {
  return JSON.stringify(left.fields)!==JSON.stringify(right.fields) || JSON.stringify(left.rows)!==JSON.stringify(right.rows) ||
    JSON.stringify(left.candidateState)!==JSON.stringify(right.candidateState);
}
export function restoreCompose(form,draft) {
  if(!draft)return;
  for(const key of fields) {
    const field=form.elements[key], value=draft.fields?.[key];
    if(!field || value===undefined)continue;
    if(key==="workspaceId" && value && ![...field.options].some(option=>option.value===value)) {
      field.selectedIndex=-1;
      field.dataset.missingWorkspace=value;
      field.setCustomValidity(t("原空间已不可用，请重新选择所属空间。","The previous space is unavailable. Choose a new space."));
      field.addEventListener("change",()=>{
        delete field.dataset.missingWorkspace;
        field.setCustomValidity("");
      });
      const hint=document.createElement("p");
      hint.className="form-error";
      hint.textContent=t("原空间已不可用，请重新选择所属空间。","The previous space is unavailable. Choose a new space.");
      field.closest("label")?.after(hint);
      field.addEventListener("change",()=>hint.remove(),{once:true});
      continue;
    }
    field.value=value;
  }
  const deadline=form.elements.deadlineDate?.closest("details");
  if(deadline) deadline.open=!!draft.deadlineOpen || !!form.elements.deadlineDate?.value || !!form.elements.deadlineTime?.value;
}
export function restoredMessage() {
  return '<p class="draft-restored" role="status">'+esc(t("已恢复未提交的内容。","Your unsent entries are restored."))+"</p>";
}

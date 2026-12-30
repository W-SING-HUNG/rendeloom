import { t } from "./i18n.js";
import { $, esc, ic, toast, dt, api, state, chrome } from "./ui.js";

const known = value => ["yes", "maybe", "no"].includes(value);
// The server's request-time set determines which times may receive responses.
export function respondableSlots(event) {
  if (!Array.isArray(event.respondableSlotIds)) return event.slots;
  const allowed = new Set(event.respondableSlotIds);
  return event.slots.filter(slot => allowed.has(slot.id));
}
export const isFutureCandidate = (event, slot) => Array.isArray(event.respondableSlotIds)
  ? event.respondableSlotIds.includes(slot.id)
  : Date.parse(slot.start)>Date.now();
export const pendingSlots = (event, mine) => mine
  ? respondableSlots(event).filter(s => !known(mine.choices?.[s.id]))
  : [];
export function activeDraft(event, ...choices) {
  const merged=Object.assign({},...choices);
  return Object.fromEntries(respondableSlots(event).filter(s=>known(merged[s.id])).map(s=>[s.id,merged[s.id]]));
}
export function pastResponses(event,mine,zone,expanded=false) {
  const live=new Set(respondableSlots(event).map(s=>s.id)), past=event.slots.filter(s=>!live.has(s.id));
  if (!past.length) return "";
  const labels={yes:t("可以","Yes"),maybe:t("待定","Maybe"),no:t("不方便","No")};
  return '<details id="candidate-past" class="candidate-past"'+(expanded?" open":"")+'><summary><span>'+
    esc(t("已开始的 "+past.length+" 个时段",past.length+(past.length===1?" past time":" past times")))+
    '</span><small>'+esc(t("不再收集回应","Responses closed"))+"</small></summary>"+
    '<p class="hint">'+esc(t("过去时段不需再回应，已保存的选择保留。","Past times need no response. Previously saved choices are retained."))+"</p>"+
    '<ul class="plain-list">'+past.map(s=>'<li><span>'+esc(dt(s.start,zone,{year:"numeric",month:"short",day:"numeric",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZoneName:"shortOffset"}))+
      '</span><b>'+esc(labels[mine?.choices?.[s.id]] || t("未回应","No response"))+"</b></li>").join("")+"</ul></details>";
}
export const responseHeading = (event, mine, changed = false) => {
  const n = pendingSlots(event, mine).length;
  return n ? '<div class="candidate-response-notice" role="status"><strong>' +
    esc(t("有 " + n + " 个新时间待回应", n + (n === 1 ? " new time to review" : " new times to review"))) +
    "</strong><p>" + esc(changed
      ? t("候选时间已更新，仍可回应的选择已经保留。请检查后继续提交。", "Candidate times changed. Your choices for times still open are retained. Review the new times and submit.")
      : t("原来的选择已经保留。补选新时间，也可以修改之前的回应。", "Your previous choices are saved. Respond to the new times or edit earlier choices.")) +
    "</p></div>" : changed ? '<div class="candidate-response-notice" role="status"><strong>' +
      esc(t("候选时间已更新","Candidate times changed")) + "</strong><p>" +
      esc(t("仍可回应的选择已保留，核对候选时间后继续提交。","Your choices for times still open are retained. Review the candidate times before submitting.")) + "</p></div>" : "";
};
export const responseGroups = (event, mine, render, expanded = false) => {
  const pending = pendingSlots(event, mine);
  if (!pending.length) return render(respondableSlots(event));
  const old = respondableSlots(event).filter(s => known(mine.choices?.[s.id]));
  return render(pending) + (old.length
    ? '<details class="candidate-answered" id="candidate-answered"' + (expanded ? " open" : "") +
      "><summary><span>" + esc(t("已回应的 " + old.length + " 个时段", old.length + (old.length === 1 ? " earlier response" : " earlier responses"))) +
      '</span><small>' + esc(t("查看与修改", "View and edit")) + "</small></summary><div class=\"compact-disclosure-body\">" + render(old) + "</div></details>"
    : "");
};
export function candidateProfile(event, mine, name, content, expanded=false) {
  if (!pendingSlots(event,mine).length) return content;
  return '<details id="candidate-profile" class="candidate-profile"' + (expanded || !String(name).trim() ? " open" : "") +
    '><summary><span data-candidate-name>' + esc(t("回应称呼：", "Responding as ")) + esc(name) + '</span><small>' +
    esc(t("修改称呼 / 对照日历","Edit name / compare calendar")) + "</small></summary><div>" + content + "</div></details>";
}
export function bindCandidateProfile(form) {
  form.addEventListener("input", e => {
    if (e.target.name !== "name") return;
    const title = $("[data-candidate-name]", form);
    if (title) title.textContent = t("回应称呼：", "Responding as ") + e.target.value;
  });
  form.addEventListener("invalid", e => {
    const parent = e.target.closest(".candidate-profile");
    if (parent) parent.open = true;
  }, true);
}
export const candidateCounts = event => {
  const pending = Number(event.pendingResponseCount || 0);
  if (!pending) return "";
  return esc(t(pending + " 人尚需补充回应", pending + (pending === 1 ? " participant has times left to answer" : " participants have times left to answer")));
};
export const candidateRisk = (rows, countAs = "people") => {
  const totals = rows.reduce((out, r) => {
    if (!r) return out;
    for (const k of ["no", "maybe", "unanswered", "requiredNo", "requiredMaybe", "requiredUnanswered"])
      out[k] += Number(r[k] || 0);
    return out;
  }, { no: 0, maybe: 0, unanswered: 0, requiredNo: 0, requiredMaybe: 0, requiredUnanswered: 0 });
  if (!Object.values(totals).some(Boolean)) return "";
  if (countAs === "sessions") return t(
    " 所选时段中有 " + totals.no + " 人次不方便、" + totals.maybe + " 人次待定、" + totals.unanswered + " 人次未回应；其中必要成员 " + totals.requiredNo + " 人次不方便、" + totals.requiredMaybe + " 人次待定、" + totals.requiredUnanswered + " 人次未回应。",
    " Across these sessions: " + totals.no + " unavailable, " + totals.maybe + " maybe, " + totals.unanswered + " unanswered. Required attendees account for " + totals.requiredNo + " unavailable, " + totals.requiredMaybe + " maybe and " + totals.requiredUnanswered + " unanswered responses.");
  return t(
    " 这一时段有 " + totals.no + " 人不方便、" + totals.maybe + " 人待定、" + totals.unanswered + " 人未回应；其中必要成员 " + totals.requiredNo + " 人不方便、" + totals.requiredMaybe + " 人待定、" + totals.requiredUnanswered + " 人未回应。",
    " For this time, " + totals.no + " unavailable, " + totals.maybe + " maybe and " + totals.unanswered + " unanswered. Among required attendees: " + totals.requiredNo + " unavailable, " + totals.requiredMaybe + " maybe and " + totals.requiredUnanswered + " unanswered.");
};
export function candidateAction(event) {
  if (event.status !== "open" || event.candidateRevision == null) return "";
  return '<button type="button" id="edit-candidates" class="btn quiet candidate-action">' +
    ic("calendar", 18) + " " + esc(t("编辑候选时间", "Edit candidate times")) + "</button>";
}
let editorRetry = 0;
export function bindCandidateEditor({ event, zone, base, kind, refresh, valid, invitation, getLatest, canCheckCalendar }) {
  const trigger = $("#edit-candidates");
  if (!trigger) return;
  trigger.onclick = async () => {
    trigger.disabled = true;
    trigger.setAttribute("aria-busy", "true");
    let module;
    try {
      // A public invitation still works when the first account check fails.
      // Recover the account before opening a privileged editing form.
      if(!state.user?.id){
        try {
          const {user}=await api("/api/me");
          if(!valid()||!trigger.isConnected)return;
          if(!user?.id)throw Error();
          const previousUser=state.user,hadUnverifiedDraft=!!state.captureDraft?.read();
          state.user=user;chrome();
          try{await refresh({accountRecovered:true,hadUnverifiedDraft});}
          catch(error){
            if(valid()&&state.user===user){state.user=previousUser;chrome();}
            throw error;
          }
          if(!valid())return;
          const updated=$("#edit-candidates");
          if(updated&&updated!==trigger&&getLatest())updated.click();
          else toast(t("无法确认当前管理权限，请重新加载后再试。","Could not confirm management access. Reload and try again."));
        } catch {
          if(valid())toast(t("无法确认当前账户，请重试或重新加载。","Could not confirm your account. Retry or reload."));
        }
        return;
      }
      module = await (editorRetry
        ? import("./candidate-edit.js?retry=" + editorRetry)
        : import("./candidate-edit.js"));
    } catch {
      editorRetry++;
      if (valid() && trigger.isConnected)
        toast(t("暂时无法打开候选编辑。请重试。", "Candidate editing could not load. Try again."));
      return;
    } finally {
      if (trigger.isConnected) { trigger.disabled=false; trigger.removeAttribute("aria-busy"); }
    }
    if (valid() && trigger.isConnected)
      module.openEditor({event,zone,base,kind,refresh,valid,invitation,getLatest,canCheckCalendar,trigger});
  };
}

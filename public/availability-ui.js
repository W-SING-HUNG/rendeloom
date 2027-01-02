import { t as rlText, localizedValues } from "./i18n.js";
import {
  $,
  $$,
  accountApi,
  put,
  esc,
  ic,
  kicker,
  zones,
  localDate,
  bindForm, state, formError, viewDialogReady,
  errbox,
  confirmAction,
  toast,
  linkButton,
} from "./ui.js";
import { focusVisible } from "./mobile-flow.js";
import { applyDateChanges } from "./availability-range.js";
import { editDateRange, rangeError } from "./availability-range-editor.js";
import { chooseWeekDays, copyWeekHours, undoWeekHours } from "./availability-week-copy.js";
import { revealSequence } from "./motion.js";
const weekdays = localizedValues(() => [
  rlText("周日", "Sunday"),
  rlText("周一", "Monday"),
  rlText("周二", "Tuesday"),
  rlText("周三", "Wednesday"),
  rlText("周四", "Thursday"),
  rlText("周五", "Friday"),
  rlText("周六", "Saturday"),
]);
const timeToMinute = (t) =>
  t === "24:00"
    ? 1440
    : /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
      ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
      : NaN;
function validateWindows(windows, label) {
  if (!Array.isArray(windows) || windows.length > 8)
    throw Error(
      label +
        rlText("最多设置 8 个可用时段。", "Set up to 8 available time ranges."),
    );
  const sorted = windows
    .map(([from, to]) => [from.trim(), to.trim()])
    .sort((a, b) => timeToMinute(a[0]) - timeToMinute(b[0]));
  let end = -1;
  for (const [from, to] of sorted) {
    const a = timeToMinute(from),
      b = timeToMinute(to);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b)
      throw Error(
        label +
          rlText(
            "：填写 HH:mm 格式的开始和结束时间，结束应晚于开始。跨午夜请分两天设置。",
            ": enter start and end in HH:mm format. The end must be later than the start. Split overnight ranges across two days.",
          ),
      );
    if (a < end)
      throw Error(
        label +
          rlText("：可用时段不能重叠。", ": time ranges must not overlap."),
      );
    end = b;
  }
  return sorted;
}
export function cleanAvailability(draft) {
  if (!Array.isArray(draft.weekly) || draft.weekly.length !== 7)
    throw Error(
      rlText(
        "请设置一周七天的可用时间。",
        "Set availability for each day of the week.",
      ),
    );
  if (!Array.isArray(draft.exceptions) || draft.exceptions.length > 366)
    throw Error(
      rlText("最多加入 366 个日期例外。", "Add up to 366 date exceptions."),
    );
  const seen = new Set();
  const exceptions = draft.exceptions
    .map((x) => {
      let t = Date.parse(x.date + "T00:00:00Z");
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(x.date) ||
        !Number.isFinite(t) ||
        new Date(t).toISOString().slice(0, 10) !== x.date
      )
        throw Error(
          rlText(
            "请为每个日期例外填写正确日期。",
            "Enter a valid date for each exception.",
          ),
        );
      if (seen.has(x.date))
        throw Error(
          rlText("日期 ", "Date ") +
            x.date +
            rlText(" 的例外重复。", " is repeated in exceptions."),
        );
      seen.add(x.date);
      return { date: x.date, windows: validateWindows(x.windows, x.date) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    timezone: draft.timezone,
    version: draft.version,
    weekly: draft.weekly.map((w, i) => validateWindows(w, weekdays()[i])),
    exceptions,
  };
}
const scheduleData=value=>({timezone:value.timezone,weekly:value.weekly,exceptions:value.exceptions});
export function sameAvailability(left,right){
  try{return JSON.stringify(scheduleData(cleanAvailability(left)))===JSON.stringify(scheduleData(cleanAvailability(right)));}
  catch{return JSON.stringify(scheduleData(left))===JSON.stringify(scheduleData(right));}
}
// Only this account's already verified server profile and its unpublished
// local draft can enter this decision. Never promote an old expected version.
export function availabilityRestore(current,remembered){
  if(!remembered||sameAvailability(remembered.draft,current))return {draft:current,baseline:current,restored:false,conflict:false};
  return {draft:remembered.draft,baseline:remembered.baseline,restored:true,conflict:remembered.baseline.version!==current.version};
}
const windowsHTML = (windows, label) =>
  (windows.length
    ? windows
        .map(
          (x, i) =>
            '<div class="availability-window" data-window><label><span class="sr">' +
            esc(
              label +
                rlText("时段 ", ", time range ") +
                (i + 1) +
                rlText(" 开始", ", start"),
            ) +
            '</span><input class="from" type="text" inputmode="text" autocomplete="off" maxlength="5" placeholder="09:00" value="' +
            esc(x[0]) +
            rlText(
              '" required></label><span class="range-mark">至</span><label><span class="sr">',
              '" required></label><span class="range-mark">to</span><label><span class="sr">',
            ) +
            esc(
              label +
                rlText("时段 ", ", time range ") +
                (i + 1) +
                rlText(" 结束", ", end"),
            ) +
            '</span><input class="to" type="text" inputmode="text" autocomplete="off" maxlength="5" placeholder="17:00" value="' +
            esc(x[1]) +
            '" required></label><button class="icon-btn" type="button" data-remove-window="' +
            i +
            '" aria-label="' +
            esc(
              rlText("删除", "Remove ") +
                label +
                rlText("时段 ", ", time range ") +
                (i + 1),
            ) +
            '">' +
            ic("no", 17) +
            "</button></div>",
        )
        .join("")
    : rlText(
        '<p class="off-hours">不可预约</p>',
        '<p class="off-hours">Unavailable</p>',
      )) +
  '<button class="text-button add-window" type="button" data-add-window ' +
  (windows.length >= 8 ? "disabled" : "") +
  ">" +
  ic("plus", 15) +
  rlText(" 添加时段</button>", " Add time range</button>");
const weekOrder = [1, 2, 3, 4, 5, 6, 0];
const EXCEPTION_PAGE = 8;
const rangeSummary = (windows) =>
  windows.length
    ? windows.slice(0,2).map(([a,b]) => a && b ? a + "–" + b : rlText("未完成", "Incomplete")).join(" · ") +
      (windows.length > 2 ? rlText(" · 共 "+windows.length+" 段"," · "+windows.length+" ranges total") : "")
    : rlText("不可预约", "Unavailable");

const summaryRow = (type, index, title, windows, selected) =>
  '<button type="button" class="availability-summary-row" data-schedule-edit="' +
  type + ':' + index + '" aria-expanded="' + selected + '">' +
  '<span><strong data-day-title>' + esc(title) + '</strong><span data-day-hours>' +
  esc(rangeSummary(windows)) + '</span></span><span class="availability-row-action">' +
  esc(selected ? rlText("收起", "Close") : rlText("编辑", "Edit")) +
  ic(selected ? "chevronDown" : "right", 16) + '</span></button>';

function editorHTML(draft, type, index) {
  const weekly = type === "week";
  const item = weekly ? { windows: draft.weekly[index] } : draft.exceptions[index];
  const label = weekly ? weekdays()[index] : rlText("日期例外", "Date exception");
  return '<section class="availability-inline-editor" data-' + type + '="' + index + '">' +
    '<h3>' + esc(label) + '</h3>' +
    (weekly ? '' : '<label>' + rlText("日期", "Date") +
      '<input type="date" class="exception-date-field" value="' + esc(item.date) + '" required></label>') +
    '<div class="availability-windows">' + windowsHTML(item.windows,label) + '</div>' +
    '<div class="actions"><button type="button" class="btn quiet" data-close-schedule-editor>' +
    rlText("完成编辑", "Done editing") + '</button>' +
    (weekly ? '<button type="button" class="text-button" data-copy-week>'+rlText('复制到其他日子','Copy to other days')+'</button>' : '<button type="button" class="text-button" data-remove-exception="' + index + '">' +
      rlText("移除此日期", "Remove this date") + '</button>') +
    '</div></section>';
}

export async function renderAvailability(valid = () => true) {
  const api = accountApi(valid);
  const { schedule } = await api("/api/availability");
  if (!valid()) return;
  const navigation=state.navigationDraft,owner=state.user?.id;
  const current=structuredClone(schedule);
  if(current.version===0)current.timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||current.timezone;
  const remembered=navigation?.take("availability"),restore=availabilityRestore(current,remembered);
  let draft=structuredClone(restore.draft),savedDraft=structuredClone(restore.baseline),conflict=restore.conflict;
  let view=restore.restored?remembered.view:"week",
    selected=restore.restored?remembered.selected:null,
    page=restore.restored?remembered.page:0,
    filter=restore.restored?remembered.filter:"",
    lastRange=restore.restored?remembered.lastRange:null,
    lastWeekCopy=restore.restored?remembered.lastWeekCopy:null;
  put(
    '<section class="wrap page availability-page"><div class="page-heading"><div>' +
    kicker(rlText("个人预约", "Personal bookings")) +
    rlText(
      "<h1>可用时间</h1><p>告诉 RendeLoom 你什么时候能见面。可约时段遵循你保存的规则与已确定的活动。</p></div>",
      "<h1>Availability</h1><p>Tell RendeLoom when you can meet. Booking slots follow your saved rules and confirmed commitments.</p></div>") +
    '<div class="actions">' + linkButton("/busy",rlText("私人忙时","Private busy blocks"),"lock","quiet") +
    linkButton("/appointment-types",rlText("预约链接","Booking links"),"right","quiet") +
    '</div></div><form id="schedule-form" novalidate>' +
    '<div class="availability-toolbar"><div><label>' + rlText("我的时区","My time zone") +
    '<select name="timezone">' + zones(draft.timezone) + '</select></label></div>' +
    '<div class="actions"><button class="btn primary" type="submit"'+(conflict?" disabled":"")+'>' + rlText("保存可用时间","Save availability") +
    ic("check") + '</button><button id="discard-schedule" type="button" class="btn quiet">' +
    rlText("重新加载","Reload") + '</button></div><span id="availability-draft-status" class="hint" role="status"></span></div>' +
    errbox +
    '<div id="availability-content"></div><p class="hint">' +
    rlText(
      "更改会影响未来预约，已经确认的预约仍保持原时间。完成编辑后，保存才会应用所有变更。",
      "Changes affect future bookings. Confirmed bookings keep their original times. Save to apply all of your edits.") +
    '</p></form></section>',
    rlText("可用时间","Availability"));
  const form = $("#schedule-form"), content = $("#availability-content");
  const status=$("#availability-draft-status");
  const conflictText=(unsaved=true)=>unsaved
    ?rlText("其他设备已更新可用时间。你的未保存编辑仍在，请重新加载最新设置后再保存。","Availability changed on another device. Your unsaved edits are kept; reload the latest settings before saving.")
    :rlText("其他设备已更新可用时间，请重新加载最新设置。","Availability changed on another device. Reload the latest settings.");
  const dirtyMessage=()=>conflict?conflictText():rlText("尚未保存","Unsaved changes");
  const snapshot=(collectFields=true)=>{
    if(collectFields)collect();
    if(sameAvailability(draft,savedDraft))return null;
    return {draft,baseline:savedDraft,view,selected,page,filter,lastRange,lastWeekCopy};
  };
  function syncDraft({message=null,collectFields=true}={}){
    if(!valid()||!state.identityKnown||state.user?.id!==owner)return;
    const value=snapshot(collectFields);
    navigation?.saveAvailability(value);state.formTouched=!!value;
    if(status)status.textContent=message??(value?dirtyMessage():conflict?conflictText(false):"");
  }
  state.captureDraft={owner,read:()=>{
    if(!valid()||!form.isConnected)return null;
    const value=snapshot();return value?{kind:"availability",value}:null;
  }};
  for(const type of ["input","change"])form.addEventListener(type,e=>{
    // Query controls and disclosure state are not schedule edits.
    e.stopPropagation();
    if(e.target.id==="exception-search")return;
    syncDraft();
  });
  form.addEventListener("submit",e=>{
    if(!conflict)return;
    e.preventDefault();e.stopImmediatePropagation();
    focusVisible($("#discard-schedule"));
  },true);
  const editor = () => $("[data-week],[data-exception]",content);
  function collect() {
    draft.timezone = form.elements.timezone.value;
    const el = editor();
    if (!el) return;
    const windows = $$("[data-window]", el).map(row => [$(".from",row).value,$(".to",row).value]);
    if (el.dataset.week !== undefined) draft.weekly[Number(el.dataset.week)] = windows;
    else {
      const index = Number(el.dataset.exception);
      if (draft.exceptions[index]) {
        const date = $(".exception-date-field",el).value;
        draft.exceptions[index] = { date,windows };
        const title = $("[data-day-title]",el.previousElementSibling);
        const text = date || rlText("未填写日期","Enter date");
        if (title && title.textContent!==text) title.textContent=text;
      }
    }
    // Keep the open row in sync without replacing the focused input or its caret.
    const summary = $("[data-day-hours]",el.previousElementSibling), text=rangeSummary(windows);
    if (summary && summary.textContent!==text) summary.textContent=text;
  }
  function entries() {
    return draft.exceptions
      .map((item,index) => ({item,index}))
      .filter(({item}) => !filter || item.date === filter)
      .sort((a,b) => a.item.date.localeCompare(b.item.date) || a.index-b.index);
  }
  function drawContent() {
    if (!valid()) return;
    const message=$("[data-error]",form);
    if(message&&content.contains(message)) { message.hidden=true; message.textContent=""; content.before(message); }
    const matched=entries(), total=draft.exceptions.length, pageCount=Math.max(1,Math.ceil(matched.length/EXCEPTION_PAGE));
    page=Math.max(0,Math.min(page,pageCount-1));
    content.innerHTML=
      '<div class="availability-tabs" role="group" aria-label="' +
      esc(rlText("可用时间规则","Availability rules")) + '">' +
      '<button type="button" data-schedule-view="week" aria-pressed="' + (view === "week") + '">' +
      rlText("每周时间","Weekly hours") + '</button><button type="button" data-schedule-view="exception" aria-pressed="' +
      (view === "exception") + '">' + rlText("日期例外","Date exceptions") + ' <span>' + total + '</span></button></div>' +
      '<section class="panel availability-editor-panel">' +
      (view === "week" ?
        '<div class="panel-heading"><div><h2>' + rlText("每周时间","Weekly hours") + '</h2><p>' +
        rlText("每周重复生效。选择一天以修改各时段。","These hours repeat each week. Choose a day to edit its time ranges.") +
        '</p></div></div><p class="hint">' +
        rlText("采用 24 小时制；午夜可填 24:00。","Use 24-hour time; midnight at the end of a day is 24:00.") +
        '</p>' +
        (lastWeekCopy?.length ? '<div class="availability-week-receipt"><span role="status">'+
          esc(rlText('已更新 '+lastWeekCopy.length+' 天的时段，尚未保存。','Updated '+lastWeekCopy.length+(lastWeekCopy.length===1?' day.':' days.')+' Not saved yet.'))+
          '</span><button type="button" class="text-button" data-undo-week>'+rlText('撤销复制','Undo copy')+'</button></div>' : '')+
        '<div class="availability-summary">' +
        weekOrder.map(index => {
          const open=selected===index;
          return summaryRow("week",index,weekdays()[index],draft.weekly[index],open)+(open?editorHTML(draft,"week",index):"");
        }).join("") + '</div>' :
        '<div class="panel-heading"><div><h2>' + rlText("特定日期","Specific dates") + '</h2><p>' +
        rlText("覆盖当天的每周规则。休假可不设时段。","Override weekly hours for individual dates. Leave holidays without time ranges.") +
        '</p></div><button type="button" class="btn quiet" data-add-exception ' + (total >= 366 ? "disabled" : "") + '>' +
        ic("plus",17) + rlText(" 添加日期"," Add date") + '</button><button type="button" class="btn quiet" data-add-range>' +
        rlText("设置日期范围","Set a date range") + '</button></div>' +
        (lastRange ? '<div class="actions availability-range-receipt"><span role="status">'+
        esc(rlText(lastRange.length+" 个日期已调整，尚未保存。",lastRange.length+(lastRange.length===1?" date changed.":" dates changed.")+" Not saved yet."))+
        '</span><button type="button" class="text-button" data-undo-range>'+rlText("撤销范围更改","Undo range changes")+'</button></div>' : "") +
        (total ? '<div class="availability-exception-tools"><label>' +
        rlText("查找日期","Find date") + '<input type="date" id="exception-search" value="' +
        esc(filter) + '"></label>' +(filter?'<button type="button" class="btn quiet" data-clear-exception-search>'+rlText("清除","Clear")+'</button>':"")+
        '</div><div class="availability-pagination"><span role="status">' +
        (matched.length ? (page*EXCEPTION_PAGE+1)+"–"+Math.min(matched.length,(page+1)*EXCEPTION_PAGE)+" / "+matched.length : rlText("没有匹配日期","No matching dates")) +
        '</span><div class="actions"><button type="button" class="btn quiet small" data-exception-page="-1" ' + (!page?"disabled":"") + '>' +
        rlText("上一页","Previous") + '</button><button type="button" class="btn quiet small" data-exception-page="1" ' + (page+1>=pageCount?"disabled":"") + '>' +
        rlText("下一页","Next") + '</button></div></div>' : "") +
        '<div class="availability-summary">' +
        (matched.length ? matched.slice(page*EXCEPTION_PAGE,(page+1)*EXCEPTION_PAGE).map(({item,index})=>{
          const open=selected===index;
          return summaryRow("exception",index,item.date||rlText("未填写日期","Enter date"),item.windows,open)+(open?editorHTML(draft,"exception",index):"");
        }).join("") : '<p class="off-hours">' + (total?rlText("没有匹配日期。","No matching dates."):rlText("目前没有日期例外。","No date exceptions yet.")) + '</p>') +
        '</div>')+'</section>';
  }
  function locate(index) {
    filter="";
    const found=entries().findIndex(x=>x.index===index);
    page=Math.max(0,Math.floor(found/EXCEPTION_PAGE));
  }
  function markEdited() { syncDraft({collectFields:false}); }
  function focusEditor() {
    const el=editor();
    if (el) {
      focusVisible($(".exception-date-field,.from,[data-add-window]",el));
      revealSequence([$("h3",el)],{kind:"step"});
    }
  }
  content.addEventListener("click",(e)=>{
    if (form.dataset.busy) return;
    const b=e.target.closest("button"); if(!b||b.disabled)return;
    collect();
    if (b.dataset.scheduleView) {
      if(view===b.dataset.scheduleView)return;
      view=b.dataset.scheduleView;selected=null;drawContent();
      focusVisible($('[data-schedule-view="'+view+'"]',content));return;
    }
    if(b.dataset.scheduleEdit){
      const [type,index]=b.dataset.scheduleEdit.split(":");
      selected=selected===Number(index)?null:Number(index);
      drawContent();
      if(selected===null)focusVisible($('[data-schedule-edit="'+type+':'+index+'"]',content));
      else focusEditor();
      return;
    }
    if(b.hasAttribute("data-close-schedule-editor")){
      const old=selected; if(view==="exception")locate(old);selected=null;drawContent();
      focusVisible($('[data-schedule-edit="'+view+':'+old+'"]',content));return;
    }
    if(b.hasAttribute("data-clear-exception-search")){
      filter="";page=0;selected=null;drawContent();focusVisible($("#exception-search"));return;
    }
    if(b.dataset.exceptionPage){
      page+=Number(b.dataset.exceptionPage);selected=null;drawContent();
      const next=$('[data-exception-page="'+b.dataset.exceptionPage+'"]',content);
      focusVisible(next?.disabled?$(".availability-summary button",content):next);return;
    }
    if(b.hasAttribute("data-copy-week") && view==="week" && selected!==null){
      const source=selected, fieldEditor=editor();
      let normalized;
      try { normalized=validateWindows(draft.weekly[source],weekdays()[source]); }
      catch(error) {
        const message=$("[data-error]",form);
        if(fieldEditor&&message)fieldEditor.prepend(message);
        formError(form,error.message);return;
      }
      formError(form,"");
      chooseWeekDays({trigger:b,source,normalized,weekly:draft.weekly,names:weekdays(),order:weekOrder,
        valid:()=>valid()&&state.identityKnown&&state.user?.id===owner&&!form.dataset.busy,
        onApply(targets){
          const changes=copyWeekHours(draft.weekly,source,normalized,targets);
          if(!changes.length)return;
          lastWeekCopy=changes;selected=null;markEdited();drawContent();
          focusVisible($("[data-undo-week]",content));
        }});
      return;
    }
    if(b.hasAttribute("data-undo-week") && lastWeekCopy?.length){
      const kept=undoWeekHours(draft.weekly,lastWeekCopy);lastWeekCopy=null;selected=null;
      markEdited();drawContent();focusVisible($('[data-schedule-view="week"]',content));
      toast(kept?rlText("已撤销复制，之后单独编辑的时段已保留。","Copy undone. Later edits were kept."):rlText("已撤销复制","Copy undone"));
      return;
    }
    if(b.hasAttribute("data-add-range")){
      editDateRange({trigger:b,today:localDate(Date.now(),draft.timezone),timezone:draft.timezone,exceptions:draft.exceptions,
        valid,windowsHTML,validateWindows,onApply(plan){
          if(!valid()||form.dataset.busy)return;
          const result=applyDateChanges(draft.exceptions,plan.changes);
          if(result.error){toast(rangeError(result.error));return;}
          draft.exceptions=result.exceptions;lastRange=plan.changes;selected=null;
          filter="";page=Math.max(0,Math.floor(entries().findIndex(({item})=>item.date>=plan.changes[0].date)/EXCEPTION_PAGE));
          markEdited();drawContent();focusVisible($("[data-undo-range]",content));
        },
      });return;
    }
    if(b.hasAttribute("data-undo-range")&&lastRange){
      const result=applyDateChanges(draft.exceptions,lastRange,true);
      if(result.error){toast(rangeError(result.error));return;}
      draft.exceptions=result.exceptions;lastRange=null;selected=null;markEdited();drawContent();
      // Undoing a range must not mark an untouched schedule as unsaved.
      // Unrelated incomplete field edits still belong to the current draft.
      if(!conflict&&sameAvailability(draft,savedDraft))
        syncDraft({message:rlText("没有未保存的更改","No unsaved changes")});
      focusVisible($("[data-add-range]",content));
      toast(result.skipped?rlText("已撤销范围更改；之后单独编辑的日期已保留。","Range changes undone. Later date edits were kept."):rlText("已撤销范围更改","Range changes undone"));return;
    }
    if(b.hasAttribute("data-add-exception")){
      if(draft.exceptions.length>=366)return;
      let date=new Date(localDate(Date.now(),draft.timezone)+"T00:00:00Z");
      const used=new Set(draft.exceptions.map(x=>x.date));
      while(used.has(date.toISOString().slice(0,10)))date.setUTCDate(date.getUTCDate()+1);
      draft.exceptions.push({date:date.toISOString().slice(0,10),windows:[]});
      selected=draft.exceptions.length-1;locate(selected);markEdited();drawContent();focusEditor();return;
    }
    const el=editor();if(!el)return;
    const windows=view==="week"?draft.weekly[selected]:draft.exceptions[selected].windows;
    if(view==="exception"&&(b.hasAttribute("data-add-window")||b.hasAttribute("data-remove-window")))locate(selected);
    if(b.hasAttribute("data-add-window")){
      if(windows.length>=8)return;
      const previous=windows.at(-1)?.[1],from=previous&&timeToMinute(previous)<=1320?previous:"09:00",end=timeToMinute(from)+60;
      windows.push([from,String(Math.floor(end/60)).padStart(2,"0")+":"+String(end%60).padStart(2,"0")]);
      markEdited();drawContent();focusVisible($$('[data-window] .from',editor()).at(-1));
    } else if(b.hasAttribute("data-remove-window")){
      windows.splice(Number(b.dataset.removeWindow),1);markEdited();drawContent();focusVisible($("[data-add-window]",editor()));
    } else if(b.hasAttribute("data-remove-exception")){
      draft.exceptions.splice(selected,1);selected=null;markEdited();drawContent();focusVisible($("[data-add-exception]",content));
    }
  });
  content.addEventListener("change",e=>{
    if(e.target.id!=="exception-search"||form.dataset.busy)return;
    e.stopPropagation();
    collect();filter=e.target.value;page=0;selected=null;drawContent();focusVisible($("#exception-search"));
  });
  function checkDraft() {
    let errorIndex = null, errorView = "week";
    try {
      for(let i=0;i<7;i++){errorIndex=i;validateWindows(draft.weekly[i],weekdays()[i]);}
      errorView="exception";const seen=new Set();
      for(let i=0;i<draft.exceptions.length;i++){
        errorIndex=i;
        const x=draft.exceptions[i],t=Date.parse(x.date+"T00:00:00Z");
        if(!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==x.date)
          throw Error(rlText("请为每个日期例外填写正确日期。","Enter a valid date for each exception."));
        if(seen.has(x.date))throw Error(rlText("日期 ","Date ")+x.date+rlText(" 的例外重复。"," is repeated in exceptions."));
        seen.add(x.date);validateWindows(x.windows,x.date);
      }
      return cleanAvailability(draft);
    } catch(error){
      view=errorView;selected=errorIndex;if(view==="exception")locate(selected);drawContent();
      const fieldEditor=editor(), message=$("[data-error]",form);
      if(fieldEditor&&message)fieldEditor.prepend(message);
      throw error;
    }
  }
  bindForm(form,async()=>{
    collect();const payload=checkDraft();
    const controls=$$("input,select,button:not([type=submit])",form);
    const prior=controls.map(e=>[e,e.disabled]);
    controls.forEach(e=>e.disabled=true);
    try {
      const res=await api("/api/availability","PUT",payload);
      if(!valid())return;
      draft=structuredClone(res.schedule); savedDraft=structuredClone(draft); lastRange=null; lastWeekCopy=null; selected=null; drawContent();
      conflict=false;syncDraft({message:rlText("已保存","Saved")});
      toast(rlText("可用时间已保存","Availability saved"));
    } catch(e){
      if(e.status===409&&e.code!=="account_context_changed"){
        conflict=true;syncDraft();
        throw Error(conflictText());
      }
      throw e;
    } finally { for(const [control,wasDisabled] of prior) if(control.isConnected)control.disabled=wasDisabled; }
  }, {submitDisabled:()=>conflict});
  $("#discard-schedule").onclick=async()=>{
    if(form.dataset.busy)return;
    if(snapshot()&&!(await confirmAction(rlText("重新加载可用时间？","Reload availability?"),rlText("本次未保存的编辑会被清除。","Unsaved changes will be discarded."),rlText("重新加载","Reload"))))return;
    if(!valid()||form.dataset.busy||!viewDialogReady(form))return;
    form.dataset.busy="reload";form.setAttribute("aria-busy","true");
    const controls=$$("input,select,button",form).map(el=>[el,el.disabled]);
    const original=$("#discard-schedule"),status=$("#availability-draft-status"),priorStatus=status.textContent;
    const live=form.nextElementSibling, loading=rlText("正在重新加载…","Reloading…");
    status.textContent=loading;if(live?.hasAttribute("data-form-status"))live.textContent=loading;
    controls.forEach(([el])=>{el.disabled=true;});let succeeded=false;
    try{
      const latest=await api("/api/availability");
      if(valid()){
        draft=structuredClone(latest.schedule);savedDraft=structuredClone(draft);lastRange=null;lastWeekCopy=null;form.elements.timezone.value=draft.timezone;
        conflict=false;view="week";selected=null;page=0;filter="";drawContent();formError(form,"");succeeded=true;
        syncDraft();
        toast(rlText("已加载最新设置","Latest settings loaded"));
      }
    }catch(e){
      if(valid()){status.textContent=priorStatus;formError(form,e.message);}
    }finally{
      delete form.dataset.busy;form.removeAttribute("aria-busy");
      controls.forEach(([el,previous])=>{if(el.isConnected)el.disabled=previous;});
      if(succeeded&&valid())$('button[type="submit"]',form).disabled=false;
      if(live?.hasAttribute("data-form-status"))live.textContent="";
      if(succeeded&&valid()&&viewDialogReady(original)&&(document.activeElement===document.body||document.activeElement===original))focusVisible(original);
    }
  };
  // A partially edited exception can sort into a different page or no
  // longer match its old date filter. Keep that same open editor reachable
  // rather than hiding the unfinished field after navigation.
  if(restore.restored&&view==="exception"&&selected!==null){
    if(!draft.exceptions[selected])selected=null;
    else{
      const found=entries().findIndex(item=>item.index===selected);
      if(found<0)locate(selected);
      else page=Math.floor(found/EXCEPTION_PAGE);
    }
  }
  drawContent();
  if(restore.restored)syncDraft({message:conflict?conflictText():rlText("已恢复未保存的更改","Unsaved changes restored")});
  else syncDraft();
}

import { $, $$, esc, state, viewDialogReady } from "./ui.js";
import { t } from "./i18n.js";
import { planDateRange } from "./availability-range.js";

export const rangeError = code => ({
  start:t("请选择有效的开始日期。","Choose a valid start date."),
  end:t("请选择有效的结束日期。","Choose a valid end date."),
  order:t("结束日期不能早于开始日期。","The end date cannot precede the start date."),
  span:t("每次最多选择连续 366 天。","Choose up to 366 consecutive days."),
  hours:t("请填写不重叠的可约时段，结束时间须晚于开始时间。","Enter non-overlapping time ranges with an end after each start."),
  existing:t("请先补全已有日期，并确保每个日期只出现一次。","Finish editing the existing dates and remove duplicate dates first."),
  emptyWeek:t("所选范围内没有周一至周五的日期。","The range contains no Monday to Friday dates."),
  capacity:t("保存的特定日期最多为 366 个，请缩短范围或移除不用的日期。","Your schedule allows 366 specific dates. Shorten the range or remove old dates."),
}[code]||t("请检查所选日期。","Review the selected dates."));

function describe({counts:{added,replaced,removed,kept,unchanged}}){
 const pairs=[
  [added,t("新增","new")],[replaced,t("替换","replaced")],[removed,t("恢复每周规则","revert to weekly hours")],
  [kept,t("保留现有安排","keep existing hours")],[unchanged,t("不变","unchanged")],
 ];
 return pairs.filter(([n])=>n).map(([n,word])=>t(word+" "+n+" 天",n+" "+word)).join(" · ");
}
export function editDateRange({trigger,today,timezone,exceptions,valid,onApply,windowsHTML,validateWindows}) {
  if (!valid() || !viewDialogReady(trigger)) return;
  const epoch=state.accountEpoch, generation=state.generation;
  const d=document.createElement("dialog");
  d.className="availability-range-dialog";
  d.setAttribute("aria-labelledby","range-title");
  d.innerHTML='<form novalidate><h2 id="range-title">'+t("按日期范围设置","Set a date range")+'</h2><p class="hint">'+
    esc(t("按 "+timezone+" 的当地日期安排。","Dates follow the schedule’s time zone: "+timezone+"."))+'</p>'+
    '<div class="range-dates"><label>'+t("开始日期","Start date")+'<input type="date" min="1000-01-01" max="9998-12-31" name="from" autofocus></label>'+
    '<label>'+t("结束日期（含）","End date (inclusive)")+'<input type="date" min="1000-01-01" max="9998-12-31" name="to"></label></div>'+
    '<label class="range-check"><input type="checkbox" name="weekdays">'+t("仅周一至周五","Monday to Friday only")+'</label>'+
    '<label>'+t("可用时间","Availability")+'<select name="mode"><option value="off">'+t("全天不可预约","Unavailable all day")+
    '</option><option value="hours">'+t("自定义可约时段","Custom hours")+'</option><option value="regular">'+t("恢复每周规则","Restore weekly hours")+
    '</option></select></label><div data-range-windows hidden></div>'+
    '<label class="range-check" data-replacement><input type="checkbox" name="replace">'+t("替换已有的特定日期安排","Replace existing date-specific hours")+
    '</label><p class="notice" role="status" aria-live="polite" aria-atomic="true" data-preview></p>'+
    '<div class="actions"><button type="button" class="btn quiet" data-cancel>'+t("取消","Cancel")+'</button>'+
    '<button type="submit" class="btn primary">'+t("应用到草稿","Apply to draft")+'</button></div></form>';
  document.body.append(d);
  // The native dialog is outside the form. Remove it when Back or another
  // navigation disposes its owner, rather than leaving it above the next page.
  const owner=trigger.closest("main") || document.querySelector("#main");
  const mounted=new MutationObserver(()=>{
    if(!valid()||!trigger.isConnected){mounted.disconnect();d.remove();}
  });
  if(owner)mounted.observe(owner,{childList:true,subtree:true});
  const fields=$("form",d).elements,windowBody=$("[data-range-windows]",d),preview=$("[data-preview]",d),button=$("button[type=submit]",d);
  const ready=()=>valid()&&epoch===state.accountEpoch&&generation===state.generation&&viewDialogReady($("form",d));
  fields.from.value=today;
  let windows=[["09:00","17:00"]], interacted=false;
  function collect(){if(windowBody.children.length)windows=$$("[data-window]",windowBody).map(x=>[$(".from",x).value,$(".to",x).value]);}
  function showWindows(){windowBody.innerHTML=windowsHTML(windows,t("临时时段","Temporary hours"));}
  function read(){
    let normalized=windows;
    if(fields.mode.value==="hours"){
      collect();
      try{normalized=validateWindows(windows,"");}catch{return {error:"hours"};}
    }
    return planDateRange(exceptions,{start:fields.from.value,end:fields.to.value,weekdaysOnly:fields.weekdays.checked,
      mode:fields.mode.value,windows:normalized,replace:fields.replace.checked});
  }
  function update(){
    windowBody.hidden=fields.mode.value!=="hours";
    $("[data-replacement]",d).hidden=fields.mode.value==="regular";
    const plan=read();
    const text=plan.error?(plan.error==="end"&&!fields.to.value&&!interacted?t("选择结束日期即可预览变更。","Choose an end date to preview changes."):rangeError(plan.error)):
      describe(plan)+(plan.changes.length?"":t("。没有需要应用的变更。",". Nothing to apply."));
    if(preview.textContent!==text)preview.textContent=text;
    button.disabled=Boolean(plan.error)||!plan.changes.length;
  }
  showWindows();update();
  d.addEventListener("input",()=>{if(ready())update();});
  d.addEventListener("change",()=>{if(ready())update();});
  d.addEventListener("click",e=>{
    if(!ready())return;
    const b=e.target.closest("button");if(!b)return;
    if(b.hasAttribute("data-cancel")){d.close();return;}
    if(!windowBody.contains(b))return;
    collect();
    if(b.hasAttribute("data-add-window")&&windows.length<8){
      const end=windows.at(-1)?.[1],validTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end);
      const n=validTime?Number(end.slice(0,2))*60+Number(end.slice(3)):0;
      const fmt=min=>String(Math.floor(min/60)).padStart(2,"0")+":"+String(min%60).padStart(2,"0");
      windows.push(validTime&&n<=1380?[end,fmt(n+60)]:["",""]);showWindows();update();$$(".from",windowBody).at(-1)?.focus();
    }else if(b.hasAttribute("data-remove-window")){
      windows.splice(Number(b.dataset.removeWindow),1);showWindows();update();$("[data-add-window]",windowBody).focus();
    }
  });
  $("form",d).addEventListener("submit",e=>{
    e.preventDefault();if(!ready())return;interacted=true;
    const plan=read();if(plan.error||!plan.changes.length){update();return;}
    d.close("apply");onApply(plan);
  });
  d.addEventListener("close",()=>{mounted.disconnect();d.remove();},{once:true});
  d.showModal();
}

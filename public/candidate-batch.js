import { $, $$, esc, ic, dt, localDate } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";
import { monthCells, shiftCalendarMonth, keyboardCalendarDate, isCandidateDate, planCandidateBatch } from "./candidate-batch-data.js";

const dateLabel=date=>dt(date+"T12:00:00Z","UTC",{year:"numeric",month:"long",day:"numeric",weekday:"long"});
const shortDate=(date,year=false)=>dt(date+"T12:00:00Z","UTC",{month:"short",day:"numeric",...(year?{year:"numeric"}:{})});
const monthLabel=month=>dt(month+"-01T12:00:00Z","UTC",{year:"numeric",month:"long"});
const weekLabels=()=>t(["周一","周二","周三","周四","周五","周六","周日"],["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]);

function problemText(problem,{min,max}){
  const when=problem.date?((isCandidateDate(problem.date)?dateLabel(problem.date):String(problem.date))+(problem.time?" · "+problem.time:"")):"";
  if(problem.message)return (when?when+": ":"")+problem.message;
  switch(problem.code){
    case "dates_required":return t("请选择日期。","Choose dates.");
    case "times_required":
    case "invalid_time":return t("请填写每个开始时间。","Enter each start time.");
    case "past_time":return when+": "+t("这个时段已开始。","This time has already started.");
    case "before_deadline":return when+": "+t("这个时段早于回应截止。","This time is before the response deadline.");
    case "candidate_limit":return problem.finalCount!=null&&problem.finalCount<min
      ?t("替换后至少保留 "+min+" 个候选时段。","Keep at least "+min+" candidate times when replacing.")
      :t("候选时段最多 "+max+" 个，请减少日期或开始时间。","Keep at most "+max+" candidate times. Reduce selected dates or start times.");
    case "invalid_deadline":return t("请先核对回应截止时间。","Review the response deadline first.");
    case "invalid_timezone":return t("请选择有效的时区。","Choose a valid time zone.");
    default:return (when?when+": ":"")+t("请核对选择的日期和时间。","Review the selected dates and times.");
  }
}

export function openCandidateBatch(options) {
  const {trigger,timezone,min,max,published=false,valid,getExisting,apply,initialTime="18:00",initialDate,
    pristine=false,replyDeadline=null}=options;
  if(!valid())return;
  const today=localDate(Date.now(),timezone);
  let focused=isCandidateDate(initialDate)&&initialDate>=today?initialDate:today;
  let month=focused.slice(0,7), mode=!published&&pristine?"replace":"append", applied=null;
  const selected=new Set();
  let currentPlan=null, limitNote="";
  const originalCount=getExisting().length;
  const d=document.createElement("dialog");
  d.className="candidate-batch-dialog";
  d.setAttribute("aria-labelledby","candidate-batch-title");
  d.innerHTML='<header class="candidate-batch-header"><h2 id="candidate-batch-title">'+esc(t("批量添加候选时间","Add multiple dates"))+'</h2><p>'+
    esc(t("选择日期，再设置每天共用的开始时间。","Pick dates and shared start times."))+
    '</p><small>'+esc(t("计划时区：","Planning time zone: ")+timezone)+'</small></header>'+
    '<div class="candidate-batch-body"><div class="candidate-batch-columns"><section class="candidate-batch-calendar" aria-label="'+esc(t("选择日期","Choose dates"))+'">'+
    '<div class="candidate-batch-month"><button type="button" class="icon-btn" id="batch-prev" aria-label="'+esc(t("上个月","Previous month"))+'">'+ic("back")+'</button>'+
    '<button type="button" id="batch-month" class="btn quiet small" aria-expanded="false" aria-controls="batch-jump">'+esc(monthLabel(month))+ic("chevronDown",14)+'</button>'+
    '<button type="button" class="icon-btn" id="batch-next" aria-label="'+esc(t("下个月","Next month"))+'">'+ic("right")+'</button></div>'+
    '<div id="batch-jump" hidden><label>'+esc(t("跳转到日期","Go to date"))+'<input type="date" id="batch-jump-date" required min="'+esc(today)+'" max="9998-12-31"></label><button type="button" id="batch-jump-go" class="btn quiet small">'+esc(t("前往","Go"))+'</button></div>'+
    '<span id="batch-month-status" class="sr" aria-live="polite"></span><span class="sr" id="batch-key-help">'+esc(t("用方向键移动，Home 和 End 跳至周首周末，Page Up 与 Page Down 翻月，Enter 或空格选择或取消。","Use arrow keys to move, Home and End for week boundaries, Page Up and Page Down to change month, Enter or Space to select or deselect."))+'</span>'+
    '<div class="candidate-batch-grid" role="grid" aria-multiselectable="true" aria-describedby="batch-key-help"></div>'+
    '<details id="batch-selected" class="candidate-batch-selected" hidden><summary><span></span><small></small>'+ic("chevronDown",16)+'</summary><div id="batch-selected-items"></div></details>'+
    '</section><section class="candidate-batch-times" aria-labelledby="batch-times-title"><h3 id="batch-times-title">'+esc(t("每天的开始时间","Start times on each date"))+'</h3><div id="batch-time-rows"></div>'+
    '<button type="button" id="batch-add-time" class="btn quiet small">'+ic("plus",16)+esc(t(" 添加开始时间"," Add a start time"))+'</button>'+
    '</section></div><div id="batch-problem" role="status" class="form-error" hidden></div></div>'+
    '<footer class="candidate-batch-footer"><div class="candidate-batch-footer-plan">'+
    (!published?'<label class="candidate-batch-mode"><span class="sr">'+esc(t("如何处理当前候选","Current times"))+'</span><select id="batch-mode">'+
      ["append","replace"].map(value=>'<option value="'+value+'"'+(value===mode?" selected":"")+'>'+
        esc(value==="append"?t("保留现有 "+originalCount+" 项并添加","Keep "+originalCount+" times and add"):
          pristine?t("替换 "+originalCount+" 个建议时段","Replace "+originalCount+" suggested times"):t("替换现有 "+originalCount+" 项","Replace "+originalCount+" current times"))+
        "</option>").join("")+"</select></label>":"")+
    '<p id="batch-plan-summary" role="status" aria-live="polite"></p></div><div class="actions">'+
    '<button type="button" class="btn quiet" id="batch-cancel">'+esc(t("取消","Cancel"))+'</button><button type="button" class="btn primary" id="batch-apply" disabled>'+esc(t("添加候选时间","Add times"))+'</button></div></footer>';
  document.body.append(d);
  const grid=$(".candidate-batch-grid",d), timeRows=$("#batch-time-rows",d), addTime=$("#batch-add-time",d), applyButton=$("#batch-apply",d);
  const prior=$("#batch-prev",d), next=$("#batch-next",d), monthButton=$("#batch-month",d),jump=$("#batch-jump",d),jumpDate=$("#batch-jump-date",d);
  const timeValues=()=>$$("input",timeRows).map(input=>input.value);
  function showProblems(messages){
    const problem=$("#batch-problem",d),signature=JSON.stringify(messages);
    if(problem.dataset.signature!==signature){
      problem.dataset.signature=signature;
      problem.replaceChildren(...messages.map(message=>{const p=document.createElement("p");p.textContent=message;return p;}));
    }
    problem.hidden=!messages.length;
  }
  function renderPlan(){
    const times=timeValues(), validTimes=[...new Set(times.filter(Boolean))];
    const requested=selected.size*validTimes.length;
    const existing=getExisting();
    if(requested>max){
      currentPlan=null;
      $("#batch-plan-summary",d).textContent=t(selected.size+" 天 × "+validTimes.length+" 个时刻 = "+requested+" 项",selected.size+" dates × "+validTimes.length+" start times = "+requested+" times");
      showProblems([t("最多支持 "+max+" 个时段。请减少日期或开始时间。","At most "+max+" candidate times. Reduce dates or start times.")]);
      applyButton.disabled=true;
      applyButton.textContent=t("减少所选时段","Reduce selected times");return;
    }
    const plan=planCandidateBatch({dates:[...selected],times,timezone,existing,mode,published,min,max,replyDeadline});
    currentPlan=plan;
    const count=t(selected.size+" 天 × "+validTimes.length+" 个时刻",selected.size+" "+(selected.size===1?"date":"dates")+" × "+validTimes.length+" "+(validTimes.length===1?"start time":"start times"));
    let summary=count;
    if(selected.size&&validTimes.length){
      if(plan.additionalCount)summary+=t(" · "+plan.additionalCount+" 项新增"," · "+plan.additionalCount+" "+(plan.additionalCount===1?"new time":"new times"));
      if(plan.duplicateCount)summary+=t(" · "+plan.duplicateCount+" 项已存在"," · "+plan.duplicateCount+" already present");
      if(plan.inputDuplicateCount)summary+=t(" · 重复时刻只计一次"," · Repeated start times count once");
      if(plan.finalCount!==null)summary+=t(" · 共 "+plan.finalCount+" 项"," · "+plan.finalCount+" total");
    }
    if($("#batch-plan-summary",d).textContent!==summary)$("#batch-plan-summary",d).textContent=summary;
    const errors=plan.errors.filter(error=>error.code!=="dates_required"&&error.code!=="times_required");
    const messages=errors.map(error=>problemText(error,{min,max}));
    if(limitNote)messages.unshift(limitNote);
    if(!errors.length&&selected.size&&times.some(time=>!time))messages.push(t("请填写每个开始时间。","Enter each start time."));
    showProblems([...new Set(messages)]);
    applyButton.disabled=!plan.ok||!plan.add.length;
    applyButton.textContent=!plan.ok
      ?t("核对日期和时间","Review dates and times")
      :!plan.add.length?t("没有新增时段","No new times"):mode==="replace"
        ?t("替换 "+originalCount+" 项为 "+plan.additionalCount+" 项","Replace "+originalCount+" with "+plan.additionalCount+" times")
        :t("添加 "+plan.additionalCount+" 项","Add "+plan.additionalCount+" "+(plan.additionalCount===1?"time":"times"));
  }
  function selectedList(){
    const detail=$("#batch-selected",d), hadFocus=detail.contains(document.activeElement);
    const previousDate=document.activeElement?.dataset?.selectedDate;
    detail.hidden=!selected.size;
    $("summary span",detail).textContent=t("查看已选日期","Review selected dates");
    $("summary small",detail).textContent=String(selected.size);
    const withYear=new Set([...selected].map(date=>date.slice(0,4))).size>1;
    $("#batch-selected-items",detail).innerHTML=[...selected].sort().map(date=>'<button type="button" class="btn quiet small batch-remove-date" data-selected-date="'+date+'" aria-label="'+esc(t("取消选择 "+dateLabel(date),"Deselect "+dateLabel(date)))+'">'+
      esc(shortDate(date,withYear))+ic("no",14)+'</button>').join("");
    $$("[data-selected-date]",detail).forEach(button=>button.onclick=()=>{
      selected.delete(button.dataset.selectedDate);limitNote="";
      drawGrid(false);selectedList();renderPlan();
      if(!selected.size)focusDay(focused);
    });
    if(hadFocus&&previousDate&&selected.size){
      const nextButton=$('[data-selected-date="'+previousDate+'"]',detail)||$("[data-selected-date]",detail);
      nextButton?.focus({preventScroll:true});
    }
  }
  function focusDay(date){
    const button=$('[data-batch-date="'+date+'"]',grid);
    if(button)focusVisible(button);
  }
  function changeDay(date,focus=true){
    if(!isCandidateDate(date)||date<today)return;
    focused=date;month=date.slice(0,7);limitNote="";
    drawGrid(focus);
  }
  function toggleDate(date){
    if(date<today)return;
    focused=date;limitNote="";
    if(selected.has(date))selected.delete(date);
    else if(selected.size<max)selected.add(date);
    else limitNote=t("最多可选择 "+max+" 天。","Select at most "+max+" dates.");
    drawGrid(true);selectedList();renderPlan();
  }
  function drawGrid(focus=false){
    const monthStatus=$("#batch-month-status",d);
    if(monthStatus.textContent!==monthLabel(month))monthStatus.textContent=monthLabel(month);
    monthButton.replaceChildren(document.createTextNode(monthLabel(month)));
    monthButton.insertAdjacentHTML("beforeend",ic("chevronDown",14));
    grid.setAttribute("aria-label",monthLabel(month));
    const previous=shiftCalendarMonth(month,-1),following=shiftCalendarMonth(month,1);
    prior.disabled=!previous||previous<today.slice(0,7);next.disabled=!following;
    const cells=monthCells(month);
    grid.innerHTML='<div role="row" class="candidate-batch-weekdays">'+weekLabels().map(day=>'<span role="columnheader">'+esc(day)+'</span>').join("")+"</div>"+
      cells.map((date,index)=>{
        const inside=date&&date.slice(0,7)===month;
        const chosen=inside&&selected.has(date);
        const cell=inside?'<div role="gridcell" aria-selected="'+!!chosen+'"><button type="button" class="candidate-batch-day'+(chosen?" selected":"")+'" data-batch-date="'+date+'" tabindex="'+(date===focused?"0":"-1")+'" aria-label="'+esc(dateLabel(date))+'" aria-pressed="'+!!chosen+'"'+
          (date<today?' aria-disabled="true" disabled':"")+(date===today?' aria-current="date"':"")+'>'+Number(date.slice(-2))+(chosen?'<span class="batch-day-mark" aria-hidden="true">'+ic("check",12)+"</span>":"")+"</button></div>":
          '<div role="gridcell" aria-disabled="true" class="candidate-batch-empty"></div>';
        return (index%7===0?'<div role="row" class="candidate-batch-week">':"")+cell+(index%7===6?"</div>":"");
      }).join("");
    $$("[data-batch-date]",grid).forEach(button=>{
      button.onclick=()=>toggleDate(button.dataset.batchDate);
      button.onkeydown=event=>{
        if(event.altKey||event.ctrlKey||event.metaKey)return;
        const date=keyboardCalendarDate(button.dataset.batchDate,event.key,event.shiftKey);
        if(date===null)return;
        event.preventDefault();
        changeDay(date<today?today:date);
      };
    });
    if(focus)focusDay(focused);
  }
  function moveMonth(delta){
    const moved=shiftCalendarMonth(month,delta);
    if(!moved||moved<today.slice(0,7))return;
    const day=keyboardCalendarDate(focused,delta<0?"PageUp":"PageDown");
    focused=day&&day>=today?day:today;
    month=moved;
    if(focused.slice(0,7)!==month)focused=month+"-01";
    drawGrid(false);
    if(delta<0&&prior.disabled)focusDay(focused);
    else if(delta>0&&next.disabled)focusDay(focused);
  }
  prior.onclick=()=>moveMonth(-1);next.onclick=()=>moveMonth(1);
  monthButton.onclick=()=>{
    jump.hidden=!jump.hidden;monthButton.setAttribute("aria-expanded",String(!jump.hidden));
    if(!jump.hidden){jumpDate.value=focused;jumpDate.focus();}
  };
  function goDate(){
    if(!jumpDate.reportValidity()||!isCandidateDate(jumpDate.value)||jumpDate.value<today)return;
    jump.hidden=true;monthButton.setAttribute("aria-expanded","false");changeDay(jumpDate.value);
  }
  $("#batch-jump-go",d).onclick=goDate;
  jumpDate.onkeydown=event=>{if(event.key==="Enter"){event.preventDefault();goDate();}};
  function renumberTimes(){
    const list=[...timeRows.children];
    list.forEach((row,index)=>{
      $("label .sr",row).textContent=t("开始时间 "+(index+1),"Start time "+(index+1));
      const button=$("button",row);button.disabled=list.length<=1;
      button.setAttribute("aria-label",t("删除开始时间 "+(index+1),"Remove start time "+(index+1)));
    });
    addTime.disabled=list.length>=max;
  }
  function addTimeRow(value=""){
    if(timeRows.children.length>=max)return null;
    const row=document.createElement("div");
    row.className="candidate-batch-time";
    row.innerHTML='<label><span class="sr"></span><input type="time" required></label><button type="button" class="icon-btn">'+ic("no",16)+"</button>";
    const time=$("input",row);time.value=value;
    $("button",row).onclick=()=>{
      if(timeRows.children.length<=1)return;
      const previous=row.previousElementSibling||row.nextElementSibling;
      row.remove();renumberTimes();limitNote="";renderPlan();
      focusVisible($("input",previous)||addTime);
    };
    timeRows.append(row);renumberTimes();return time;
  }
  addTime.onclick=()=>{const input=addTimeRow();limitNote="";renderPlan();if(input)focusVisible(input);};
  timeRows.oninput=timeRows.onchange=()=>{limitNote="";renderPlan();};
  if($("#batch-mode",d))$("#batch-mode",d).onchange=event=>{mode=event.target.value;renderPlan();};
  $("#batch-cancel",d).onclick=()=>d.close();
  applyButton.onclick=()=>{
    if(!valid())return;
    renderPlan();
    if(!currentPlan?.ok||!currentPlan.add.length)return;
    applied={mode,plan:currentPlan};d.close();
  };
  const leave=()=>{if(!valid()&&d.open)d.close();};
  window.addEventListener("popstate",leave);
  window.addEventListener("hashchange",leave);
  d.addEventListener("close",()=>{
    window.removeEventListener("popstate",leave);
    window.removeEventListener("hashchange",leave);
    d.remove();
    if(!valid())return;
    if(applied)apply(applied.mode,applied.plan);
    else if(trigger.isConnected)focusVisible(trigger);
  });
  d.addEventListener("keydown",event=>{
    if(event.key!=="Tab")return;
    const controls=$$("button,input,select,textarea,summary,a[href],[tabindex]",d).filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length);
    if(!controls.length)return;
    if(event.shiftKey&&document.activeElement===controls[0]||!event.shiftKey&&document.activeElement===controls.at(-1)){
      event.preventDefault();focusVisible(event.shiftKey?controls.at(-1):controls[0]);
    }
  });
  addTimeRow(initialTime);drawGrid(false);renderPlan();
  d.showModal();focusDay(focused);
}

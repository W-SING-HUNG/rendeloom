import { $, esc, zones, zoneLabel, wallToISO, durationLabel, dt } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";
import { planCandidateBatch } from "./candidate-batch-data.js";
import { workingTime, localSpan, commonWorkingStarts } from "./zone-hours.js";
import { canonicalZone } from "./iana-clock.js";

const ruleFor=zone=>({zone,start:"09:00",end:"17:00",days:[1,2,3,4,5]});
const zoneTitle=z=>zoneLabel(z).split(" · ")[0];
const timeZoneOffset=offset=>{
  const m=Math.round(Math.abs(offset)/60000);
  return "UTC"+(m?(offset<0?"−":"+")+Math.floor(m/60)+":"+String(m%60).padStart(2,"0"):"");
};
const weekdayLabels=()=>t(["日","一","二","三","四","五","六"],["Sun","Mon","Tue","Wed","Thu","Fri","Sat"]);
const textButton=(id,text,css="btn quiet small")=>'<button type="button" class="'+css+'" id="'+id+'">'+esc(text)+'</button>';
/** Reuse the same append validation as the manual candidate action. Search
 * output remains advisory and does not itself add anything to the draft. */
export function discoverWorkingCandidates({date,timezone,duration,rules,stepMinutes,min=2,max=32,existing=[],now=Date.now(),replyDeadline=null}={}){
  const common=commonWorkingStarts({date,timezone,duration,rules,stepMinutes});
  if(common.reason!=="ok")return {reason:common.reason,options:[],matching:0};
  if(Array.isArray(existing)&&existing.length>=max)return {reason:"candidate_limit",options:[],matching:common.starts.length};
  const options=[],blocked=new Set();
  for(const option of common.starts){
    const plan=planCandidateBatch({dates:[option.date],times:[option.time],timezone,min,max,now,replyDeadline,existing});
    if(plan.ok&&plan.add.length===1&&plan.add[0].start===option.start)options.push(option);
    else if(plan.duplicateCount)blocked.add("already_added");
    else for(const e of plan.errors)blocked.add(e.code);
  }
  return {reason:options.length?"ok":blocked.size===1?[...blocked][0]:"no_new_start",options,matching:common.starts.length};
}

const intervalOptions=()=>[5,15,30,60].map(n=>'<option value="'+n+'"'+(n===15?" selected":"")+'>'+
  esc(t(n+" 分钟",n+" min"))+"</option>").join("");
const workRuleLabel=rule=>{
  if(!rule.start||!rule.end||rule.start===rule.end||!rule.days.length)return t("设置工作时段","Set working hours");
  const days=[1,2,3,4,5,6,0].filter(n=>rule.days.includes(n));
  const label=days.length===7?t("每天","Every day"):
    days.join(",")==="1,2,3,4,5"?t("周一至周五","Mon–Fri"):
    t("周"+days.map(n=>weekdayLabels()[n]).join("、"),days.map(n=>weekdayLabels()[n]).join(", "));
  return label+" · "+rule.start+"–"+rule.end+(rule.end<rule.start?t("（次日）"," (+1 day)"):"");
};
const noSuggestionMessage=reason=>({
  invalid_date:t("请选择有效的日期。","Choose a valid date."),
  regions_required:t("再选一个地区开始对照。","Add another region to compare times."),
  invalid_rules:t("请补全各地区的工作日和起止时间。","Complete each region’s working days and hours."),
  candidate_limit:t("候选时段已满。","Candidate list is full."),
  already_added:t("符合条件的开始时间已在候选列表中。","Matching starts are already in the candidate list."),
  past_time:t("符合工作时段的开始时间已过。请选择其他日期。","Matching starts have already passed. Try another date."),
  before_deadline:t("符合工作时段的开始时间早于回应截止。","Matching starts are before the response deadline."),
  no_match:t("这个日期按所选间隔没有全程符合各地工作时段的开始时间。试试其他日期或更短的间隔。","No start at this interval keeps the whole meeting within every region’s working hours. Try another date or a shorter interval."),
  no_new_start:t("这个日期没有可加入的共同工作时段。","No new matching start can be added on this date."),
}[reason]||t("请核对日期、时长和候选设置。","Review the date, duration and candidate settings."));

export function openPlanner({trigger,form,rows,timezone,minutes,min,max,replyDeadline,getExisting,apply,valid,preferences}){
  if(!valid()||!trigger.isConnected)return;
  const items=rows.filter(r=>r.date&&r.time);
  const current=canonicalZone(timezone);
  // Preferences belong only to this specific invitation draft in memory.
  const rules=[preferences.get(current)||ruleFor(timezone), ...[...preferences].filter(([key])=>key!==current).slice(0,7).map(([,rule])=>rule)];
  let selected=0,plan=null,addition=null,suggestions=[];
  const d=document.createElement("dialog");
  d.className="candidate-batch-dialog zone-planner";d.setAttribute("aria-labelledby","zone-plan-title");
  d.innerHTML='<header class="candidate-batch-header"><h2 id="zone-plan-title">'+esc(t("跨时区对照","Compare time zones"))+'</h2><p>'+esc(t("按活动当天的当地时间，对照各地的工作时段。","Compare local working hours on the meeting date."))+'</p></header>'+
    '<div class="candidate-batch-body"><label>'+esc(t("从候选时段开始","Start from a candidate"))+
    '<select id="zp-candidate">'+items.map((r,i)=>'<option value="'+i+'">'+esc(r.date+' · '+r.time)+'</option>').join("")+
    '<option value="-1">'+esc(t("尝试其他时刻","Try another time"))+'</option></select></label>'+
    '<div class="zp-grid zp-when"><label>'+esc(t("日期","Date"))+'<input id="zp-date" type="date"></label><label>'+esc(t("开始时间","Start time"))+'<input id="zp-time" type="time"></label></div>'+
    '<p class="hint">'+esc(zoneTitle(timezone)+" · "+durationLabel(minutes))+'</p>'+
    '<div class="zp-add"><label>'+esc(t("比较地点","Compare a region"))+'<select id="zp-picker"></select></label>'+textButton("zp-add",t("加入对照","Add region"))+'</div>'+
    '<section id="zp-discovery" class="zp-discovery" hidden aria-label="'+esc(t("共同工作时段","Common working hours"))+'">'+
    '<p class="hint">'+esc(t("按设置的工作时段匹配，出席时间由参与者确认。","Match set work hours. Invitees confirm their availability."))+'</p>'+
    '<div class="zp-search"><label>'+esc(t("开始间隔","Start interval"))+'<select id="zp-step">'+intervalOptions()+'</select></label>'+textButton("zp-find",t("查找共同时间","Find shared hours"))+'</div>'+
    '<p id="zp-find-status" class="zp-find-status" role="status" aria-atomic="true"></p>'+
    '<label id="zp-result" hidden>'+esc(t("查看匹配时段","Review a matching start"))+'<select id="zp-suggestion" aria-describedby="zp-find-status"></select></label></section>'+
    '<div id="zp-status" class="zp-status" role="status"></div><ul class="zp-cards" id="zp-cards"></ul>'+
    '<details class="zp-settings"><summary>'+esc(t("设置当地工作时段","Set local working hours"))+'</summary>'+
    '<label>'+esc(t("地区","Region"))+'<select id="zp-edit"></select></label>'+
    '<div class="zp-grid"><label>'+esc(t("上班时间","Work starts"))+'<input id="zp-from" type="time"></label><label>'+esc(t("下班时间","Work ends"))+'<input id="zp-to" type="time"></label></div>'+
    '<fieldset class="zp-days"><legend>'+esc(t("工作日","Working days"))+'</legend>'+[1,2,3,4,5,6,0].map(x=>'<label><input type="checkbox" value="'+x+'">'+esc(weekdayLabels()[x])+'</label>').join("")+'</fieldset>'+
    textButton("zp-remove",t("移除这个地区","Remove region"))+'</details></div>'+
    '<footer class="candidate-batch-footer"><small id="zp-note"></small><div class="actions">'+textButton("zp-close",t("关闭","Close"))+textButton("zp-apply",t("添加此时段","Add this time"),"btn primary small")+'</div></footer>';
  // Unmounting the route also unmounts its dialog, including browser Back
  // and account changes. None of its controls are in the invitation form.
  form.after(d);
  const el=id=>$("#zp-"+id,d),date=el("date"),time=el("time"),picker=el("picker"),edit=el("edit");
  const remember=()=>{preferences.clear();for(const rule of rules)preferences.set(canonicalZone(rule.zone),rule);};
  const resetSuggestions=(updated=false)=>{
    const had=suggestions.length||el("find-status").textContent;
    suggestions=[];
    el("result").hidden=true;el("suggestion").replaceChildren();
    el("find-status").textContent=updated&&had?t("条件已变化，可重新查找。","Conditions changed. Find matching starts again."):"";
    el("discovery").hidden=rules.length<2;
  };
  const selectCurrentSuggestion=()=>{
    const found=suggestions.find(x=>x.date===date.value&&x.time===time.value);
    el("suggestion").value=found?found.time:"";
  };
  const findSuggestions=()=>{
    const result=discoverWorkingCandidates({date:date.value,timezone,duration:minutes,rules,
      stepMinutes:Number(el("step").value),min,max,replyDeadline,existing:getExisting()});
    suggestions=result.options;
    const choice=el("suggestion");
    choice.innerHTML='<option value="">'+esc(t("选择开始时间","Choose a start time"))+'</option>'+
      suggestions.map(x=>'<option value="'+esc(x.time)+'">'+esc(x.time)+'</option>').join("");
    el("result").hidden=!suggestions.length;
    el("find-status").textContent=suggestions.length
      ? t("找到 "+suggestions.length+" 个全程符合工作时段的开始时间。",
        suggestions.length+(suggestions.length===1?" start fits":" starts fit")+" all working hours.")
      : noSuggestionMessage(result.reason);
    // Do not silently replace the current manual date/time. An explicit
    // choice previews the start; the existing Add action changes candidates.
    choice.value="";
    // An explicit Find action reveals the next control or its outcome. On
    // short screens the dialog's fixed footer must not cover the new result.
    const target=suggestions.length?choice:el("find-status");
    focusVisible(target,{block:"nearest",blockMargin:8});
    // Keep the result count and its control together on short screens.
    // The scrolling modal body, not the viewport, bounds their visibility.
    const body=$(".candidate-batch-body",d),bounds=body.getBoundingClientRect();
    const field=target.getBoundingClientRect(),status=el("find-status").getBoundingClientRect();
    const group=el("discovery").getBoundingClientRect();
    const height=bounds.height-16;
    const box=group.height<=height?group:
      field.bottom-status.top<=height?{top:status.top,bottom:field.bottom}:field;
    if(box.bottom>bounds.bottom-8)
      body.scrollBy({top:box.bottom-bounds.bottom+8,behavior:"instant"});
    else if(box.top<bounds.top+8)
      body.scrollBy({top:box.top-bounds.top-8,behavior:"instant"});
  };
  const syncEdits=()=>{
    const rule=rules[selected];
    el("from").value=rule.start;el("to").value=rule.end;
    d.querySelectorAll(".zp-days input").forEach(box=>box.checked=rule.days.includes(Number(box.value)));
    el("remove").hidden=selected===0;
  };
  const syncRegions=()=>{
    picker.innerHTML='<option value="">'+esc(t("选择时区","Choose region"))+'</option>'+zones(timezone);
    const taken=new Set(rules.map(r=>canonicalZone(r.zone)));
    for(const o of [...picker.options].slice(1))if(taken.has(o.value)||rules.some(r=>r.zone===o.value))o.remove();
    picker.value="";picker.disabled=rules.length>=8;el("add").disabled=true;
    edit.innerHTML=rules.map((r,i)=>'<option value="'+i+'">'+esc(zoneTitle(r.zone))+'</option>').join("");
    edit.value=String(selected);syncEdits();
  };
  const render=()=>{
    plan=null;
    let instant=null,error="";
    try{instant=Date.parse(wallToISO(date.value,time.value,timezone));}catch(e){error=e.message;}
    const status=el("status"),cards=el("cards"),note=el("note"),button=el("apply");
    cards.replaceChildren();button.disabled=true;note.textContent="";
    if(error){status.textContent=error;return;}
    let ok=0,missing=0;
    for(const rule of rules){
      const span=localSpan(instant,minutes,rule.zone),within=workingTime(instant,minutes,rule);
      if(within===true)ok++;if(within===null)missing++;
      const startDate=dt(instant,rule.zone,{month:"short",day:"numeric",weekday:"short"}),endDate=dt(instant+minutes*60000,rule.zone,{month:"short",day:"numeric",weekday:"short"});
      const li=document.createElement("li");li.dataset.fit=String(within);
      const off=timeZoneOffset(span.startOffset)+(span.startOffset!==span.endOffset?" → "+timeZoneOffset(span.endOffset):"");
      li.innerHTML='<div><strong>'+esc(zoneTitle(rule.zone))+'</strong><small>'+esc(off)+'</small></div><div><span>'+esc(startDate+' · '+span.start.slice(11,16)+' – '+(span.start.slice(0,10)!==span.end.slice(0,10)?endDate+' · ':'')+span.end.slice(11,16))+'</span><small>'+esc(within===null?t("请核对工作时段","Check working hours"):within?t("工作时段内","Within work hours"):t("超出工作时段","Outside work hours"))+'</small></div><small class="zp-rule-summary">'+esc(workRuleLabel(rule))+'</small>';
      cards.append(li);
    }
    status.textContent=rules.length<2?t("再选一个地区开始对照。","Add another region to compare times."):missing?t("请补全工作日和起止时间。","Complete the working days and hours."):t(ok+" / "+rules.length+" 个地区全程在工作时段内",ok+" of "+rules.length+" regions within working hours");
    plan=planCandidateBatch({dates:[date.value],times:[time.value],timezone,min,max,existing:getExisting(),replyDeadline});
    if(plan.ok&&plan.add.length){button.disabled=false;}
    else note.textContent=plan.duplicateCount?t("已在候选列表中","Already in candidate times"):
      plan.errors.some(e=>e.code==="candidate_limit")?t("候选时段已满","Candidate list is full"):
      plan.errors.some(e=>e.code==="before_deadline")?t("早于回应截止时间","Before the response deadline"):
      plan.errors.some(e=>e.code==="past_time")?t("已开始的时段不能添加","Past times cannot be added"):
      t("请核对候选日期和截止时间。","Review the date and response deadline.");
  };
  picker.onchange=()=>{el("add").disabled=!picker.value||rules.length>=8||rules.some(r=>canonicalZone(r.zone)===canonicalZone(picker.value));};
  el("add").onclick=()=>{
    if(!picker.value||rules.length>=8||rules.some(r=>canonicalZone(r.zone)===canonicalZone(picker.value)))return;
    rules.push(ruleFor(picker.value));selected=rules.length-1;remember();syncRegions();resetSuggestions(true);render();
    focusVisible(picker.disabled?el("edit").closest("details").querySelector("summary"):picker);
  };
  edit.onchange=()=>{selected=Number(edit.value);syncEdits();};
  el("remove").onclick=()=>{if(selected<1)return;rules.splice(selected,1);selected=0;remember();syncRegions();resetSuggestions(true);render();focusVisible(edit);};
  const fieldsChanged=()=>{
    Object.assign(rules[selected],{start:el("from").value,end:el("to").value,days:[...d.querySelectorAll(".zp-days input:checked")].map(b=>Number(b.value))});
    remember();resetSuggestions(true);render();
  };
  $(".zp-settings",d).addEventListener("change",e=>{if(e.target!==edit)fieldsChanged();});
  date.oninput=()=>{el("candidate").value="-1";resetSuggestions(true);render();};
  time.oninput=()=>{el("candidate").value="-1";selectCurrentSuggestion();render();};
  el("candidate").onchange=()=>{
    const r=items[Number(el("candidate").value)];
    if(r){
      const changed=date.value!==r.date;
      date.value=r.date;time.value=r.time;
      if(changed)resetSuggestions(true);else selectCurrentSuggestion();
    }else focusVisible(date);
    render();
  };
  el("step").onchange=()=>resetSuggestions(true);
  el("find").onclick=()=>{if(valid())findSuggestions();};
  el("suggestion").onchange=()=>{
    const suggestion=suggestions.find(x=>x.date===date.value&&x.time===el("suggestion").value);
    if(!valid()||!suggestion)return;
    time.value=suggestion.time;el("candidate").value="-1";render();
  };
  el("apply").onclick=()=>{if(!valid())return;render();if(!plan?.ok||!plan.add.length)return;addition=plan;d.close();};
  el("close").onclick=()=>d.close();
  d.addEventListener("close",()=>{d.remove();if(!valid())return;if(addition)apply("append",addition);else focusVisible(trigger);},{once:true});
  date.value=items[0]?.date||"";time.value=items[0]?.time||"09:00";
  d.addEventListener("keydown",event=>{
    if(event.key!=="Tab")return;
    const controls=[...d.querySelectorAll("button,input,select,summary")].filter(x=>!x.disabled&&x.tabIndex>=0&&x.getClientRects().length);
    if(event.shiftKey&&document.activeElement===controls[0]||!event.shiftKey&&document.activeElement===controls.at(-1)){
      event.preventDefault();focusVisible(event.shiftKey?controls.at(-1):controls[0]);
    }
  });
  syncRegions();resetSuggestions();render();d.showModal();focusVisible(el("candidate"));
}

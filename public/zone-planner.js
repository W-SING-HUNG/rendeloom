import { $, esc, zones, zoneLabel, wallToISO, durationLabel, dt } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";
import { planCandidateBatch } from "./candidate-batch-data.js";
import { workingTime, localSpan } from "./zone-hours.js";
import { canonicalZone } from "./iana-clock.js";

const ruleFor=zone=>({zone,start:"09:00",end:"17:00",days:[1,2,3,4,5]});
const zoneTitle=z=>zoneLabel(z).split(" · ")[0];
const timeZoneOffset=offset=>{
  const m=Math.round(Math.abs(offset)/60000);
  return "UTC"+(m?(offset<0?"−":"+")+Math.floor(m/60)+":"+String(m%60).padStart(2,"0"):"");
};
const weekdayLabels=()=>t(["日","一","二","三","四","五","六"],["Sun","Mon","Tue","Wed","Thu","Fri","Sat"]);
const textButton=(id,text,css="btn quiet small")=>'<button type="button" class="'+css+'" id="'+id+'">'+esc(text)+'</button>';
export function openPlanner({trigger,form,rows,timezone,minutes,min,max,replyDeadline,getExisting,apply,valid,preferences}){
  if(!valid()||!trigger.isConnected)return;
  const items=rows.filter(r=>r.date&&r.time);
  const current=canonicalZone(timezone);
  // Preferences belong only to this specific invitation draft in memory.
  const rules=[preferences.get(current)||ruleFor(timezone), ...[...preferences].filter(([key])=>key!==current).slice(0,7).map(([,rule])=>rule)];
  let selected=0,plan=null,addition=null;
  const d=document.createElement("dialog");
  d.className="candidate-batch-dialog zone-planner";d.setAttribute("aria-labelledby","zone-plan-title");
  d.innerHTML='<header class="candidate-batch-header"><h2 id="zone-plan-title">'+esc(t("跨时区对照","Compare time zones"))+'</h2><p>'+esc(t("按活动当天的当地时间，对照各地的工作时段。","Compare local working hours on the meeting date."))+'</p></header>'+
    '<div class="candidate-batch-body"><label>'+esc(t("从候选时段开始","Start from a candidate"))+
    '<select id="zp-candidate">'+items.map((r,i)=>'<option value="'+i+'">'+esc(r.date+' · '+r.time)+'</option>').join("")+
    '<option value="-1">'+esc(t("尝试其他时刻","Try another time"))+'</option></select></label>'+
    '<div class="zp-grid zp-when"><label>'+esc(t("日期","Date"))+'<input id="zp-date" type="date"></label><label>'+esc(t("开始时间","Start time"))+'<input id="zp-time" type="time"></label></div>'+
    '<p class="hint">'+esc(zoneTitle(timezone)+" · "+durationLabel(minutes))+'</p>'+
    '<div class="zp-add"><label>'+esc(t("比较地点","Compare a region"))+'<select id="zp-picker"></select></label>'+textButton("zp-add",t("加入对照","Add region"))+'</div>'+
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
  const syncEdits=()=>{
    const rule=rules[selected];
    el("from").value=rule.start;el("to").value=rule.end;
    d.querySelectorAll(".zp-days input").forEach(box=>box.checked=rule.days.includes(Number(box.value)));
    el("remove").hidden=selected===0;
  };
  const syncRegions=()=>{
    picker.innerHTML='<option value="">'+esc(t("选择时区","Choose a time zone"))+'</option>'+zones(timezone);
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
      li.innerHTML='<div><strong>'+esc(zoneTitle(rule.zone))+'</strong><small>'+esc(off)+'</small></div><div><span>'+esc(startDate+' · '+span.start.slice(11,16)+' – '+(span.start.slice(0,10)!==span.end.slice(0,10)?endDate+' · ':'')+span.end.slice(11,16))+'</span><small>'+esc(within===null?t("请核对工作时段","Check working hours"):within?t("工作时段内","Within work hours"):t("超出工作时段","Outside work hours"))+'</small></div>';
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
    rules.push(ruleFor(picker.value));selected=rules.length-1;remember();syncRegions();render();
    focusVisible(picker.disabled?el("edit").closest("details").querySelector("summary"):picker);
  };
  edit.onchange=()=>{selected=Number(edit.value);syncEdits();};
  el("remove").onclick=()=>{if(selected<1)return;rules.splice(selected,1);selected=0;remember();syncRegions();render();focusVisible(edit);};
  const fieldsChanged=()=>{
    Object.assign(rules[selected],{start:el("from").value,end:el("to").value,days:[...d.querySelectorAll(".zp-days input:checked")].map(b=>Number(b.value))});
    remember();render();
  };
  $(".zp-settings",d).addEventListener("change",e=>{if(e.target!==edit)fieldsChanged();});
  date.oninput=time.oninput=()=>{el("candidate").value="-1";render();};
  el("candidate").onchange=()=>{const r=items[Number(el("candidate").value)];if(r){date.value=r.date;time.value=r.time;}else focusVisible(date);render();};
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
  syncRegions();render();d.showModal();focusVisible(el("candidate"));
}

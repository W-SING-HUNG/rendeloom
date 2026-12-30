import { $, $$, accountApi, state, confirmAction } from "./ui.js";
import { t } from "./i18n.js";
import { nonOverlappingCount, candidateCalendarShell } from "./lifecycle-ui.js";

const freshFor = 30000;
const debounce = 550;

const keyFor=(starts,duration)=>JSON.stringify([duration,starts]);

export function candidateCalendarCheck({form,rows,before,read,allowed,valid,kind,action,shell,account,request:transport}) {
  const owner=account,api=transport||accountApi(valid,owner);
  const live=()=>!!owner && state.user?.id===owner && form.isConnected && valid() && allowed();
  if(!live())return null;
  const {region,status,again}=shell||candidateCalendarShell(before);
  again.textContent=t("重新查看","Recheck");
  const cache=new Map(), pending=new Map();
  let timer, disposed=false, marks=[], markIndex=0, restoreActionFocus=document.activeElement===status;
  function snapshot(){
    const raw=read(),duration=Number(raw.duration),sessions=Number(raw.sessions||1);
    const now=Date.now(),entries=raw.entries.filter(item=>Date.parse(item.start)>now);
    const starts=[...new Set(entries.map(item=>new Date(item.start).toISOString()))].sort();
    return {entries,starts,duration,sessions,key:keyFor(starts,duration)};
  }
  function active(){return !disposed && live();}
  function clearMarks(){
    for(const {node,inputs} of marks){
      for(const input of inputs){
        const ids=(input.getAttribute("aria-describedby")||"").split(/\s+/).filter(id=>id&&id!==node.id);
        if(ids.length)input.setAttribute("aria-describedby",ids.join(" "));
        else input.removeAttribute("aria-describedby");
      }
      node.remove();
    }
    marks=[];
  }
  function addMark(entry){
    const row=entry.element;
    if(!row?.isConnected)return;
    const node=document.createElement("small");
    node.className="candidate-calendar-conflict";
    node.id="candidate-calendar-conflict-"+(++markIndex);
    node.textContent=t("我的日历有冲突","Calendar conflict");
    const inputs=$$("input",row);
    for(const input of inputs){
      input.setAttribute("aria-describedby",[input.getAttribute("aria-describedby"),node.id].filter(Boolean).join(" "));
    }
    if(row.classList.contains("candidate-withdraw"))($("span",row)||row).append(node);
    else row.append(node);
    marks.push({node,inputs});
  }
  function show(text,canRetry=false){
    if(status.textContent!==text)status.textContent=text;
    if(!canRetry&&document.activeElement===again){
      restoreActionFocus=true;
      status.focus({preventScroll:true});
    }
    again.hidden=!canRetry;
    if(canRetry){
      if(restoreActionFocus&&document.activeElement===status)again.focus({preventScroll:true});
      restoreActionFocus=false;
    }
  }
  function eligible(input){
    return input.starts.length>0&&input.starts.length<=32&&Number.isInteger(input.duration)&&input.duration>=5&&input.duration<=1440;
  }
  function recent(key){
    const result=cache.get(key);
    return result && Date.now()-result.received<freshFor ? result : null;
  }
  function render(input,result){
    if(!active())return;
    clearMarks();
    region.classList.remove("has-conflicts");
    if(!eligible(input)){
      show(t("填写完整的未来时段后，可查看我的日历冲突。","Enter future candidate times to check your calendar."));
      return;
    }
    if(!result){
      show(t("正在查看我的日历…","Checking your calendar…"));
      return;
    }
    if(!result.ok){
      show(result.accountChanged
        ? t("登录账户已变更，请重新加载后继续。","Your account has changed. Reload before continuing.")
        : t("暂时无法查看我的日历，仍可继续。","Your calendar could not be checked. You can continue."),true);
      return;
    }
    const blocked=input.starts.filter(start=>result.byStart.get(start));
    const count=blocked.length;
    for(const entry of input.entries)
      if(result.byStart.get(new Date(entry.start).toISOString()))addMark(entry);
    const free=input.starts.filter(start=>!result.byStart.get(start));
    let text=count
      ? t("已查看 "+input.starts.length+" 个时段，"+count+" 个有冲突。",count+" of "+input.starts.length+" checked times "+(count===1?"conflicts.":"conflict."))
      : t("已查看 "+input.starts.length+" 个时段，未发现冲突。","No conflicts found in "+input.starts.length+" checked "+(input.starts.length===1?"time.":"times."));
    if(kind==="series"){
      const fit=nonOverlappingCount(free,input.duration);
      text+=t(" 最多可排 "+fit+" 场不重叠活动（计划 "+input.sessions+" 场）。"," Up to "+fit+" non-overlapping "+(fit===1?"session":"sessions")+" ("+input.sessions+" planned).");
    }
    region.classList.toggle("has-conflicts",count>0);
    show(text,true);
  }
  function request(input,force=false){
    if(!active()||!eligible(input))return Promise.resolve(null);
    if(pending.has(input.key))return pending.get(input.key);
    const previous=recent(input.key);
    if(previous&&!force)return Promise.resolve(previous);
    const work=(async()=>{
      let result;
      try{
        const output=await api("/api/calendar/conflicts","POST",{slots:input.starts,duration:input.duration,expectedAccount:owner},5000);
        if(!Number.isFinite(Date.parse(output.checkedAt)) ||
          !Array.isArray(output.conflicts) || output.conflicts.length!==input.starts.length ||
          output.conflicts.some(value=>typeof value!=="boolean"))throw Error("Invalid calendar response");
        result={ok:true,byStart:new Map(input.starts.map((start,index)=>[start,output.conflicts[index]])),received:Date.now()};
      }catch(error){result={ok:false,accountChanged:error.code==="calendar_account_changed"||error.code==="account_context_changed"||error.status===401,received:Date.now()};}
      if(!active())return null;
      cache.delete(input.key);
      cache.set(input.key,result);
      while(cache.size>4)cache.delete(cache.keys().next().value);
      const current=snapshot();
      if(current.key===input.key)render(current,result);
      return result;
    })();
    pending.set(input.key,work);
    work.finally(()=>pending.delete(input.key));
    return work;
  }
  function schedule(force=false){
    clearTimeout(timer);
    if(!active())return;
    const input=snapshot(),result=force?null:recent(input.key);
    render(input,result);
    if(!eligible(input)||result)return;
    if(force)request(input,true);
    else timer=setTimeout(()=>{if(active()&&snapshot().key===input.key)request(input);},debounce);
  }
  function handleInput(event){
    const field=event.target;
    if(field.matches('input[type=date],input[type=time],input[type=checkbox],select[name=timezone],select[name=duration],select[name=sessionCount]'))schedule();
  }
  form.addEventListener("input",handleInput);
  form.addEventListener("change",handleInput);
  const observer=new MutationObserver(()=>schedule());
  observer.observe(rows,{childList:true});
  again.onclick=()=>schedule(true);
  schedule();
  return {
    schedule,
    dispose(){
      disposed=true;
      clearTimeout(timer);
      observer.disconnect();
      form.removeEventListener("input",handleInput);
      form.removeEventListener("change",handleInput);
      clearMarks();
      region.remove();
    },
    async allowSave(starts,duration,sessions=1){
      if(!active())return false;
      const initial=snapshot();
      const key=keyFor([...new Set(starts.filter(start=>Date.parse(start)>Date.now()).map(start=>new Date(start).toISOString()))].sort(),duration);
      const same=()=>active()&&snapshot().key===key&&snapshot().sessions===sessions;
      if(initial.key!==key || initial.sessions!==sessions)return false;
      clearTimeout(timer);
      // Check again at submission, unless the same request is already in
      // flight. A calendar can change independently of the current form.
      const result=await request(initial,true);
      if(!same())return false;
      if(result?.accountChanged){
        throw Error(t("登录账户已变更，请重新加载后继续。","Your account has changed. Reload before continuing."));
      }
      if(!result?.ok)return true;
      const free=initial.starts.filter(start=>!result.byStart.get(start));
      const fit=nonOverlappingCount(free,duration);
      if(fit>=sessions)return true;
      const detail=kind==="series"
        ? t("按当前日历和候选时段，最多可安排 "+fit+" 场互不重叠且未发现冲突的活动，少于计划的 "+sessions+" 场。你可以调整时间，或在之后调整自己的日程。","Your calendar and these options allow "+fit+" non-overlapping "+(fit===1?"session":"sessions")+" without known conflicts, fewer than the "+sessions+" planned. Adjust the times, or rearrange your calendar later.")
        : t("我的日历与所有候选时段都有冲突。你可以调整候选，或在之后调整自己的日程。","Your calendar conflicts with every candidate. Adjust the times, or rearrange your calendar later.");
      const proceed=await confirmAction(t("调整候选时间？","Adjust candidate times?"),detail,
        action==="edit"?t("继续保存","Save anyway"):t("继续创建","Create anyway"),
        t("返回调整","Adjust times"));
      return proceed&&same();
    },
  };
}

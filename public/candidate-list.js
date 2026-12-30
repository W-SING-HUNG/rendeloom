import { $, $$, esc, ic, dt, wallToISO, toast, viewDialogReady } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";

const compactMinimum=8;
const values=row=>({date:$("input[type=date]",row)?.value||"",time:$("input[type=time]",row)?.value||""});
const labelDate=date=>dt(date+"T12:00:00Z","UTC",{weekday:"short",month:"short",day:"numeric"});
const fullDate=date=>dt(date+"T12:00:00Z","UTC",{weekday:"long",year:"numeric",month:"long",day:"numeric"});

// This is a read-only projection. The existing native input rows remain the
// only writable data, including while hidden by the compact presentation.
export function candidateList({form,rows,addButton,initiallyCompact=false,newTimes=false}) {
  const toolbar=document.createElement("div");
  toolbar.className="candidate-actions";
  addButton.before(toolbar);toolbar.append(addButton);
  const batch=document.createElement("button");
  batch.type="button";batch.className="btn quiet small candidate-batch-trigger";
  batch.innerHTML=ic("calendar",16)+esc(t(" 批量添加"," Add multiple dates"));
  toolbar.append(batch);
  const feedback=document.createElement("div");
  feedback.className="candidate-batch-feedback";feedback.hidden=true;
  feedback.innerHTML='<p role="status"></p><button type="button" class="btn quiet small">'+esc(t("撤销","Undo"))+"</button>";
  toolbar.after(feedback);
  const summary=document.createElement("div");
  summary.className="candidate-compact";
  summary.hidden=true;
  summary.innerHTML='<div class="candidate-compact-heading"><strong></strong><button type="button" class="btn quiet small candidate-list-toggle" aria-expanded="true"></button></div>'+
    '<div class="candidate-compact-days" hidden></div>';
  rows.before(summary);
  if(!rows.id)rows.id="candidate-input-rows";
  const toggle=$(".candidate-list-toggle",summary),title=$("strong",summary),days=$(".candidate-compact-days",summary);
  toggle.setAttribute("aria-controls",rows.id);
  const notify=$("p",feedback),undoButton=$("button",feedback);
  const rowList=()=>[...rows.children];
  let collapsed=false,undo=null;
  function nativeReady(){
    return rowList().length>=compactMinimum && rowList().every(row=>{
      const {date,time}=values(row);
      return !!date&&!!time&&$$("input",row).every(input=>input.validity.valid);
    });
  }
  function render(){
    const list=rowList(),grouped=new Map();
    for(const [index,row] of list.entries()){
      const {date,time}=values(row);
      if(!date || !time)continue;
      if(!grouped.has(date))grouped.set(date,[]);
      grouped.get(date).push({index,time,conflict:!!$(".candidate-calendar-conflict",row)});
    }
    summary.hidden=list.length<compactMinimum;
    if(summary.hidden||!nativeReady())collapsed=false;
    rows.hidden=collapsed;
    rows.dataset.candidateCompact=String(collapsed);
    toggle.textContent=collapsed?t("编辑全部","Edit all times"):t("收起时段","Show summary");
    toggle.setAttribute("aria-expanded",String(!collapsed));
    title.textContent=t(list.length+(newTimes?" 个新增时段 · ":" 个时段 · ")+grouped.size+" 天",
      list.length+(newTimes?" new candidate times · ":" candidate times · ")+grouped.size+" "+(grouped.size===1?"day":"days"));
    days.hidden=!collapsed;
    if(!collapsed)return;
    const sorted=[...grouped.entries()].sort(([a],[b])=>a.localeCompare(b));
    const previousFocus=days.contains(document.activeElement)?document.activeElement.dataset.index:null;
    const years=new Set(sorted.map(([date])=>date.slice(0,4)));
    let lastYear="";
    days.innerHTML=sorted.map(([date,items])=>{
      const year=date.slice(0,4);
      const yearLabel=year!==lastYear&&(years.size>1||year!==String(new Date().getFullYear()))
        ?'<p class="candidate-compact-year">'+year+'</p>':"";
      lastYear=year;
      const conflicts=items.filter(item=>item.conflict).length;
      const times=items.map(item=>item.time).sort().join(" · ");
      const target=items.find(item=>item.conflict)||items[0];
      return yearLabel+'<button type="button" class="candidate-compact-day" data-index="'+target.index+'" aria-label="'+
        esc(t("编辑 "+fullDate(date)+" "+times,"Edit "+fullDate(date)+", "+times)+(conflicts?t("，"+conflicts+" 个日历冲突",", "+conflicts+" calendar "+(conflicts===1?"conflict":"conflicts")):""))+
        '"><strong>'+esc(labelDate(date))+'</strong><span class="candidate-compact-times">'+esc(times)+
        (conflicts?'<small>'+esc(t(conflicts+" 个日历冲突",conflicts+" calendar "+(conflicts===1?"conflict":"conflicts")))+'</small>':"")+
        '</span>'+ic("right",14)+"</button>";
    }).join("");
    $$("[data-index]",days).forEach(button=>button.onclick=()=>{
      if(form.dataset.busy)return;
      const row=rowList()[Number(button.dataset.index)];
      expand();
      focusVisible($("input",row));
    });
    if(previousFocus!=null)$('[data-index="'+previousFocus+'"]',days)?.focus({preventScroll:true});
  }
  function expand(){
    if(!collapsed)return;
    collapsed=false;render();
  }
  function collapse(){
    if(!nativeReady())return false;
    collapsed=true;render();return true;
  }
  toggle.onclick=()=>{
    if(form.dataset.busy)return;
    if(collapsed){
      expand();focusVisible($("input",rowList()[0])||toggle);
    }else if(!collapse()){
      const invalid=rowList().flatMap(row=>$$("input",row)).find(input=>!input.value||!input.validity.valid);
      if(invalid)focusVisible(invalid);
    }else focusVisible(toggle);
  };
  form.addEventListener("invalid",event=>{
    if(rows.contains(event.target))expand();
  },true);
  const observer=new MutationObserver(()=>{if(rows.isConnected)render();else observer.disconnect();});
  observer.observe(rows,{childList:true,subtree:true});
  for(const type of ["input","change"])form.addEventListener(type,event=>{if(rows.contains(event.target))render();});
  function clearUndo(){
    undo=null;feedback.hidden=true;
  }
  undoButton.onclick=()=>{
    if(form.dataset.busy)return;
    const action=undo;
    clearUndo();
    action?.();
    render();
    if(collapsed)focusVisible(toggle);else focusVisible($("input",rowList()[0])||batch);
  };
  if(initiallyCompact)collapse();else render();
  return {
    batch,render,expand,collapse,clearUndo,
    isCollapsed:()=>collapsed,
    reveal(row,field){expand();if(field)focusVisible(field);else if(row)focusVisible($("input",row));},
    afterBatch({message,restore,firstNew,preferCompact=true}){
      undo=restore;notify.textContent=message;feedback.hidden=false;
      if(preferCompact&&collapse())focusVisible(toggle);
      else {render();focusVisible(firstNew?$("input",firstNew):batch);}
    },
    restoreMode(value){if(value)collapse();else expand();render();},
  };
}

let retries=0;
// The optional batch module loads only after an explicit request. A failed
// load never makes the ordinary native candidate input unavailable.
export function bindCandidateBatch(trigger,options){
  trigger.onclick=async()=>{
    const config=typeof options==="function"?options():options;
    if(!config.valid()||!viewDialogReady(trigger))return;
    const hadFocus=document.activeElement===trigger;
    let timeout,failed=false;
    trigger.disabled=true;trigger.setAttribute("aria-busy","true");
    try{
      const imported=retries?import("./candidate-batch.js?retry="+retries):import("./candidate-batch.js");
      const module=await Promise.race([imported,new Promise(resolve=>{timeout=setTimeout(()=>resolve(null),3000);})]);
      if(!module)throw Error();
      if(config.valid()&&viewDialogReady(trigger))module.openCandidateBatch({...config,trigger});
    }catch{
      failed=true;retries++;
      if(config.valid()&&viewDialogReady(trigger))toast(t("暂时无法打开批量添加，请重试。","Could not open multiple dates. Try again."));
    }finally{
      clearTimeout(timeout);
      if(trigger.isConnected){
        trigger.disabled=false;trigger.removeAttribute("aria-busy");
        if(failed&&hadFocus&&config.valid()&&viewDialogReady(trigger)&&[document.body,trigger].includes(document.activeElement))focusVisible(trigger);
      }
    }
  };
}
export function candidateRowValues(rows){return [...rows.children].map(values);}
export function candidateInstant(row,zone){
  const {date,time}=values(row);
  if(!date||!time)return null;
  try{return wallToISO(date,time,zone);}catch{return null;}
}

import { zonedFormatter } from "./iana-clock.js";
import { $, $$, esc, dt, localDate, ic, visitorDownload, saveFileBlob } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";
import { finalizedSessions, filterSeriesCalendar } from "./series-calendar.js";

const clockOptions={hour:"2-digit",minute:"2-digit",hourCycle:"h23"};
const dateOptions={year:"numeric",month:"short",day:"numeric",weekday:"short"};
const offsetFormats=new Map();
function utcOffset(value,zone){
  if(!offsetFormats.has(zone)){
    if(offsetFormats.size>=32)offsetFormats.delete(offsetFormats.keys().next().value);
    offsetFormats.set(zone,zonedFormatter("en-US",{timeZone:zone,hour:"numeric",timeZoneName:"shortOffset"}));
  }
  return offsetFormats.get(zone).formatToParts(new Date(value)).find(p=>p.type==="timeZoneName")?.value||zone;
}
const labels=()=>({yes:t("可以","Yes"),maybe:t("待定","Maybe"),no:t("不方便","No")});
const selectedLabel=n=>t("下载所选 · "+n+" 场","Download selected · "+n);
export function sessionTime(slot,duration,zone){
  const start=slot.start,end=new Date(Date.parse(start)+duration*60000),day=dt(start,zone,dateOptions);
  const startOffset=utcOffset(start,zone),endOffset=utcOffset(end,zone);
  const clockStart=dt(start,zone,clockOptions),clockEnd=dt(end,zone,clockOptions);
  const sameDay=localDate(start,zone)===localDate(end,zone);
  const endTime=(sameDay?"":dt(end,zone,dateOptions)+" ")+clockEnd;
  return {day,time:startOffset===endOffset?clockStart+"–"+endTime+" · "+endOffset:
    clockStart+" "+startOffset+" – "+endTime+" "+endOffset};
}
export function seriesScheduleText(event,url){
  const slots=finalizedSessions(event);
  const lines=[event.title,t("确定安排：","Confirmed sessions:"),
    ...slots.map((slot,index)=>{
      const {day,time}=sessionTime(slot,event.duration,event.timezone);
      return (index+1)+". "+day+" · "+time;
    }),t("参考时区：","Time zone: ")+event.timezone];
  if(event.location)lines.push(t("地点：","Location: ")+event.location);
  lines.push(url);
  return lines.join("\n");
}

export function createSeriesCalendarExport({getView,valid,path,refresh}){
  const download=visitorDownload(valid);
  let key="",selection=new Set(),task=null,notice="",stale=false,element=null;
  function context(){
    const {event,mine,account}=getView(),slots=finalizedSessions(event);
    // The choice stays only in this view. Changes to the confirmation or
    // current browser/response reset it, never carry a private choice to a
    // different account or substitute newly scheduled slots.
    const next=JSON.stringify([account,event.id,event.status,event.title,event.description,event.location,event.duration,
      slots.map(s=>[s.id,s.start]),mine?.id||null,slots.map(s=>mine?.choices?.[s.id]||null)]);
    if(next!==key){key=next;selection.clear();task=null;notice="";stale=false;}
    return {event,mine,slots,key};
  }
  function choicesFor(slot,index,zone){
    const {event,mine}=context(),choice=mine?.choices?.[slot.id],label=labels()[choice]||t("未回应","No response");
    const {day,time}=sessionTime(slot,event.duration,zone);
    return '<label class="series-calendar-choice"><input type="checkbox" data-series-calendar-session="'+esc(slot.id)+'" '+
      (selection.has(slot.id)?"checked ":"")+(task||stale?"disabled ":"")+
      '><span><span class="sr">'+esc(t("选择第 "+(index+1)+" 场加入日历：","Select session "+(index+1)+" for calendar: "))+'</span><strong>'+
      esc(day)+'</strong><span class="series-calendar-time">'+esc(time)+'</span>'+
      (mine?'<small>'+esc(t("我的回应：","My response: ")+label)+"</small>":"")+
      "</span></label>";
  }
  function message(){
    const {slots}=context();
    if(notice==="changed")return t("确定的安排已变更，请刷新后重新选择。","The confirmed schedule changed. Refresh before selecting again.");
    if(notice==="error")return t("暂时未能下载日历，请重试。你的场次选择已保留。","Could not download the calendar. Your selections are kept; try again.");
    if(notice==="refresh-error")return t("暂时无法刷新安排，请重试。","Could not refresh the schedule. Try again.");
    if(notice==="success")return t("已生成所选日历文件。","Selected calendar file is ready.");
    if(notice==="refreshing")return t("正在刷新安排…","Refreshing schedule…");
    if(task)return t("正在准备所选日历…","Preparing selected calendar…");
    return t("已选 "+selection.size+" / "+slots.length+" 场",selection.size+" of "+slots.length+" selected");
  }
  function tools(){
    const {slots,mine}=context();
    if(!slots.length)return "";
    const choices=slots.filter(x=>mine?.choices?.[x.id]==="yes");
    return '<div class="series-calendar-tools" role="group" aria-label="'+esc(t("加入日历","Add to calendar"))+'"><div class="actions series-calendar-shortcuts">'+
      '<button class="btn quiet small" type="button" id="series-calendar-all">'+esc(selection.size===slots.length?t("清除选择","Clear selection"):t("全选场次","Select all"))+'</button>'+
      (choices.length?'<button class="btn quiet small" id="series-calendar-yes" type="button">'+esc(t("选择我可以的 · "+choices.length+" 场","Use my Yes times · "+choices.length))+'</button>':"")+
      '</div><div class="actions series-calendar-actions"><button class="btn primary" type="button" id="series-calendar-download" '+(!selection.size||task||stale?"disabled":"")+'>'+
      ic("save")+esc(" "+selectedLabel(selection.size))+'</button>'+
      '<a class="btn quiet" id="series-calendar-download-all" href="'+esc(path)+'" download>'+esc(t("下载全部 "+slots.length+" 场","Download all "+slots.length))+'</a>'+
      '</div><p id="series-calendar-status" class="hint" role="status" aria-atomic="true">'+esc(message())+'</p>'+
      '<button class="btn quiet small" id="series-calendar-refresh" type="button" '+(!stale?"hidden ":"")+(task?"disabled":"")+'>'+esc(t("刷新安排","Refresh schedule"))+'</button>'+
      '<p class="hint series-calendar-snapshot">'+esc(t("日历文件记录当前确定的时间，安排有变更时可重新下载。","Calendar files contain the confirmed times as they are now. Download again when the plan changes."))+'</p></div>';
  }
  function update(){
    if(!element?.isConnected)return;
    const {slots}=context();
    const running=!!task,blocked=running||stale;
    $$("[data-series-calendar-session]",element).forEach(input=>{input.checked=selection.has(input.dataset.seriesCalendarSession);input.disabled=blocked;});
    const all=$("#series-calendar-all",element),yes=$("#series-calendar-yes",element),button=$("#series-calendar-download",element),retry=$("#series-calendar-refresh",element);
    if(!all||!button||!retry)return;
    all.textContent=selection.size===slots.length?t("清除选择","Clear selection"):t("全选场次","Select all");
    all.disabled=blocked;if(yes)yes.disabled=blocked;
    button.disabled=blocked||!selection.size;
    button.innerHTML=ic("save")+esc(" "+(running?t("准备中…","Preparing…"):selectedLabel(selection.size)));
    retry.hidden=!stale;retry.disabled=running;
    const status=$("#series-calendar-status",element),text=message();
    if(status.textContent!==text)status.textContent=text;
  }
  function bind(container){
    element=container;
    if(!element||!$("#series-calendar-download",element))return;
    const {slots,mine}=context();
    for(const input of $$("[data-series-calendar-session]",element)){
      input.onchange=()=>{
        if(task||stale||!valid()){update();return;}
        if(input.checked)selection.add(input.dataset.seriesCalendarSession);else selection.delete(input.dataset.seriesCalendarSession);
        notice="";update();
      };
    }
    $("#series-calendar-all",element).onclick=()=>{
      if(task||stale||!valid())return;
      if(selection.size===slots.length)selection.clear();else selection=new Set(slots.map(x=>x.id));
      notice="";update();
    };
    const yes=$("#series-calendar-yes",element);
    if(yes)yes.onclick=()=>{
      if(task||stale||!valid())return;
      selection=new Set(slots.filter(x=>mine?.choices?.[x.id]==="yes").map(x=>x.id));
      notice="";update();
    };
    const button=$("#series-calendar-download",element);
    button.onclick=async()=>{
      const start=context();if(task||stale||!valid()||!selection.size)return;
      const chosen=[...selection],request={key:start.key},event=structuredClone(start.event);
      const focused=document.activeElement===button;
      const active=()=>valid()&&context().key===request.key&&task===request;
      task=request;notice="";update();
      try{
        // The response is the same full public file for every reader. A
        // selection or ballot identifier is never sent in the network request.
        const blob=await download(path),text=await blob.text();
        if(!active())return;
        const filtered=filterSeriesCalendar(text,event,chosen);
        if(!active())return;
        saveFileBlob(new Blob([filtered],{type:"text/calendar;charset=utf-8"}),"rendeloom-sessions.ics");
        notice="success";
      }catch(error){
        if(!active())return;
        stale=error.code==="calendar_changed"||[404,409].includes(error.status);
        notice=stale?"changed":"error";
      }finally{
        if(active()){
          task=null;update();
          if(focused&&(document.activeElement===button||document.activeElement===document.body))
            focusVisible($(stale?"#series-calendar-refresh":"#series-calendar-download",element),{block:"nearest",blockMargin:8});
        }
      }
    };
    $("#series-calendar-refresh",element).onclick=async()=>{
      if(!valid()||task)return;
      const request={key:context().key};task=request;notice="refreshing";update();
      try{
        await refresh();
        if(!valid())return;
        // An unchanged confirmation can also be refreshed after a malformed
        // or stale file. In either case require a fresh explicit selection.
        if(task===request){task=null;selection.clear();notice="";stale=false;update();}
        focusVisible($("#series-results-heading")||$("#series-response-heading")||$("main"),{block:"nearest",blockMargin:8});
      }catch(error){
        if(valid()&&task===request){task=null;notice="refresh-error";stale=true;update();focusVisible($("#series-calendar-refresh",element),{block:"nearest",blockMargin:8});}
      }
    };
    update();
  }
  return {choicesFor,tools,bind,sync:context};
}

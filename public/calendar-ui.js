import {
  $, $$, put, accountApi, accountDownload, saveFileBlob, ic, esc, kicker, linkButton, TZ, zones, localDate, clock,
  dt, toast, copy, confirmAction,
} from "./ui.js";
import { offsetAt } from "./iana-clock.js";
import { t, locale } from "./i18n.js";
import { reveal } from "./motion.js";
import { bindCompactDisclosure, compactDisclosureOpen, rememberCompactDisclosure, focusVisible } from "./mobile-flow.js";

const weekdays=()=>t(["周一","周二","周三","周四","周五","周六","周日"],["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]);
const labels=()=>({poll:t("多人邀约","Group poll"),series:t("系列场次","Series session"),booking:t("个人预约","Appointment"),busy:t("私人忙时","Private busy")});
const monthOf=s=>s.slice(0,7);
const addMonth=(y,m,d)=>new Date(Date.UTC(y,m-1+d,1)).toISOString().slice(0,7);
function plusDay(s,n){const d=new Date(s+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
// A full month query uses the first day of the following month as its exclusive end.
const firstDay="1000-01-01",lastDay="9998-11-30";
const inCalendarRange=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&date>=firstDay&&date<=lastDay;
function keyboardDay(date,key,shift){
 const weekday=(new Date(date+"T12:00:00Z").getUTCDay()+6)%7;
 const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-weekday,End:6-weekday};
 if(Object.hasOwn(delta,key))return plusDay(date,delta[key]);
 if(key!=="PageUp"&&key!=="PageDown")return null;
 const [y,m,d]=date.split("-").map(Number),offset=(key==="PageUp"?-1:1)*(shift?12:1),last=new Date(Date.UTC(y,m+offset,0));
 last.setUTCDate(Math.min(last.getUTCDate(),d));return last.toISOString().slice(0,10);
}
const countLabel=n=>n+t(" 项日程",n===1?" event":" events");

/** Index exact server-supplied local-day UTC intervals, once per loaded range. */
export function indexCalendarDays(events,dateRanges){
  const index=new Map(),ranges=[];
  for(const day of dateRanges||[]){
    if(!index.has(day.date))index.set(day.date,[]);
    for(const r of day.ranges||[]){const start=Date.parse(r.start),end=Date.parse(r.end);if(Number.isFinite(start)&&Number.isFinite(end)&&start<end)ranges.push({date:day.date,start,end});}
  }
  ranges.sort((a,b)=>a.start-b.start||a.end-b.end||a.date.localeCompare(b.date));
  const ordered=events.map((e,i)=>({e,i,start:Date.parse(e.start),end:Date.parse(e.end)}))
    .filter(x=>Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.start<x.end)
    .sort((a,b)=>a.start-b.start||String(a.e.id??"").localeCompare(String(b.e.id??""))||a.i-b.i);
  const active=new Set(),seen=new Map();let next=0;
  for(const r of ranges){
    while(next<ordered.length&&ordered[next].start<r.end)active.add(ordered[next++]);
    if(!seen.has(r.date))seen.set(r.date,new Set());
    const ids=seen.get(r.date),bucket=index.get(r.date);
    for(const x of active){
      if(x.end<=r.start){active.delete(x);continue;}
      if(x.start>=r.end||ids.has(x.e.id??x.i))continue;
      ids.add(x.e.id??x.i);bucket.push(x);
    }
  }
  for(const [name,items] of index)index.set(name,items.sort((a,b)=>a.start-b.start||String(a.e.id??"").localeCompare(String(b.e.id??""))||a.i-b.i).map(x=>x.e));
  return index;
}
// The selected day's intervals come from the calendar service. Midnight is
// exclusive; a civil day need not contain 24 hours (or one continuous span).
function agendaClock(zone) {
  // Nearby offset candidates are shared by every row on the same UTC day.
  // Two separate events entirely inside the two copies of a repeated hour
  // need an offset even if neither event crosses the transition itself.
  const days=new Map(), day=86400000;
  return value => {
    const ms=Date.parse(value), noon=Math.floor(ms/day)*day+day/2;
    if(!days.has(noon)) days.set(noon,new Set([-2,-1,0,1,2].map(d=>offsetAt(noon+d*day,zone))));
    const offset=offsetAt(ms,zone), repeated=[...days.get(noon)].some(other=>
      other!==offset && offsetAt(ms+offset-other,zone)===other);
    return {offset, repeated};
  };
}
const offsetText=ms=>{
  const s=Math.abs(ms)/1000,h=Math.floor(s/3600),m=Math.floor(s%3600/60),r=s%60;
  return "UTC"+(ms<0?"−":"+")+h+(m||r?":"+String(m).padStart(2,"0"):"")+(r?":"+String(r).padStart(2,"0"):"");
};
export function agendaInterval(event, dayRanges, zone, describeClock=agendaClock(zone)) {
  const {start, end} = event, a = Date.parse(start), b = Date.parse(end);
  const inside = value => dayRanges.some(([lo, hi]) => lo <= value && value < hi);
  const full = dayRanges.length > 0 && dayRanges.every(([lo, hi]) => a <= lo && hi <= b);
  const startsHere = inside(a), endsHere = inside(b);
  const left=describeClock(start), right=describeClock(end);
  const offsets=left.offset!==right.offset || left.repeated || right.repeated;
  const clockOptions = {hour:"2-digit", minute:"2-digit", hourCycle:"h23"};
  const stamp = (value, label) => '<time datetime="'+esc(value)+'">'+esc(label)+'</time>';
  const clockStamp=(value,offset)=>'<time datetime="'+esc(value)+'">'+esc(clock(value,zone))+
    (offsets?' <span class="calendar-event-offset">'+esc(offsetText(offset))+'</span>':'')+'</time>';
  const startTime=clockStamp(start,left.offset), endTime=clockStamp(end,right.offset);
  if (!full && startsHere && endsHere) {
    return {rail:'<span class="sr">'+t("开始：","Starts: ")+'</span>'+startTime+
      '<small><span class="sr">'+t("结束：","Ends: ")+'</span>'+endTime+'</small>', detail:""};
  }
  const firstDate = localDate(start,zone), lastDate = localDate(end,zone);
  const dateOptions = {month:"short",day:"numeric",...clockOptions,
    ...(firstDate.slice(0,4)!==lastDate.slice(0,4)?{year:"numeric"}:{}),
    ...(offsets?{timeZoneName:"shortOffset"}:{})};
  const word = full ? t("覆盖全天","Full day") : startsHere ? t("开始","Starts") :
    endsHere ? t("结束","Ends") : t("跨日","Multi-day");
  const rail = (full || (!startsHere && !endsHere)) ? '<span class="calendar-span-word">'+word+'</span>' :
    '<span class="calendar-span-caption">'+word+'</span>'+(startsHere?startTime:endTime);
  const detail = '<span class="calendar-event-span"><span class="sr">'+t("完整时段：","Full interval: ")+
    '</span>'+stamp(start,dt(start,zone,dateOptions))+'<span aria-hidden="true"> – </span>'+
    '<span class="sr">'+t(" 至 "," to ")+'</span>'+stamp(end,dt(end,zone,dateOptions))+'</span>';
  return {rail,detail};
}

function calendarRequest(snapshot,dayOnly=false){
 const [year,m]=snapshot.month.split("-").map(Number);
 return {from:dayOnly?snapshot.selected:snapshot.month+"-01",to:dayOnly?plusDay(snapshot.selected,1):addMonth(year,m,1)+"-01",timezone:snapshot.zone,lang:locale()==="en"?"en":"zh"};
}
async function fetchCalendar(api,snapshot,preferDay=false){
 let query=new URLSearchParams(calendarRequest(snapshot,preferDay)).toString(),data,dayOnly=preferDay;
 try{data=await api("/api/calendar?"+query);}
 catch(e){if(e.status!==413||preferDay)throw e;dayOnly=true;query=new URLSearchParams(calendarRequest(snapshot,true)).toString();data=await api("/api/calendar?"+query);}
 if(!Array.isArray(data.events)||!Array.isArray(data.dateRanges))throw Error(t("日历数据格式不完整，请刷新后查看。","Calendar data is incomplete. Refresh to try again."));
 const boundaries=new Map(data.dateRanges.map(day=>[day.date,(day.ranges||[]).map(r=>[Date.parse(r.start),Date.parse(r.end)])]));
 return {events:data.events,index:indexCalendarDays(data.events,data.dateRanges),boundaries,dayOnly,url:query};
}
const subscriptionEndpoint="/api/calendar/subscription";
const defaultDraft=()=>({mode:"busy",horizonDays:90,locale:locale()});
const fromSubscription=s=>s?{mode:s.mode,horizonDays:s.horizonDays,locale:s.locale}:defaultDraft();
const feedPath=p=>typeof p==="string"&&/^\/feed\/[a-f0-9]{64}\.ics$/.test(p);
function subscriptionPanel({subscription,draft,raw,error,loading,loaded,disclosure}){
 const active=!!subscription,title=t("订阅日历","Calendar subscription"),
   status=!loaded?t("读取中","Loading"):error?t("需要重新读取","Retry needed"):active?t("已启用","Enabled"):t("未启用","Not enabled");
 const badge='<span class="pill '+(loaded&&!error&&active?"done":"")+'">'+esc(status)+'</span>';
 const open=compactDisclosureOpen(disclosure)?" open":"";
 const start='<details class="panel booking-editor calendar-subscription compact-disclosure" id="calendar-subscription"'+open+'><summary><span class="disclosure-title">'+title+'</span>'+badge+'</summary><div class="compact-disclosure-body subscription-body">';
 const end='</div></details>';
 if(!loaded)return start+'<h2 id="subscription-title">'+title+'</h2><p class="hint" role="status">'+t("正在读取订阅设置…","Loading subscription settings…")+'</p>'+end;
 if(error)return start+'<h2 id="subscription-title">'+title+'</h2><p class="notice">'+esc(error)+'</p><button type="button" class="btn quiet" id="reload-subscription" '+(loading?"disabled":"")+'>'+t("重新读取","Retry")+'</button>'+end;
 return start+'<div class="panel-heading"><div><h2 id="subscription-title">'+title+
 '</h2><p class="subscription-intro">'+t("把只读地址添加到你使用的外部日历应用。更新频率由该应用决定。","Add a read-only URL to your external calendar app. That app controls its refresh schedule.")+
 '</p></div>'+badge+'</div>'+
 '<p class="hint">'+t("任何持有地址的人都能读取所选范围。出于隐私，地址仅在创建或轮换时展示，请妥善保存。","Anyone with the URL can read the selected range. For privacy, the URL is shown only when created or rotated. Keep it private.")+'</p>'+
 '<form id="subscription-form"><div class="booking-field-grid"><label>'+t("显示内容","Visible information")+'<select name="mode" '+(loading?"disabled":"")+'><option value="busy" '+(draft.mode==="busy"?"selected":"")+'>'+
 t("仅忙闲（推荐）","Busy only (recommended)")+'</option><option value="details" '+(draft.mode==="details"?"selected":"")+'>'+t("标题和地点","Title and location")+'</option></select></label>'+
 '<label>'+t("未来范围","Future horizon")+'<select name="horizonDays" '+(loading?"disabled":"")+'>'+[30,90,180].map(n=>'<option value="'+n+'" '+(draft.horizonDays===n?"selected":"")+'>'+n+t(" 天"," days")+'</option>').join("")+'</select></label>'+
 '<label>'+t("日历语言","Feed language")+'<select name="locale" '+(loading?"disabled":"")+'><option value="zh-CN" '+(draft.locale==="zh-CN"?"selected":"")+'>中文</option><option value="en" '+(draft.locale==="en"?"selected":"")+'>English</option></select></label></div>'+
 '<p class="hint">'+t("包含过去 7 天及所选未来范围。即使允许标题和地点，也不会包含联系人、备注、私人忙时名称或管理链接。","Includes the last 7 days and the selected future range. Even in title-and-location mode, contacts, notes, private busy labels and management links are excluded.")+'</p>'+
 '<div class="actions"><button type="submit" class="btn primary" '+(loading?"disabled":"")+'>'+ic("link",16)+" "+(active?t("轮换订阅链接","Rotate subscription URL"):t("创建订阅链接","Create subscription URL"))+'</button>'+
 (active?'<button type="button" class="btn danger-btn" id="revoke-subscription" '+(loading?"disabled":"")+'>'+t("撤销订阅","Revoke subscription")+'</button>':"")+'</div></form>'+
 (active?'<p class="hint">'+t("轮换会使旧地址失效；请在外部日历应用中改用新地址。","Rotating invalidates the previous URL; replace it in your external calendar app.")+'</p>':"")+
 (raw?'<div class="soft-card"><h3>'+t("你的新订阅地址","Your new subscription URL")+'</h3><label>'+t("私密订阅地址","Private subscription URL")+'<input id="subscription-url" readonly value="'+esc(raw)+'"></label>'+
 '<div class="actions"><button type="button" class="btn quiet" id="copy-subscription">'+ic("link",16)+" "+t("复制地址","Copy URL")+'</button></div><p class="hint">'+t("外部日历应用需要能够访问当前网站的地址。","Your external calendar app must be able to reach this site.")+'</p></div>':"")+
 end;
}
export async function renderCalendar(valid=()=>true){
 const api=accountApi(valid),download=accountDownload(valid);
 let downloading=false;
 const initialZone=TZ,initialDay=localDate(Date.now(),initialZone);
 let state={month:monthOf(initialDay),selected:initialDay,zone:initialZone,index:new Map(),url:"",dayOnly:false},serial=0,navBusy=false,limit=100;
 let dateOpen=false,dateDraft=initialDay;
 let subscription=null,subDraft=defaultDraft(),raw=null,subError="",subBusy=false,subLoaded=false;
 const actionDisclosure={compactOpen:false}, subscriptionDisclosure={compactOpen:false};
 const subscribed=api(subscriptionEndpoint).then(value=>({value}),reason=>({reason}));
 const initial=await fetchCalendar(api,state);
 if(!valid())return;
 state={...state,...initial};
 const controlsBusy=busy=>{
   if(!valid())return;
   const panel=$(".calendar-panel");if(!panel)return;
   if(busy)panel.setAttribute("aria-busy","true");else panel.removeAttribute("aria-busy");
   $$("#cal-prev,#cal-next,#cal-today,#cal-zone,#cal-date-toggle,#cal-specific-date,#cal-date-form button,#calendar-agenda-jump,[data-day]",panel).forEach(x=>x.disabled=busy||x.hasAttribute("data-unavailable"));
 };
 async function navigate(month,selected,focus,zone=state.zone){
   if(navBusy||!valid())return;
   const previous=document.activeElement,restore=previous?.closest("#cal-date-form")?"#cal-specific-date":previous?.dataset?.day?'[data-day="'+previous.dataset.day+'"]':previous?.id?"#"+previous.id:null;
   navBusy=true;controlsBusy(true);const generation=++serial,snapshot={month,selected,zone};
   try{
     const result=await fetchCalendar(api,snapshot,state.dayOnly&&month===state.month&&zone===state.zone);
     if(!valid()||generation!==serial)return;
     state={...snapshot,...result};dateOpen=false;dateDraft=selected;limit=100;navBusy=false;draw();focusVisible($(focus));
     const marks=$(".calendar-selected .calendar-marks");if(marks?.childElementCount)reveal(marks,{kind:"selection"});
   }catch(e){
     if(!valid()||generation!==serial)return;
     navBusy=false;controlsBusy(false);const select=$("#cal-zone");if(select)select.value=state.zone;
     if(restore)$(restore)?.focus({preventScroll:true});toast(e.message);
   }
 }
 async function refreshSubscription(){
   const result=await api(subscriptionEndpoint);if(!valid())return;
   subscription=result.subscription;subDraft=fromSubscription(subscription);subError="";
 }
 async function updateSubscription(value,revoke=false){
   if(subBusy||!valid())return;
   subBusy=true;raw=null;draw({openSubscription:true});
   try{
     if(revoke){
       await api(subscriptionEndpoint,"DELETE",{revision:subscription.revision});
       if(!valid())return;subscription=null;subDraft=defaultDraft();
     }else{
       const result=await api(subscriptionEndpoint,subscription?"PUT":"POST",{...value,...(subscription?{revision:subscription.revision}:{})});
       if(!valid())return;
       if(!feedPath(result.path))throw Error(t("没有收到完整链接，请重新轮换。","An incomplete URL was returned. Rotate again."));
       // A generated feed URL is a long-lived capability. Confirm the live
       // account before displaying it, even if the original write succeeded.
       await api.verify();
       if(!valid())return;
       subscription=result.subscription;subDraft=fromSubscription(subscription);
       raw=location.origin+result.path;
     }
     subBusy=false;draw({openSubscription:true});
     const target=raw?$("#subscription-url"):($("#calendar-subscription > summary")?.getClientRects().length?$("#calendar-subscription > summary"):$("#subscription-title"));
     if(target)focusVisible(target);
     if(raw)reveal($("#copy-subscription .ico"),{kind:"confirmation"});
     toast(revoke?t("订阅已撤销","Subscription revoked"):t("订阅链接已创建","Subscription URL created"));
   }catch(e){
     if(!valid())return;
     // A lost response may have committed a token; do not display an older URL.
     try{await refreshSubscription();}catch{}
     if(!valid())return;subBusy=false;draw({openSubscription:true});
     const message=$("#calendar-subscription .notice");
     if(message)focusVisible(message);
     toast(e.message);
   }
 }
 const subscriptionMarkup=()=>subscriptionPanel({subscription,draft:subDraft,raw,error:subError,loading:subBusy,loaded:subLoaded,disclosure:subscriptionDisclosure});
 const bindSubscriptionDisclosure=()=>bindCompactDisclosure($("#calendar-subscription"),subscriptionDisclosure,{motionSelector:".subscription-intro,.subscription-body > p.hint:first-of-type"});
 function bindSubscription(){
   const retry=$("#reload-subscription");
   if(retry)retry.onclick=async()=>{if(subBusy||!valid())return;subBusy=true;draw();try{await refreshSubscription();}catch(e){if(valid())subError=e.message;}if(valid()){subBusy=false;draw();}};
   const f=$("#subscription-form");
   if(f){
     const remember=()=>{const fd=new FormData(f);subDraft={mode:fd.get("mode"),horizonDays:Number(fd.get("horizonDays")),locale:fd.get("locale")};};
     f.addEventListener("change",remember);
     f.addEventListener("submit",async e=>{
       e.preventDefault();if(subBusy||!valid())return;remember();
       const value={...subDraft};
       if(value.mode==="details"&&!await confirmAction(t("启用标题和地点？","Share titles and locations?"),t("持有新链接的人能够看到允许展示的活动标题和地点。","Holders of the new URL can view permitted event titles and locations."),t("继续","Continue")))return;
       if(subscription&&!await confirmAction(t("轮换链接？","Rotate URL?"),t("旧订阅地址将失效，请更新外部日历中的链接。","The previous subscription URL will stop working. Update it in your calendar app."),t("轮换","Rotate")))return;
       if(valid())await updateSubscription(value);
     });
   }
   const revoke=$("#revoke-subscription");
   if(revoke)revoke.onclick=async()=>{if(subBusy||!valid())return;if(await confirmAction(t("撤销订阅？","Revoke subscription?"),t("旧地址将无法再次读取日历，已保存的副本不会自动从外部应用删除。","The old URL will no longer read your calendar. Existing external copies are not automatically erased."),t("撤销订阅","Revoke subscription")))if(valid())await updateSubscription(null,true);};
   const cb=$("#copy-subscription");if(cb)cb.onclick=async()=>{
     const url=raw;if(!url||!valid())return;
     try{
       await api.verify();
       if(valid()&&raw===url)await copy(url);
     }catch(e){if(valid())toast(e.message);}
   };
 }
 async function downloadCalendar(){
   if(downloading||!valid())return;
   const endpoint="/api/calendar.ics?"+state.url;
   downloading=true;
   const action=$("#download-calendar");
   action?.setAttribute("aria-busy","true");action?.setAttribute("aria-disabled","true");
   try{
     const blob=await download(endpoint);
     if(valid())saveFileBlob(blob,"rendeloom-calendar.ics");
   }catch(e){if(valid())toast(e.message);}
   finally{
     downloading=false;
     if(valid()){
       const current=$("#download-calendar");
       current?.removeAttribute("aria-busy");current?.removeAttribute("aria-disabled");
     }
   }
 }
 function draw({openSubscription=false}={}){
   if(!valid())return;
   rememberCompactDisclosure($("#calendar-actions"),actionDisclosure);
   rememberCompactDisclosure($("#calendar-subscription"),subscriptionDisclosure);
   if(openSubscription)subscriptionDisclosure.compactOpen=true;
   const {month,selected,zone,index,dayOnly}=state,q=calendarRequest(state),[year,m]=month.split("-").map(Number),number=Math.round((Date.parse(q.to)-Date.parse(q.from))/86400000),
     before=(new Date(q.from+"T00:00:00Z").getUTCDay()+6)%7,total=Math.ceil((number+before)/7)*7,today=localDate(Date.now(),zone);
   const cells=Array.from({length:total},(_,i)=>plusDay(q.from,i-before)),active=index.get(selected)||[],kinds=labels(),shown=active.slice(0,limit);
   const monthName=new Intl.DateTimeFormat(locale(),{year:"numeric",month:"long",timeZone:"UTC"}).format(new Date(month+"-01T00:00:00Z"));
   const selectedLabel=dt(selected+"T12:00:00Z","UTC",{month:locale()==="en"?"short":"long",day:"numeric",weekday:"short"});
   const monthButton='<button type="button" id="cal-date-toggle" class="calendar-month-toggle" aria-controls="cal-date-form" aria-expanded="'+dateOpen+'" aria-label="'+esc(t("跳转到日期，当前显示","Go to date, showing ")+monthName)+'">'+esc(monthName)+ic("chevronDown",16)+'</button>';
   const jumpForm='<form id="cal-date-form" class="calendar-date-form"'+(dateOpen?"":" hidden")+'><label>'+t("跳转到日期","Go to date")+'<input required id="cal-specific-date" type="date" min="'+firstDay+'" max="'+lastDay+'" value="'+esc(dateDraft)+'"></label><button type="submit" class="btn primary">'+t("前往","Go")+'</button></form>';
   const agendaJump='<button id="calendar-agenda-jump" type="button" class="calendar-agenda-jump" aria-controls="calendar-agenda"><span class="calendar-agenda-copy"><strong><time datetime="'+esc(selected)+'">'+esc(selectedLabel)+'</time></strong><small>'+esc(countLabel(active.length))+'</small></span><span class="calendar-agenda-link">'+t("查看日程","View day")+' '+ic("right",16)+'</span></button>';
   const dayRanges=state.boundaries.get(selected)||[], describeClock=agendaClock(zone);
   const itemHTML=e=>{
     const {rail,detail}=agendaInterval(e,dayRanges,zone,describeClock);
     const body='<span class="calendar-event-date">'+rail+'</span><div class="calendar-event-body"><span class="calendar-event-type"><i class="cal-'+esc(e.kind)+'"></i>'+
       esc(kinds[e.kind]||t("日程","Event"))+'</span><strong>'+esc(e.title)+'</strong>'+detail+(e.location?'<span class="hint">'+esc(e.location)+'</span>':"")+"</div>";
     return e.url?'<a class="calendar-event" href="'+esc(e.url)+'">'+body+ic("right")+"</a>":'<div class="calendar-event">'+body+"</div>";
   };
   const itemsHTML=shown.map(itemHTML).join("");
   put('<section class="wrap page calendar-page"><div class="page-heading"><div>'+kicker(t("个人日程","Personal schedule"))+
     '<h1>'+t("我的日历","My calendar")+'</h1><p>'+t("已确定的邀约、系列场次、个人预约与私人忙时，在同一个日历里。","Confirmed group plans, series sessions, appointments and private busy time in one calendar.")+
     '</p></div><details class="calendar-actions compact-disclosure" id="calendar-actions"'+(compactDisclosureOpen(actionDisclosure)?" open":"")+'><summary><span>'+t("日历操作","Calendar actions")+'</span></summary><div class="actions compact-disclosure-body">'+linkButton("/busy",t("私人忙时","Private busy"),"lock","quiet")+
     '<button class="btn quiet" id="download-calendar" type="button"'+(downloading?' aria-busy="true" aria-disabled="true"':'')+'>'+ic("save")+
     (dayOnly?t(" 下载当天日历"," Download day"):t(" 下载本月日历"," Download month"))+'</button></div></details></div>'+
     '<div class="panel calendar-panel"><div class="calendar-toolbar"><div class="actions"><button id="cal-prev" '+(month===monthOf(firstDay)?'data-unavailable disabled ':'')+'class="icon-btn" aria-label="'+esc(t("上个月","Previous month"))+'">'+ic("back")+'</button><h2>'+monthButton+
     '</h2><button id="cal-next" '+(month===monthOf(lastDay)?'data-unavailable disabled ':'')+'class="icon-btn" aria-label="'+esc(t("下个月","Next month"))+'">'+ic("right")+'</button><button id="cal-today" class="btn quiet small">'+t("今天","Today")+
     '</button></div><label class="calendar-zone"><span class="sr">'+t("日历时区","Calendar time zone")+'</span><select id="cal-zone">'+zones(zone)+'</select></label></div>'+
     jumpForm+agendaJump+'<span id="cal-keys" class="sr">'+t("方向键按天或周浏览，Home 和 End 跳转到周首或周末。Page Up 和 Page Down 按月浏览，配合 Shift 按年浏览。","Use arrows for days or weeks, Home or End for week boundaries, and Page Up or Page Down for months. Hold Shift to move by year.")+'</span><div class="calendar-grid" role="grid" aria-label="'+esc(monthName)+'" aria-describedby="cal-keys"><div class="calendar-weekdays" role="row">'+weekdays().map(d=>'<span role="columnheader">'+esc(d)+'</span>').join("")+'</div><div role="rowgroup">'+
     cells.map((date,i)=>{
       const inner=monthOf(date)===month,known=inner&&index.has(date),items=known?index.get(date):[],count=items.length;
       return (i%7===0?'<div class="calendar-cells" role="row">':'')+'<div role="gridcell" aria-selected="'+(date===selected)+'"><button type="button" tabindex="'+(date===selected?'0':'-1')+'" '+(!inCalendarRange(date)?'data-unavailable disabled ':'')+(date===today?'aria-current="date" ':'')+'class="calendar-cell '+(inner?"":"calendar-out ")+(date===today?"calendar-today ":"")+(date===selected?"calendar-selected":"")+'" data-day="'+date+'" aria-label="'+esc(date+" "+(known?countLabel(count):t("选择日期查看","Select date to view")))+'" aria-pressed="'+(date===selected)+'"><span>'+Number(date.slice(-2))+'</span><div class="calendar-marks">'+
         items.slice(0,2).map(e=>'<i class="cal-'+esc(e.kind)+'"></i>').join("")+(count>2?"<small>+"+(count-2)+"</small>":"")+"</div></button></div>"+(i%7===6?"</div>":"");
     }).join("")+'</div></div>'+
     (dayOnly?'<p class="hint">'+t("本月日程较多，当前按日加载。选择日期查看其全部安排。","This month has many events. Select a date to load that day's complete schedule.")+'</p>':"")+
     '<div class="calendar-key">'+Object.entries(kinds).map(([kind,label])=>'<span><i class="cal-'+kind+'"></i>'+esc(label)+"</span>").join("")+'</div></div>'+
     '<section class="panel calendar-agenda" id="calendar-agenda" aria-labelledby="calendar-agenda-title"><div class="panel-heading"><h2 id="calendar-agenda-title" tabindex="-1"><time datetime="'+esc(selected)+'">'+esc(dt(selected+"T12:00:00Z","UTC",{year:"numeric",month:locale()==="en"?"short":"long",day:"numeric",weekday:"short"}))+'</time></h2><span class="hint agenda-count">'+countLabel(active.length)+'</span></div>'+
     (active.length?'<div class="calendar-events">'+itemsHTML+'</div>'+
       (active.length>limit?'<button class="btn quiet" id="more-calendar">'+t("显示更多日程","Show more events")+'</button>':""):
       '<div class="empty"><h3>'+t("这天没有已定日程","No confirmed events on this day")+'</h3><p>'+t("发起新的邀约、分享预约链接，或为个人安排保留忙时。","Start a group poll, share an appointment link, or reserve private time.")+'</p><div class="actions">'+
       linkButton("/new",t("发起邀约","Create a poll"),"plus","quiet")+linkButton("/appointment-types",t("预约链接","Appointment links"),"link","quiet")+linkButton("/busy",t("添加私人忙时","Add private busy time"),"lock","quiet")+'</div></div>')+
     '</section>'+subscriptionMarkup()+'</section>',t("我的日历","My calendar"));
   bindCompactDisclosure($("#calendar-actions"),actionDisclosure);
   bindSubscriptionDisclosure();
   const jump=$("#calendar-agenda-jump");
   if(jump)jump.onclick=()=>{
     if(navBusy||!valid())return;
     focusVisible($("#calendar-agenda-title"));
     reveal($("#calendar-agenda .agenda-count"),{kind:"step"});
   };
   $("#cal-prev").onclick=()=>{const next=addMonth(year,m,-1);navigate(next,next+"-01","#cal-prev");};
   $("#cal-next").onclick=()=>{const next=addMonth(year,m,1);navigate(next,next+"-01","#cal-next");};
   $("#cal-today").onclick=()=>navigate(monthOf(today),today,"#cal-today");
   $("#cal-zone").onchange=e=>navigate(month,selected,"#cal-zone",e.target.value);
   const toggle=$("#cal-date-toggle"),dateForm=$("#cal-date-form"),dateInput=$("#cal-specific-date");
   function showDate(open){
     dateOpen=open;dateForm.hidden=!open;toggle.setAttribute("aria-expanded",String(open));
     if(open){dateDraft=selected;dateInput.value=selected;dateInput.focus();}
     else toggle.focus();
   }
   toggle.onclick=()=>showDate(!dateOpen);
   dateInput.oninput=()=>{dateDraft=dateInput.value;};
   dateForm.onkeydown=e=>{if(e.key==="Escape"&&!navBusy){e.preventDefault();showDate(false);}};
   const selectDay=date=>{
     if(navBusy||!valid()||!inCalendarRange(date))return;
     const focus='[data-day="'+date+'"]';
     if(monthOf(date)!==month||dayOnly)navigate(monthOf(date),date,focus);
     else{state={...state,selected:date};dateOpen=false;dateDraft=date;limit=100;draw();focusVisible($(focus));
       const marks=$(".calendar-selected .calendar-marks");if(marks?.childElementCount)reveal(marks,{kind:"selection"});}
   };
   dateForm.onsubmit=e=>{e.preventDefault();if(dateForm.reportValidity())selectDay(dateInput.value);};
   $$("[data-day]").forEach(b=>{
     b.onclick=()=>selectDay(b.dataset.day);
     b.onkeydown=e=>{
       if(e.altKey||e.ctrlKey||e.metaKey)return;
       const next=keyboardDay(b.dataset.day,e.key,e.shiftKey);
       if(next!==null){e.preventDefault();selectDay(next);}
     };
   });
   const more=$("#more-calendar");
   if(more)more.onclick=()=>{
     if(navBusy||!valid())return;
     const list=$("#calendar-agenda .calendar-events"), firstNew=list.children.length;
     const added=active.slice(firstNew,firstNew+100);
     list.insertAdjacentHTML("beforeend",added.map(itemHTML).join(""));
     limit=firstNew+added.length;
     if(limit===active.length)more.remove();
     const row=list.children[firstNew];
     if(row){focusVisible(row,{block:"nearest",blockMargin:4});reveal($(".calendar-event-date",row),{kind:"selection"});}
   };
   $("#download-calendar").onclick=downloadCalendar;
   bindSubscription();controlsBusy(navBusy);
 }
 draw();
 subscribed.then(result=>{
   if(!valid())return;
   if(result.value){subscription=result.value.subscription;subDraft=fromSubscription(subscription);}
   else subError=result.reason?.message||t("无法读取订阅设置。","Could not load subscription settings.");
   subLoaded=true;
   const panel=$("#calendar-subscription");
   if(!panel)return;
   // Subscription metadata loads independently; it must not replace the
   // day grid, the agenda a visitor is reading, or an active date field.
   const focused=panel.contains(document.activeElement), activeId=focused?document.activeElement.id:"";
   rememberCompactDisclosure(panel,subscriptionDisclosure);
   panel.outerHTML=subscriptionMarkup();
   bindSubscriptionDisclosure();bindSubscription();
   if(focused){
     const next=(activeId?document.getElementById(activeId):null)||$("#calendar-subscription > summary");
     next?.focus({preventScroll:true});
   }
 });
}

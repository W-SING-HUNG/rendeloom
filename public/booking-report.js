import { $, esc, state, viewDialogReady, saveFileBlob, dt, durationLabel, ic, zoneLabel } from "./ui.js";
import { t, locale } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";

const countKeys=["total","cancelled","completed","ongoing","upcoming","confirmedMs"];
const validCounts=o=>o&&countKeys.every(k=>Number.isSafeInteger(o[k])&&o[k]>=0)&&
  o.total===o.cancelled+o.completed+o.ongoing+o.upcoming;
export function validBookingReport(report,asOf){
  if(!report||report.asOf!==asOf||!Number.isFinite(Date.parse(report.generatedAt))||!validCounts(report.totals))return false;
  if(report.groups===null)return true;
  return Array.isArray(report.groups)&&report.groups.length<=1000&&report.groups.every(g=>
    typeof g?.title==="string"&&g.title.length<=240&&typeof g.archived==="boolean"&&g.total>0&&validCounts(g))&&
    countKeys.every(k=>report.groups.reduce((sum,g)=>sum+g[k],0)===report.totals[k]);
}
const yesNo=v=>v?t("是","Yes"):t("否","No");
const scopeType=(selected,label)=>selected?t("预约类型：","Type: ")+label:t("所有类型","All types");
const number=n=>new Intl.NumberFormat(locale()).format(n);
const minutes=ms=>ms/60000;
const time=ms=>Number.isInteger(minutes(ms))?durationLabel(minutes(ms)):number(minutes(ms))+t(" 分钟"," min");

const TYPE_PAGE_SIZE=5;
export function bookingReportGroupPage(groups,query="",page=0){
  if(!Array.isArray(groups))return {items:[],matching:0,page:0,pages:0};
  const needle=String(query).trim().normalize("NFC").toLowerCase();
  const found=needle?groups.filter(g=>g.title.normalize("NFC").toLowerCase().includes(needle)):groups;
  const pages=Math.ceil(found.length/TYPE_PAGE_SIZE),index=Math.max(0,Math.min(pages-1,Number.isInteger(page)?page:0));
  return {items:found.slice(index*TYPE_PAGE_SIZE,(index+1)*TYPE_PAGE_SIZE),matching:found.length,page:index,pages};
}
const pairs=n=>[
  [t("尚未开始","Upcoming"),n.upcoming],[t("进行中","In progress"),n.ongoing],
  [t("已结束","Completed"),n.completed],[t("已取消","Cancelled"),n.cancelled],
];
const breakdown=n=>pairs(n).map(([label,count])=>'<div><dt>'+esc(label)+'</dt><dd>'+number(count)+'</dd></div>').join("")+
  '<div class="booking-report-duration"><dt>'+t("已确认预约时长","Confirmed booking time")+'</dt><dd>'+esc(time(n.confirmedMs))+'</dd></div>';
const groupRows=items=>items.map(g=>'<li><div class="booking-report-type-title"><h3>'+esc(g.title)+
  (g.archived?' <small>'+esc(t("已归档","Archived"))+'</small>':"")+'</h3><span><strong>'+number(g.total)+'</strong> '+esc(t("条预约",g.total===1?"booking":"bookings"))+
  '</span></div><dl class="booking-report-type-breakdown">'+breakdown(g)+'</dl></li>').join("");

// All spreadsheet text is quoted with doubled quotation marks. The only
// user-controlled text (type titles) has a fixed visible prefix BEFORE the
// title, so even after Excel re-saves the cell it cannot start with a formula.
// Guest identity, notes, search terms and booking links never enter this file.
const csvCell=value=>'"'+String(value).replace(/"/g,'""')+'"';
export function bookingReportCSV(report,scope){
  if(!Array.isArray(report.groups))throw Error("Report type breakdown is unavailable.");
  const header=[
    t("统计生成时间（UTC）","Generated at (UTC)"),t("状态判断时间（UTC）","Status as of (UTC)"),t("状态筛选","Status filter"),
    t("筛选类型","Type filter"),t("开始日期","From date"),t("结束日期（含）","Through date (inclusive)"),
    t("日期时区","Date time zone"),t("已应用来宾搜索","Guest search applied"),
    t("预约类型","Appointment type"),t("已归档","Archived"),t("预约总数","Bookings"),
    t("尚未开始","Upcoming"),t("进行中","In progress"),t("已结束","Completed"),t("已取消","Cancelled"),
    t("已确认预约时长（分钟）","Confirmed booking minutes"),
  ];
  const prefix=[report.generatedAt,new Date(report.asOf).toISOString(),scope.viewLabel,scopeType(scope.typeId,scope.typeLabel),scope.from||"",scope.to||"",scope.zone,
    yesNo(scope.hasSearch)];
  const rows=report.groups.map(g=>[...prefix,t("类型：","Type: ")+g.title,yesNo(g.archived),g.total,g.upcoming,g.ongoing,g.completed,g.cancelled,minutes(g.confirmedMs)]);
  return "\uFEFF"+[header,...rows].map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n";
}
export function openBookingReport({trigger,api,endpoint,guestSearch,scope,valid}){
  if(!valid()||!viewDialogReady(trigger))return;
  const epoch=state.accountEpoch,generation=state.generation,d=document.createElement("dialog");
  d.className="booking-report-dialog";
  d.setAttribute("aria-labelledby","booking-report-title");
  const range=scope.from?scope.from+(scope.from===scope.to?"":" — "+scope.to):t("所有日期","All dates");
  const zoneTitle=scope.zone==="UTC"?"UTC":zoneLabel(scope.zone).split(" · ")[0];
  const scopeHint=scope.from?t("开始日期按 "+zoneTitle+" 筛选（含起止日期）。","Start dates use "+zoneTitle+", inclusive."):
    t("显示时区："+zoneTitle,"Display time zone: "+zoneTitle);
  d.innerHTML='<header class="booking-report-header"><h2 id="booking-report-title">'+t("预约统计","Booking report")+'</h2>'+
    '<div class="booking-report-total" hidden><span>'+t("预约总数","Total bookings")+'</span><strong></strong></div>'+
    '<div class="booking-report-views" role="group" aria-label="'+esc(t("统计视图","Report view"))+'" hidden>'+
    '<button type="button" class="btn quiet" data-report-view="overview" aria-pressed="true">'+t("汇总","Overview")+'</button>'+
    '<button type="button" class="btn quiet" data-report-view="types" aria-pressed="false">'+t("按预约类型","By type")+'</button></div></header>'+
    '<div class="booking-report-scroll"><p class="booking-report-scope">'+esc([scope.viewLabel,scopeType(scope.typeId,scope.typeLabel),range,scope.hasSearch?t("已应用来宾搜索","Guest search applied"):""].filter(Boolean).join(" · "))+'</p>'+
    '<p class="hint">'+esc(scopeHint)+'</p>'+
    '<div data-report-body><p role="status">'+t("正在统计预约…","Calculating bookings…")+'</p></div></div>'+
    '<footer class="booking-report-footer"><p role="status" data-report-status class="hint sr"></p>'+
    '<div class="actions"><button type="button" class="btn quiet" data-report-close autofocus>'+t("完成","Done")+'</button>'+
    '<button type="button" class="btn primary" data-report-download disabled>'+ic("save",16)+" "+t("下载 CSV","Download CSV")+'</button></div></footer>';
  document.body.append(d);
  const owner=trigger.closest("main"), body=$("[data-report-body]",d), download=$("[data-report-download]",d), close=$("[data-report-close]",d);
  const status=$("[data-report-status]",d),scroll=$(".booking-report-scroll",d),total=$(".booking-report-total",d),views=$(".booking-report-views",d);
  let currentView="overview",typeQuery="",typePage=0;
  let report=null,loading=false,downloading=false,disposed=false;
  const attached=()=>!disposed&&d.isConnected&&d.open&&trigger.isConnected&&valid()&&epoch===state.accountEpoch&&generation===state.generation;
  const ready=()=>attached()&&viewDialogReady(d);
  const observer=new MutationObserver(()=>{if(!attached())dispose();});
  if(owner)observer.observe(owner,{childList:true,subtree:true});
  function dispose(){if(disposed)return;disposed=true;observer.disconnect();window.removeEventListener("rl:account-updated",accountChanged);report=null;d.remove();}
  function accountChanged(){if(!attached())dispose();}
  window.addEventListener("rl:account-updated",accountChanged);
  d.addEventListener("close",()=>{
    const restore=document.activeElement===document.body||d.contains(document.activeElement);
    dispose();
    if(restore&&valid()&&epoch===state.accountEpoch&&generation===state.generation&&viewDialogReady(trigger))
      focusVisible(trigger,{block:"nearest",blockMargin:8});
  },{once:true});
  close.onclick=()=>d.close();
  function snapshotTime(result){
    return '<p class="booking-report-generated">'+esc(t("状态截至 ","Status as of ")+dt(result.asOf,scope.zone,{year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}))+
      (Math.floor(Date.parse(result.generatedAt)/60000)!==Math.floor(result.asOf/60000)?
       '<br>'+esc(t("生成于 ","Generated ")+dt(Date.parse(result.generatedAt),scope.zone,{year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})): "")+'</p>';
  }
  function renderOverview(){
    body.innerHTML='<dl class="booking-report-breakdown">'+breakdown(report.totals)+'</dl>'+
      '<p class="hint">'+esc(t("已确认时长为未取消预约的时长之和，不含前后留白。","Confirmed time excludes cancellations and buffers."))+'</p>'+
      (report.groups===null?'<p class="notice">'+t("预约类型较多。请缩小筛选范围后查看或下载按类型汇总。","This report spans many booking types. Narrow the filters to view or download the type breakdown.")+'</p>':
       '<p class="hint">'+t("CSV 按预约类型汇总，不包含来宾姓名、联系方式或留言字段。","CSV groups by type, without guest name, contact or message fields.")+'</p>')+snapshotTime(report);
  }
  function renderTypePage(focusFrom){
    const result=bookingReportGroupPage(report.groups,typeQuery,typePage);typePage=result.page;
    const list=$("[data-report-types]",body),range=$("[data-report-range]",body),pager=$("[data-report-pager]",body),
      select=$("[data-report-page]",body),previous=$("[data-report-previous]",body),next=$("[data-report-next]",body);
    list.innerHTML=groupRows(result.items);
    range.textContent=result.matching?t(number(typePage*TYPE_PAGE_SIZE+1)+"–"+number(typePage*TYPE_PAGE_SIZE+result.items.length)+" / "+number(result.matching)+" 个类型",
      number(typePage*TYPE_PAGE_SIZE+1)+"–"+number(typePage*TYPE_PAGE_SIZE+result.items.length)+" of "+number(result.matching)+(result.matching===1?" type":" types")):
      t("没有匹配的预约类型。","No matching booking types.");
    pager.hidden=result.pages<2;
    if(select.options.length!==result.pages)select.innerHTML=Array.from({length:result.pages},(_,i)=>
      '<option value="'+i+'">'+esc(t("第 "+number(i+1)+" 页 / "+number(result.pages),"Page "+number(i+1)+" of "+number(result.pages)))+'</option>').join("");
    select.value=String(typePage);previous.disabled=typePage===0;next.disabled=typePage>=result.pages-1;
    if(focusFrom&&(focusFrom===previous&&previous.disabled||focusFrom===next&&next.disabled))
      focusVisible(select,{block:"nearest",blockMargin:8});
  }
  function renderTypes(){
    body.innerHTML='<div class="booking-report-type-tools">'+
      '<label>'+esc(t("查找预约类型","Find a booking type"))+'<input type="search" data-report-type-query maxlength="240" autocomplete="off" value="'+esc(typeQuery)+'"></label>'+
      '<p class="hint" role="status" aria-atomic="true" data-report-range></p>'+
      '<nav data-report-pager aria-label="'+esc(t("预约类型分页","Booking type pages"))+'">'+
      '<button type="button" class="btn quiet" data-report-previous aria-label="'+esc(t("上一页","Previous page"))+'">'+ic("back",16)+'</button>'+
      '<select data-report-page aria-label="'+esc(t("选择页码","Choose page"))+'"></select>'+
      '<button type="button" class="btn quiet" data-report-next aria-label="'+esc(t("下一页","Next page"))+'">'+ic("right",16)+'</button></nav></div>'+
      '<ul class="booking-report-types" data-report-types></ul>'+
      '<p class="hint">'+esc(t("CSV 包含本次统计的所有预约类型。","CSV includes every type in this report."))+'</p>'+snapshotTime(report);
    const query=$("[data-report-type-query]",body),select=$("[data-report-page]",body);
    query.oninput=()=>{typeQuery=query.value;typePage=0;renderTypePage();};
    select.onchange=()=>{typePage=Number(select.value);renderTypePage();};
    $("[data-report-previous]",body).onclick=e=>{typePage--;renderTypePage(e.currentTarget);};
    $("[data-report-next]",body).onclick=e=>{typePage++;renderTypePage(e.currentTarget);};
    renderTypePage();
  }
  function showView(view){
    if(!ready()||!report||view==="types"&&!report.groups?.length)return;
    currentView=view;
    for(const button of views.querySelectorAll("button"))
      button.setAttribute("aria-pressed",String(button.dataset.reportView===view));
    if(view==="types")renderTypes();else renderOverview();
    scroll.scrollTop=0;
  }
  views.addEventListener("click",event=>{
    const button=event.target.closest("[data-report-view]");
    if(button&&button.dataset.reportView!==currentView)showView(button.dataset.reportView);
  });
  async function load(){
    if(!ready()||loading)return;
    loading=true;report=null;download.disabled=true;total.hidden=true;views.hidden=true;
    body.innerHTML='<p role="status">'+t("正在统计预约…","Calculating bookings…")+'</p>';
    status.classList.add("sr");status.textContent="";
    try{
      const result=await (guestSearch?api(endpoint,"POST",{guestSearch}):api(endpoint));
      if(!ready())return;
      if(!validBookingReport(result,scope.asOf))throw Error(t("统计资料不完整，请重试。","Booking report is incomplete. Please try again."));
      report=result;typeQuery="";typePage=0;
      $("strong",total).textContent=number(result.totals.total);total.hidden=false;
      views.hidden=!result.groups?.length;
      showView("overview");
      status.textContent=t("已统计 "+number(result.totals.total)+" 条预约。","Report contains "+number(result.totals.total)+" bookings.");
      download.disabled=result.groups===null||!result.totals.total;
    }catch(e){
      if(!attached())return;
      body.innerHTML='<p role="alert">'+esc(e.message)+'</p><button class="btn quiet" type="button" data-report-retry>'+t("重新统计","Retry report")+'</button>';
      $("[data-report-retry]",body).onclick=()=>{focusVisible(close);void load();};
    }finally{loading=false;}
  }
  download.onclick=async()=>{
    if(!ready()||!report||downloading||download.disabled)return;
    const snapshot=report;downloading=true;download.disabled=true;download.setAttribute("aria-busy","true");
    status.classList.remove("sr");status.textContent=t("正在核对账户…","Checking your account…");
    try{
      await api.verify();
      if(!ready()||snapshot!==report)return;
      const csv=bookingReportCSV(snapshot,scope);
      saveFileBlob(new Blob([csv],{type:"text/csv;charset=utf-8"}),"rendeloom-bookings-"+snapshot.generatedAt.slice(0,10)+".csv");
      status.textContent=t("CSV 已下载。","CSV downloaded.");
    }catch(e){if(ready())status.textContent=e.message;}
    finally{downloading=false;if(attached()){download.disabled=false;download.removeAttribute("aria-busy");}}
  };
  // The native dialog restores the invoking button. If focus has already
  // moved after it closes, the cleanup must not reclaim it.
  trigger.focus({preventScroll:true});d.showModal();void load();
}

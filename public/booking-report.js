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
  d.innerHTML='<h2 id="booking-report-title">'+t("预约统计","Booking report")+'</h2>'+
    '<p class="booking-report-scope">'+esc([scope.viewLabel,scopeType(scope.typeId,scope.typeLabel),range,scope.hasSearch?t("已应用来宾搜索","Guest search applied"):""].filter(Boolean).join(" · "))+'</p>'+
    '<p class="hint">'+esc(t("涵盖全部匹配预约；按 "+zoneLabel(scope.zone)+" 的开始日期筛选（含起止日期）。","All matching bookings. Start dates use "+zoneLabel(scope.zone)+", inclusive."))+'</p>'+
    '<div data-report-body><p role="status">'+t("正在统计预约…","Calculating bookings…")+'</p></div>'+
    '<p role="status" data-report-status class="hint"></p>'+
    '<div class="actions"><button type="button" class="btn quiet" data-report-close autofocus>'+t("完成","Done")+'</button>'+
    '<button type="button" class="btn primary" data-report-download disabled>'+ic("save",16)+" "+t("下载 CSV","Download CSV")+'</button></div>';
  document.body.append(d);
  const owner=trigger.closest("main"), body=$("[data-report-body]",d), download=$("[data-report-download]",d), close=$("[data-report-close]",d);
  const status=$("[data-report-status]",d);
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
  async function load(){
    if(!ready()||loading)return;
    loading=true;report=null;download.disabled=true;
    body.innerHTML='<p role="status">'+t("正在统计预约…","Calculating bookings…")+'</p>';
    status.classList.add("sr");status.textContent="";
    try{
      const result=await (guestSearch?api(endpoint,"POST",{guestSearch}):api(endpoint));
      if(!ready())return;
      if(!validBookingReport(result,scope.asOf))throw Error(t("统计资料不完整，请重试。","Booking report is incomplete. Please try again."));
      report=result;
      const n=result.totals, pairs=[
        [t("尚未开始","Upcoming"),n.upcoming],[t("进行中","In progress"),n.ongoing],
        [t("已结束","Completed"),n.completed],[t("已取消","Cancelled"),n.cancelled],
      ];
      body.innerHTML='<div class="booking-report-total"><span>'+t("预约总数","Total bookings")+'</span><strong>'+number(n.total)+'</strong></div>'+
        '<dl class="booking-report-breakdown">'+pairs.map(([label,count])=>'<div><dt>'+esc(label)+'</dt><dd>'+number(count)+'</dd></div>').join("")+
        '<div class="booking-report-duration"><dt>'+t("已确认预约时长","Confirmed booking time")+'</dt><dd>'+esc(time(n.confirmedMs))+'</dd></div></dl>'+
        '<p class="hint">'+esc(t("已确认时长为未取消预约的时长之和，不含前后留白。","Confirmed time excludes cancellations and buffers."))+'</p>'+
        (result.groups===null?'<p class="notice">'+t("预约类型较多。请缩小筛选范围后下载按类型汇总。","This report spans many booking types. Narrow the filters to download the breakdown by type.")+'</p>':
         '<p class="hint">'+t("CSV 按预约类型汇总，不包含来宾姓名、联系方式或留言字段。","CSV groups by type, without guest name, contact or message fields.")+'</p>')+
        '<p class="booking-report-generated">'+esc(t("状态截至 ","Status as of ")+dt(result.asOf,scope.zone,{year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}))+
        (Math.floor(Date.parse(result.generatedAt)/60000)!==Math.floor(result.asOf/60000)?
          '<br>'+esc(t("生成于 ","Generated ")+dt(Date.parse(result.generatedAt),scope.zone,{year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})): "")+'</p>';
      status.textContent=t("已统计 "+number(n.total)+" 条预约。","Report contains "+number(n.total)+" bookings.");
      download.disabled=result.groups===null||!n.total;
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

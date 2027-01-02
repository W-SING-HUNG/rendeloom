import { json, fail, readJSON } from "./http.mjs";
import { instant,requireReplies } from "./lifecycle.mjs";
import { previewConflicts,invitationConflictSnapshot } from "./event-occupancy.mjs";
import { clientNetwork, rateLimit } from "./rate-limit.mjs";
import { candidateConflict } from "./candidates.mjs";
import {dateEpoch,plusDate,zoneName,createCivilCalendar} from "./civil-time.mjs";
import {eventPermission,accessArgs,assertExpectedAccount} from "./event-access.mjs";
const dayMs=86400000,encoder=new TextEncoder();
const iso=ms=>new Date(ms).toISOString();
const stamp=ms=>iso(ms).replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
const msSQL=expr=>"CAST(ROUND((julianday("+expr+")-2440587.5)*86400000) AS INTEGER)";
const escape=v=>String(v||"").replace(/\\/g,"\\\\").replace(/\r\n?|\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
function fold(s){
 if(s.length<=75&&/^[\x00-\x7f]*$/.test(s))return s;
 let o="",n=0;
 for(const c of s){const cp=c.codePointAt(0),len=cp<128?1:cp<2048?2:cp<65536?3:4;
  if(n+len>75){o+="\r\n ";n=1;}o+=c;n+=len;}
 return o;
}
const combine=ranges=>{
 const merged=[];
 for(const [a,b] of ranges.filter(r=>r[0]<r[1]).sort((a,b)=>a[0]-b[0])){
   const last=merged.at(-1);if(last&&a<=last[1])last[1]=Math.max(last[1],b);else merged.push([a,b]);
 }
 return merged;
};
/** A day may have no UTC interval (date-line jump), or several; the client receives exact ranges. */
export function personalDateRanges(from,to,timezone){
 const days=(dateEpoch(to)-dateEpoch(from))/dayMs;
 if(days<1||days>62)fail(400,"一次可查看 1 至 62 天的日程。");
 const civilDay=createCivilCalendar(timezone),dates=[],ranges=[];
 for(let i=0;i<days;i++){
   const date=plusDate(from,i),list=civilDay(date).full;
   dates.push({date,ranges:list.map(([a,b])=>({start:iso(a),end:iso(b)}))});ranges.push(...list);
 }
 return {dates,ranges:combine(ranges)};
}
const generic=locale=>locale==="en"?"Busy":"忙碌";
const calendarLimit=5000,slotStart=msSQL("json_extract(c.value,'$.start')");
const pollSource=`FROM polls p JOIN json_each(p.slots) c WHERE p.owner_id=? AND p.status='final'
 AND json_extract(c.value,'$.id')=p.final_slot_id AND ${slotStart}<? AND ${slotStart}+p.duration*60000>?`;
const seriesSource=`FROM series s JOIN json_each(s.slots) c JOIN json_each(s.final_slots) f ON f.value=json_extract(c.value,'$.id')
 WHERE s.owner_id=? AND s.status='final' AND ${slotStart}<? AND ${slotStart}+s.duration*60000>?`;
const bookingSource=includeCancelled=>`FROM bookings b WHERE b.owner_id=? AND b.status IN (${includeCancelled?"'confirmed','cancelled'":"'confirmed'"}) AND b.start_ms<? AND b.end_ms>?`;
const busySource=`FROM busy_intervals i JOIN busy_blocks b ON b.id=i.block_id AND b.owner_id=i.owner_id
 WHERE i.owner_id=? AND i.start_ms<? AND i.end_ms>?`;
const beyondCalendarLimit=()=>fail(413,"该范围内日程较多，请缩短查询日期。","range_capacity");

// A feed always uses one continuous UTC window. Probe for the first excess
// event in one snapshot without transferring titles or constructing feed UIDs.
const feedCapacitySQL="SELECT EXISTS("+[pollSource,seriesSource,bookingSource(true),busySource]
 .map(source=>"SELECT 1 "+source).join(" UNION ALL ")+` LIMIT 1 OFFSET ${calendarLimit}) AS excess`;
export async function checkFeedCapacity(db,owner,low,high){
 const bounds=[owner,high,low];
 const row=await db.prepare(feedCapacitySQL).bind(...bounds,...bounds,...bounds,...bounds).first();
 if(row.excess)beyondCalendarLimit();
}
export async function readCalendarRecords(env,user,ranges,{mode="personal",locale="zh-CN",includeCancelled=false}={}){
 const merged=combine(ranges);
 if(!merged.length)return [];
 const low=merged[0][0],high=merged.at(-1)[1],db=env.DB,q=(s,...a)=>db.prepare(s).bind(...a),t=slotStart;
 // Never fetch private event names in the busy-only feed. For detailed feeds,
 // membership is evaluated on every read and private busy-period labels are never selected.
 const names=mode!=="busy",showBusy=mode==="personal",permission=alias=>names?eventPermission(alias,false):"0",
       permissionArgs=names?accessArgs(user):[],
       fields=alias=>names?alias+".title,"+alias+".location": "'' AS title,'' AS location";
 const [polls,series,bookings,busy]=await db.batch([
   q(`SELECT p.id,${fields("p")},p.sequence,p.finalized_at,${t} AS start_ms,${t}+p.duration*60000 AS end_ms,
   CASE WHEN ${permission("p")} THEN 1 ELSE 0 END AS visible ${pollSource} LIMIT ${calendarLimit+1}`,
   ...permissionArgs,user.id,high,low),
   q(`SELECT s.id,${fields("s")},s.generation AS sequence,s.finalized_at,CAST(f.key AS INTEGER) AS ordinal,s.session_count,${t} AS start_ms,${t}+s.duration*60000 AS end_ms,
   CASE WHEN ${permission("s")} THEN 1 ELSE 0 END AS visible ${seriesSource} LIMIT ${calendarLimit+1}`,
   ...permissionArgs,user.id,high,low),
   q(`SELECT b.id,${fields("b")},b.sequence,COALESCE(b.updated_at,b.created_at) AS finalized_at,b.start_ms,b.end_ms,b.status,1 AS visible
   ${bookingSource(includeCancelled)} LIMIT ${calendarLimit+1}`,user.id,high,low),
   q(`SELECT b.id,${showBusy?"b.title":"'' AS title"},'' AS location,b.version-1 AS sequence,b.updated_at AS finalized_at,i.ordinal,i.start_ms,i.end_ms,1 AS visible
   ${busySource} LIMIT ${calendarLimit+1}`,user.id,high,low)
 ]);
 const groups=[["poll",polls],["series",series],["booking",bookings],["busy",busy]];
 const matches=groups.flatMap(([kind,result])=>(result.results||[]).filter(r=>merged.some(([a,b])=>r.start_ms<b&&r.end_ms>a)).map(r=>({kind,r})));
 if(matches.length>calendarLimit||groups.some(([,r])=>(r.results||[]).length>calendarLimit))beyondCalendarLimit();
 const records=[];
 for(let i=0;i<matches.length;i+=64){
   records.push(...await Promise.all(matches.slice(i,i+64).map(async({kind,r})=>{
     const visible=!!r.visible,canName=mode==="personal"?visible:mode==="details"&&visible&&kind!=="busy";
     const uid=await hash(kind==="poll"?"calendar:rende-loom:"+r.id:kind==="series"?"series:"+r.id+":"+r.ordinal:kind==="busy"?"rendeloom:busy-calendar:v1:"+r.id+":"+r.ordinal:"rendeloom:booking-calendar:v1:"+r.id);
     return {kind,id:uid,uid:uid+"@rendeloom",sequence:r.sequence,stamp:r.finalized_at,
       title:canName?(kind==="series"?r.title+" · "+(r.ordinal+1)+"/"+r.session_count:r.title):(mode==="personal"?(locale==="en"?"Confirmed workspace commitment":"工作区已定安排"):generic(locale)),
       location:canName?r.location:"",start:iso(r.start_ms),end:iso(r.end_ms),status:r.status==="cancelled"?"cancelled":"confirmed",
       url:mode==="personal"&&visible?(kind==="poll"?"/p/"+r.id:kind==="series"?"/s/"+r.id:kind==="busy"?"/busy":"/bookings"):null};
   })));
 }
 records.sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id));return records;
}
export function calendarContent(records,{calendarName="",locale="zh-CN"}={}){
 const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//RendeLoom//Calendar//"+(locale==="en"?"EN":"ZH-CN"),"CALSCALE:GREGORIAN"];
 if(calendarName)lines.push("X-WR-CALNAME:"+escape(calendarName));
 for(const e of records)lines.push("BEGIN:VEVENT","UID:"+e.uid,"DTSTAMP:"+stamp(Date.parse(e.stamp)),"SEQUENCE:"+e.sequence,
   "DTSTART:"+stamp(Date.parse(e.start)),"DTEND:"+stamp(Date.parse(e.end)),"SUMMARY:"+escape(e.title),...(e.location?["LOCATION:"+escape(e.location)]:[]),
   "STATUS:"+(e.status==="cancelled"?"CANCELLED":"CONFIRMED"),"TRANSP:"+(e.status==="cancelled"?"TRANSPARENT":"OPAQUE"),"END:VEVENT");
 lines.push("END:VCALENDAR");return lines.map(fold).join("\r\n")+"\r\n";
}
export async function personalCalendar(req,env,ctx){
 const url=new URL(req.url),path=url.pathname;
 const invitation=/^\/api\/calendar\/invitations\/(polls|series)\/([\w-]{16,64})$/.exec(path);
 if(!invitation&&path!=="/api/calendar"&&path!=="/api/calendar.ics"&&path!=="/api/calendar/conflicts")return null;
 if(!ctx.user)fail(401,"请先登录。");
 if(invitation){
   if(req.method!=="GET")fail(405,"不支持此操作。");
   if(req.headers.get("X-RL-Expected-Account")!==ctx.user.id)
     fail(403,"暂时无法确认操作身份，请重新打开页面后再试。","account_context_required");
   const values=[...url.searchParams],revision=Number(url.searchParams.get("revision"));
   if(values.length!==1||values[0][0]!=="revision"||!Number.isSafeInteger(revision)||revision<1||String(revision)!==values[0][1])
     fail(400,"候选时间版本不正确。","invalid_candidate_revision");
   await rateLimit(env,[
     {scope:"calendar:conflicts:network",identity:clientNetwork(req,env),window:300,max:600},
     {scope:"calendar:conflicts:owner",identity:ctx.user.id,window:300,max:120}
   ],"日程检查次数较多，请稍后再试。",{deferOnBusy:true});
   const {event,overlaps}=await invitationConflictSnapshot(env.DB,invitation[1],invitation[2],revision,ctx.user.id);
   if(!event)fail(404,"找不到这个活动。");
   requireReplies(event);
   if(event.candidate_revision!==revision)candidateConflict();
   const checkedAt=new Date(),starts=JSON.parse(event.slots).filter(s=>Date.parse(s.start)>checkedAt.getTime());
   if(!starts.length||overlaps.length!==starts.length||starts.some((s,i)=>s.id!==overlaps[i].id))candidateConflict();
   return json({revision,checkedAt:checkedAt.toISOString(),slots:overlaps.map(r=>({id:r.id,overlap:!!r.conflict}))});
 }
 if(path==="/api/calendar/conflicts"){
   if(req.method!=="POST")fail(405,"不支持此操作。");
   const data=await readJSON(req,{maxBytes:4096}), keys=Object.keys(data).sort();
   if(keys.join(",")!=="duration,expectedAccount,slots" || typeof data.expectedAccount!=="string" ||
      !/^[a-f0-9]{32}$/.test(data.expectedAccount) || !Number.isSafeInteger(data.duration) ||
      data.duration<5 || data.duration>1440 || !Array.isArray(data.slots) ||
      !data.slots.length || data.slots.length>32)
     fail(400,"请选择有效的候选时间和活动时长。","invalid_conflict_preview");
   // The expected account only protects an old browser view after another
   // tab changes the session; it never selects whose calendar to inspect.
   assertExpectedAccount(data,ctx.user);
   const starts=data.slots.map(value=>Date.parse(instant(value)));
   if(new Set(starts).size!==starts.length || starts.some(start=>start<=Date.now()))
     fail(400,"请选择不重复的未来候选时段。","invalid_conflict_preview");
   // The caller supplies no owner or event identifier. Only this account's
   // occupied intervals are consulted, and the result carries booleans alone.
   await rateLimit(env,[
     {scope:"calendar:conflicts:network",identity:clientNetwork(req,env),window:300,max:600},
     {scope:"calendar:conflicts:owner",identity:ctx.user.id,window:300,max:120}
   ],"日程检查次数较多，请稍后再试。",{deferOnBusy:true});
   const checkedAt=new Date().toISOString();
   if(starts.some(start=>start<=Date.parse(checkedAt)))
     fail(400,"请选择不重复的未来候选时段。","invalid_conflict_preview");
   const conflicts=await previewConflicts(env.DB,ctx.user.id,starts.map(start=>({start,end:start+data.duration*60000})));
   if(conflicts.length!==starts.length)fail(401,"请先登录。");
   return json({conflicts,checkedAt});
 }
 if(req.method!=="GET")fail(405,"不支持此操作。");
 const from=url.searchParams.get("from"),to=url.searchParams.get("to"),timezone=zoneName(url.searchParams.get("timezone")||"UTC"),
   {dates,ranges}=personalDateRanges(from,to,timezone),locale=(url.searchParams.get("lang")==="en"||(!url.searchParams.has("lang")&&req.headers.get("X-RL-Language")==="en"))?"en":"zh-CN",records=await readCalendarRecords(env,ctx.user,ranges,{locale});
 if(path.endsWith(".ics"))return new Response(calendarContent(records,{locale}),{headers:{"Content-Type":"text/calendar; charset=utf-8","Cache-Control":"private, no-store","Content-Disposition":'attachment; filename="rendeloom-calendar.ics"'}});
 return json({from,to,timezone,dateRanges:dates,events:records.map(({uid,sequence,stamp,status,...e})=>e)});
}

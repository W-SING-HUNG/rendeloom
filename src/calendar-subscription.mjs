import { json,fail,readJSON,randomId,HttpError } from "./http.mjs";
import { rateLimit } from "./rate-limit.mjs";
import { readCalendarRecords, calendarContent, checkFeedCapacity } from "./personal-calendar.mjs";

const enc=new TextEncoder(),day=86400000;
const tokenHash=async token=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode("rendeloom:calendar-feed:v1:"+token))),n=>n.toString(16).padStart(2,"0")).join("");
const format=(x,n)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/.test(x);
const date=()=>new Date().toISOString();
const settings=row=>row?{mode:row.mode,horizonDays:row.horizon_days,locale:row.locale,revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at}:null;
const stale=()=>fail(409,"订阅设置已经改变，请刷新后再操作。","update_conflict");
function config(value,{defaults=false}={}){
 const mode=value.mode??(defaults?"busy":undefined),horizonDays=value.horizonDays??(defaults?90:undefined),locale=value.locale??(defaults?"zh-CN":undefined);
 if(!["busy","details"].includes(mode)||![30,90,180].includes(horizonDays)||!["zh-CN","en"].includes(locale))
   fail(400,"请选择有效的订阅隐私模式、日期范围和语言。","validation");
 return {mode,horizonDays,locale};
}
const privateHeaders={
 "Cache-Control":"private, no-store, max-age=0",
 "X-Robots-Tag":"noindex, nofollow, noarchive",
 "Referrer-Policy":"no-referrer",
 "X-Content-Type-Options":"nosniff",
};
const problem=(req,status,extra={})=>{
 const text=status===404?"Calendar feed not found.":status===429?"Too many calendar requests.":status===413?"Calendar range contains too many events. Rotate the link with a shorter horizon.":status===405?"Method not allowed.":"Calendar feed unavailable.";
 return new Response(req.method==="HEAD"?null:text,{status,headers:{...privateHeaders,"Content-Type":"text/plain; charset=utf-8",...extra}});
};
export async function calendarFeed(req,env){
 const path=new URL(req.url).pathname;
 if(!path.startsWith("/feed/"))return null;
 if(!["GET","HEAD"].includes(req.method))return problem(req,405,{Allow:"GET, HEAD"});
 const m=/^\/feed\/([a-f0-9]{64})\.ics$/.exec(path);
 if(!m)return problem(req,404);
 const db=env.DB,q=(s,...v)=>db.prepare(s).bind(...v);
 try{
   const digest=await tokenHash(m[1]),find=()=>q("SELECT * FROM calendar_subscriptions WHERE token_hash=?",digest).first();
   const row=await find();if(!row)return problem(req,404);
   // Only a valid feed can allocate a polling bucket. The bucket retains a salted HMAC, not the URL.
   await rateLimit(env,[{scope:"calendar-feed:read",identity:digest,window:300,max:60}],"Calendar polling rate exceeded.");
   const now=Date.now(),start=Math.floor(now/day)*day;
   const low=start-7*day,high=start+row.horizon_days*day;
   let content=null;
   if(req.method==="HEAD"){
     await checkFeedCapacity(db,row.owner_id,low,high);
   }else{
     const records=await readCalendarRecords(env,{id:row.owner_id},[[low,high]],{mode:row.mode,locale:row.locale,includeCancelled:true});
     const calendarName=row.locale==="en"?"RendeLoom calendar":"RendeLoom 日历";
     content=calendarContent(records,{calendarName,locale:row.locale});
   }
   // An already-started request must not return a stale description after rotation/removal.
   const current=await find();if(!current||current.owner_id!==row.owner_id||current.revision!==row.revision)return problem(req,404);
   return new Response(content,{headers:{...privateHeaders,"Content-Type":"text/calendar; charset=utf-8"}});
 }catch(e){
   if(e instanceof HttpError)return problem(req,e.status,e.headers||{});
   throw e;
 }
}
export async function calendarSubscription(req,env,ctx){
 const path=new URL(req.url).pathname;
 if(path.startsWith("/feed/"))return calendarFeed(req,env);
 if(path!=="/api/calendar/subscription")return null;
 if(!ctx.user)fail(401,"请先登录。","authentication_required");
 const owner=ctx.user.id,db=env.DB,q=(s,...v)=>db.prepare(s).bind(...v);
 const find=()=>q("SELECT * FROM calendar_subscriptions WHERE owner_id=?",owner).first();
 if(req.method==="GET")return json({subscription:settings(await find())});
 if(!["POST","PUT","DELETE"].includes(req.method))fail(405,"不支持此操作。");
 const value=await readJSON(req);
 if(req.method!=="POST"&&!format(value.revision,32))fail(400,"订阅版本不正确。","validation");
 if(req.method==="DELETE"){
   const r=await q("DELETE FROM calendar_subscriptions WHERE owner_id=? AND revision=?",owner,value.revision).run();
   if(!r.meta.changes&&await find())stale();
   return json({ok:true});
 }
 const {mode,horizonDays,locale}=config(value,{defaults:req.method==="POST"});
 await rateLimit(env,[{scope:"calendar-feed:manage",identity:owner,window:3600,max:60}],"订阅设置变更较多，请稍后再试。");
 const token=randomId(32),digest=await tokenHash(token),revision=randomId(),at=date();
 const row=req.method==="POST"?await q(`INSERT INTO calendar_subscriptions(owner_id,token_hash,revision,mode,horizon_days,locale,created_at,updated_at)
   VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner_id) DO NOTHING RETURNING *`,owner,digest,revision,mode,horizonDays,locale,at,at).first():
   await q(`UPDATE calendar_subscriptions SET token_hash=?,revision=?,mode=?,horizon_days=?,locale=?,updated_at=?
   WHERE owner_id=? AND revision=? RETURNING *`,digest,revision,mode,horizonDays,locale,at,owner,value.revision).first();
 if(!row){
   if(req.method==="POST")fail(409,"已有订阅。要获取新链接，请轮换订阅。","subscription_exists");
   stale();
 }
 return json({subscription:settings(row),path:"/feed/"+token+".ics"},req.method==="POST"?201:200);
}

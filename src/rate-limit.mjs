import { HttpError, randomId } from './http.mjs';
const encoder=new TextEncoder();
const hex=(bytes)=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const unhex=(s)=>Uint8Array.from(s.match(/../g),n=>parseInt(n,16));
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);

/** Use exact IPv4 and /64 IPv6 network addresses for anonymous traffic budgets. */
export function networkKey(raw){
  if(typeof raw!=='string' || raw.length>45 || !raw || /[%\s]/.test(raw))return 'unknown';
  if(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)){
    const p=raw.split('.').map(Number);
    if(p.every(v=>v>=0&&v<=255))return p.join('.');
    return 'unknown';
  }
  if(!raw.includes(':') || !/^[\da-f:.]+$/i.test(raw))return 'unknown';
  let host;try{host=new URL('http://['+raw+']/').hostname.slice(1,-1);}catch{return 'unknown';}
  const mapped=/^::ffff:([\da-f]+):([\da-f]+)$/.exec(host);
  if(mapped){
    const a=parseInt(mapped[1],16),b=parseInt(mapped[2],16);
    return [a>>>8,a&255,b>>>8,b&255].join('.');
  }
  const side=host.split('::');
  let hextets=side[0]?side[0].split(':'):[];
  if(side.length===2){
    const right=side[1]?side[1].split(':'):[];
    hextets=hextets.concat(Array(8-hextets.length-right.length).fill('0'),right);
  }
  return hextets.slice(0,4).map(x=>x.padStart(4,'0')).join(':')+'::/64';
}
export function clientNetwork(req,env){
  // Node supplies the checked transport peer; a deployed Worker gets the hosting provider's connecting-IP.
  return networkKey(env.CLIENT_IP || req.headers.get('cf-connecting-ip') || '');
}
function rateBusy(){
  const error=new HttpError(503,'服务暂时繁忙，请稍后重试。','temporarily_busy');
  error.headers={'Retry-After':'1'};
  throw error;
}
async function nonblockingBudget(statement){
  const result=await statement.tryRun();
  if(result===null)rateBusy();
  return result;
}
async function bucketSecret(db,deferOnBusy=false){
  let row=await db.prepare("SELECT value FROM auth_settings WHERE name='bucket-secret'").first();
  if(!row){
    const statement=q(db,"INSERT INTO auth_settings(name,value) VALUES ('bucket-secret',?) ON CONFLICT(name) DO NOTHING",randomId(32));
    if(deferOnBusy&&typeof statement.tryRun==="function")await nonblockingBudget(statement);
    else await statement.run();
    row=await db.prepare("SELECT value FROM auth_settings WHERE name='bucket-secret'").first();
  }
  return crypto.subtle.importKey('raw',unhex(row.value),{name:'HMAC',hash:'SHA-256'},false,['sign']);
}
/**
 * Charge a series of independently scoped fixed-window budgets in order.
 * Callers charge the broadest bucket first; narrower failed operations still count against it.
 * Optional read workflows can return a brief busy response instead of waiting
 * for the local write lock. Their budgets remain mandatory.
 */
export async function rateLimit(env,budgets,message='尝试次数过多，请稍后再试。',{deferOnBusy=false}={}){
  const db=env.DB,t=Math.floor(Date.now()/1000),key=await bucketSecret(db,deferOnBusy);
  for(const b of budgets){
    const start=Math.floor(t/b.window)*b.window,expires=start+b.window;
    const bucket=hex(await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify([b.scope,start,b.identity]))));
    const statement=q(db,`INSERT INTO auth_limits(bucket,count,expires_at) VALUES (?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<? RETURNING count`,bucket,expires,b.max);
    const row=deferOnBusy&&typeof statement.tryRun==="function"
      ? (await nonblockingBudget(statement)).results?.[0]
      : await statement.first();
    if(!row){
      const error=new HttpError(429,message,'rate_limited');
      error.headers={'Retry-After':String(Math.max(1,expires-t))};
      throw error;
    }
  }
  if(crypto.getRandomValues(new Uint8Array(1))[0]<12){
    // Bound cleanup work per request so a large expiry window cannot delay sign-in or voting.
    const cleanup=[
      q(db,'DELETE FROM auth_limits WHERE bucket IN (SELECT bucket FROM auth_limits WHERE expires_at<=? LIMIT 500)',t),
      q(db,'DELETE FROM auth_sessions WHERE token_hash IN (SELECT token_hash FROM auth_sessions WHERE expires_at<=? LIMIT 500)',t)
    ];
    // Optional preview reads still reclaim expired records. On local SQLite,
    // skip contended housekeeping after (never instead of) charging the budgets.
    if(deferOnBusy&&cleanup.every(statement=>typeof statement.tryRun==="function")){
      for(const statement of cleanup)if(await statement.tryRun()===null)break;
    }else await db.batch(cleanup);
  }
}

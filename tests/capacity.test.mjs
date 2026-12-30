import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';

test('the supported maximum 500 replies and 32 options renders complete rankings and remains editable',async t=>{
 const DB=openDatabase();t.after(()=>DB.close());
 const app=createWorker(async()=>null), origin='https://capacity.example';
 const invoke=async(path,{method='GET',data,token}={})=>{
   const req=new Request(origin+path,{method,headers:{origin,'content-type':'application/json',...(token?{cookie:token}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
   const res=await app.fetch(req,{DB,CLIENT_IP:'192.0.2.18'});return {status:res.status,data:await res.json(),cookie:res.headers.getSetCookie()[0]?.split(';')[0]};
 };
 const sign=await invoke('/api/auth/register',{method:'POST',data:{name:'Host',email:'capacity@example.org',password:'Capacity Check 39'}});assert.equal(sign.status,201);
 const starts=Array.from({length:32},(_,i)=>new Date(Date.UTC(new Date().getUTCFullYear()+1,6,1,8)+i*3600000).toISOString());
 const creation=await invoke('/api/polls',{method:'POST',token:sign.cookie,data:{title:'Capacity check',timezone:'UTC',duration:60,slots:starts}});
 assert.equal(creation.status,201);const p=creation.data.poll,path='/api/polls/'+p.id, first=await invoke(path),visitor=first.cookie;
 const choices=Object.fromEntries(p.slots.map((x,i)=>[x.id,['yes','maybe','no'][i%3]]));
 await invoke(path+'/ballot',{method:'PUT',token:visitor,data:{name:'Original visitor',choices,responseId:null}});
 // Populate only the disposable test database with synthetic independent ballots.
 const rows=Array.from({length:499},(_,i)=>DB.prepare('INSERT INTO ballots(id,poll_id,editor_key,name,choices,required) VALUES (?,?,?,?,?,?)')
   .bind('fixture-'+i,p.id,createHash('sha256').update('fixture-key-'+i).digest('hex'),'Test '+i,JSON.stringify(choices),i<7?1:0));
 for(let i=0;i<rows.length;i+=50)await DB.batch(rows.slice(i,i+50));
 let start=performance.now();const host=await invoke(path,{token:sign.cookie});const hostMS=performance.now()-start;
 assert.equal(host.status,200);assert.equal(host.data.people.length,500);assert.equal(host.data.poll.responseCount,500);assert.equal(host.data.ranking.length,32);
 assert.ok(host.data.ranking.every(row=>row.yes+row.maybe+row.no===500));
 start=performance.now();const guest=await invoke(path);const guestMS=performance.now()-start;
 assert.equal(guest.status,200);assert.equal(guest.data.people,undefined);assert.equal(guest.data.ranking.length,32);
 assert.equal((await invoke(path+'/ballot',{method:'PUT',data:{name:'Extra',choices,responseId:null}})).status,409);
 const current=(await invoke(path,{token:visitor})).data.mine;
 assert.equal((await invoke(path+'/ballot',{method:'PUT',token:visitor,data:{name:'Updated existing',choices,responseId:current.id}})).status,200);
 t.diagnostic('Local single-operation read timings for 500 × 32 fixture: organizer '+hostMS.toFixed(1)+'ms; guest '+guestMS.toFixed(1)+'ms, including JSON serialization/parsing. These are not concurrent service or remote host measurements.');
});

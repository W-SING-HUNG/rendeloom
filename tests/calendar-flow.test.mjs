import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';
const origin='https://calendar.example.test',DAY=86400_000,MIN=60_000;
function harness(t){
 const db=openDatabase(':memory:'),app=createWorker(async()=>null);t.after(()=>db.close());let i=10;
 return ()=>{
  const ip='192.0.2.'+i++,jar=new Map();
  return async(path,method='GET',body,status=[200,201])=>{
   const r=await app.fetch(new Request(origin+path,{method,headers:{origin,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,CLIENT_IP:ip},{});
   for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],j=p.indexOf('=');jar.set(p.slice(0,j),p.slice(j+1));}
   const s=await r.text();assert.ok(status.includes(r.status),method+' '+path+' returned '+r.status+' '+s.slice(0,250));
   return {data:r.headers.get('content-type')?.includes('json')?JSON.parse(s):s,headers:r.headers};
  };
 };
}
const password='Sunrise_River-Rocks201';
const register=async(c,name)=>(await c('/api/auth/register','POST',{name,email:name+'@example.test',password})).data.user;
const dayOffset=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const isoAt=(d,m)=>new Date(Date.parse(d+'T00:00:00Z')+m*MIN).toISOString();
const future=()=>new Date(Date.now()+5*DAY).toISOString().slice(0,10);
const query=(from,to,timezone='UTC')=>'?'+new URLSearchParams({from,to,timezone});
const fold=s=>s.replace(/\r\n[ \t]/g,'');
function calEvents(s){
 return [...fold(s).matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT/g)].map(x=>Object.fromEntries(x[1].split('\r\n').filter(l=>l.includes(':')).map(l=>[l.slice(0,l.indexOf(':')),l.slice(l.indexOf(':')+1)])));
}
async function poll(c,slots,title,workspaceId=null){
 const p=(await c('/api/polls','POST',{title,location:'原地点',description:'原说明',workspaceId,timezone:'UTC',duration:30,slots})).data.poll;
 return {p,path:'/api/polls/'+p.id};
}
async function series(c,slots,title){
 const {id}=(await c('/api/series','POST',{title,timezone:'UTC',duration:30,sessionCount:2,slots})).data;
 const path='/api/series/'+id,s=(await c(path)).data.series;return {s,path};
}

test('personal calendar joins all three confirmed event types; half-open local dates, stable interoperable UID, privacy and cancellation',async t=>{
 const client=harness(t),host=client(),guest=client(),other=client();
 await register(host,'calendar-host');await register(other,'calendar-other');
 const day=future(),prev=dayOffset(day,-1),next=dayOffset(day,1);
 const p=await poll(host,[isoAt(prev,14*60+45),isoAt(day,6*60)],'跨午夜茶叙');
 await host(p.path+'/finalize','POST',{slotId:p.p.slots[0].id});
 const open=await poll(host,[isoAt(day,8*60),isoAt(day,9*60)],'OPEN_DO_NOT_SHOW');
 const seriesEvent=await series(host,[isoAt(day,0),isoAt(day,4*60),isoAt(day,7*60)],'读书, 系列');
 await host(seriesEvent.path+'/finalize','POST',{slotIds:seriesEvent.s.slots.slice(0,2).map(x=>x.id),revision:seriesEvent.s.revision});
 const atEnd=await poll(host,[isoAt(day,15*60),isoAt(day,19*60)],'EXCLUSIVE_NEXT_DAY');
 await host(atEnd.path+'/finalize','POST',{slotId:atEnd.p.slots[0].id});
 const schedule=(await host('/api/availability')).data.schedule;
 await host('/api/availability','PUT',{timezone:'UTC',weekly:Array.from({length:7},()=>[['00:00','24:00']]),exceptions:[],version:schedule.version});
 const type=(await host('/api/appointment-types','POST',{title:'个人预约',description:'',location:'新工作室',duration:30,step:15,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true})).data.type;
 const key=randomBytes(32).toString('hex'),secretName='CALENDAR_GUEST_PRIVATE',contact='calendar-guest-private@example.test',note='CALENDAR_GUEST_NOTE';
 const booking=(await guest('/api/book/'+type.id,'POST',{key,start:isoAt(day,60),name:secretName,contact,note})).data.booking;
 const range=query(day,next,'Asia/Tokyo');
 await guest('/api/calendar'+range,'GET',undefined,[401]);
 await other('/api/calendar'+query(day,day),'GET',undefined,[400]);
 await host('/api/calendar'+query(day,dayOffset(day,63)),'GET',undefined,[400]);
 await host('/api/calendar'+query(day,next,'Mars/Base'),'GET',undefined,[400]);
 assert.deepEqual((await other('/api/calendar'+range)).data.events,[]);
 const visible=(await host('/api/calendar'+range)).data;
 assert.equal(visible.timezone,'Asia/Tokyo');
 assert.equal(visible.from,day);assert.equal(visible.to,next);
 assert.deepEqual(visible.events.map(x=>x.kind),['poll','series','booking','series']);
 assert.equal(visible.events[0].title,'跨午夜茶叙');
 assert.equal(visible.events[0].start,isoAt(prev,14*60+45));
 const json=JSON.stringify(visible);
 for(const v of [secretName,contact,note,key,open.p.id,'EXCLUSIVE_NEXT_DAY']) assert.ok(!json.includes(v),v);
 const previous=(await host('/api/calendar'+query(prev,day,'Asia/Tokyo'))).data.events;
 assert.ok(previous.some(e=>e.id===visible.events[0].id));
 const r=await host('/api/calendar.ics'+range);
 assert.match(r.headers.get('content-type'),/^text\/calendar/);
 assert.ok(r.data.split('\r\n').every(l=>Buffer.byteLength(l)<=75));
 const combined=calEvents(r.data);
 assert.equal(combined.length,4);
 const pCal=calEvents((await guest(p.path+'/calendar.ics')).data);
 const sCal=calEvents((await guest(seriesEvent.path+'/calendar.ics')).data);
 const bCal=calEvents((await host('/api/bookings/'+booking.id+'/calendar.ics')).data);
 assert.deepEqual(combined.map(e=>e.UID).sort(),[...pCal,...sCal,...bCal].map(e=>e.UID).sort());
 assert.ok(combined.every(e=>e.STATUS==='CONFIRMED'));
 for(const v of [secretName,contact,note,key,'EXCLUSIVE_NEXT_DAY'])assert.ok(!r.data.includes(v),v);
 await guest('/api/bookings/'+booking.id+'/cancel','POST',{key});
 assert.equal((await host('/api/calendar'+range)).data.events.length,3);
 assert.equal(calEvents((await host('/api/calendar.ics'+range)).data).length,3);
});

test('calendar preserves time commitment but hides metadata and link after workspace departure or removal',async t=>{
 const client=harness(t),owner=client(),creator=client(),view=client();
 await register(owner,'space-owner');const cu=await register(creator,'space-creator');await register(view,'space-viewer');
 const ws=(await owner('/api/workspaces','POST',{name:'协作团队'})).data.workspace,wp='/api/workspaces/'+ws.id;
 const makeInvite=async role=>(await owner(wp+'/invites','POST',{role})).data.token;
 await creator('/api/workspaces/accept','POST',{token:await makeInvite('editor')});
 await view('/api/workspaces/accept','POST',{token:await makeInvite('viewer')});
 const day=future(),next=dayOffset(day,1);
 const p=await poll(creator,[isoAt(day,0),isoAt(day,120)],'原团队主题',ws.id);
 await owner(p.path+'/finalize','POST',{slotId:p.p.slots[0].id});
 const range=query(day,next);
 const before=(await creator('/api/calendar'+range)).data.events;
 assert.equal(before.length,1);assert.equal(before[0].title,'原团队主题');assert.ok(before[0].url);
 assert.deepEqual((await owner('/api/calendar'+range)).data.events,[],'workspace ownership does not imply personal attendance');
 assert.deepEqual((await view('/api/calendar'+range)).data.events,[],'workspace visibility does not imply attendance');
 await owner(wp+'/members/'+cu.id,'DELETE');
 await owner(p.path+'/details','PUT',{title:'REVOKED_PRIVATE_TITLE',location:'REVOKED_PRIVATE_LOCATION',description:'新安排'});
 const after=(await creator('/api/calendar'+range)).data.events;
 assert.equal(after.length,1);assert.equal(after[0].id,before[0].id);assert.equal(after[0].start,before[0].start);
 assert.equal(after[0].title,'工作区已定安排');assert.equal(after[0].location,'');assert.equal(after[0].url,null);
 const cal=(await creator('/api/calendar.ics'+range)).data;
 assert.ok(cal.includes('工作区已定安排')&&!cal.includes('REVOKED_PRIVATE'));
});

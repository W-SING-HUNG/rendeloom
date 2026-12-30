import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {busyInput} from '../src/busy.mjs';
import {busyPayload} from '../public/busy-ui.js';

const key=()=>randomBytes(32).toString('hex'),iso=n=>new Date(n).toISOString(),DAY=86400000,MIN=60000;
const baseType={title:'咨询',description:'约定事项',location:'原地点',duration:30,step:15,bufferBefore:15,bufferAfter:15,minNotice:0,horizonDays:30,dailyLimit:0,active:true};
const unfold=s=>s.replace(/\r\n[ \t]/g,'');
const busyData=(start,end,x={})=>({title:'私密家庭安排',timezone:'UTC',start,end,repeatWeeks:1,repeatCount:1,...x});
const bookingData=(start,x={})=>({start,name:'来宾名字',contact:'guest-contact@example.invalid',note:'私人咨询内容',key:key(),...x});
test('bounded repeated busy periods use local clock, reject DST gaps/folds and self-overlap',()=>{
 const now=Date.parse('2027-02-01T00:00Z');
 const good=busyInput(busyData('2027-03-07T14:00:00Z','2027-03-07T15:00:00Z',{timezone:'America/New_York',repeatCount:3}),now);
 assert.deepEqual(good.intervals.map(x=>iso(x.start)),['2027-03-07T14:00:00.000Z','2027-03-14T13:00:00.000Z','2027-03-21T13:00:00.000Z']);
 assert.throws(()=>busyInput(busyData('2027-03-07T07:30:00Z','2027-03-07T08:00:00Z',{timezone:'America/New_York',repeatCount:2}),now),/2027-03-14/);
 assert.throws(()=>busyInput(busyData('2027-10-31T05:30:00Z','2027-10-31T06:00:00Z',{timezone:'America/New_York',repeatCount:2}),Date.parse('2027-09-01T00:00Z')),/2027-11-07/);
 assert.throws(()=>busyInput(busyData('2027-03-01T09:00:00Z','2027-03-09T09:00:00Z',{repeatCount:2}),now),/彼此重叠/);
 const f=new FormData();for(const [k,v] of Object.entries({title:'家庭周会',timezone:'Asia/Shanghai',startDate:'2027-03-01',startTime:'09:00',endDate:'2027-03-01',endTime:'10:30',repeatMode:'weekly',repeatWeeks:'2',repeatCount:'4'}))f.set(k,v);
 const p=busyPayload(f,3);assert.deepEqual(p,{title:'家庭周会',timezone:'Asia/Shanghai',start:'2027-03-01T01:00:00.000Z',end:'2027-03-01T02:30:00.000Z',repeatWeeks:2,repeatCount:4,version:3});
});
async function harness(t){
 const cp=spawn(process.execPath,['server/start.mjs'],{cwd:new URL('../',import.meta.url),env:{...process.env,HOST:'127.0.0.1',PORT:'0',DATABASE_PATH:':memory:',PUBLIC_ORIGIN:''},stdio:['ignore','pipe','pipe']});
 let errors='';cp.stderr.on('data',x=>errors+=x);
 t.after(async()=>{if(cp.exitCode===null){cp.kill('SIGTERM');await once(cp,'exit');}});
 const port=await Promise.race([once(cp.stdout,'data').then(([x])=>Number(String(x).match(/:(\d+)\s*$/)?.[1])),once(cp,'exit').then(()=>{throw Error(errors);})]);
 assert.ok(port);const origin='http://127.0.0.1:'+port;
 const client=()=>{const jar=new Map();return async(path,method='GET',data,status=200)=>{
   const r=await fetch(origin+path,{method,headers:{origin,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},...(data===undefined?{}:{body:JSON.stringify(data)})});
   for(const h of r.headers.getSetCookie()){const m=h.match(/^([^=]+)=([^;]*)/);jar.set(m[1],m[2]);}
   const text=await r.text(),payload=r.headers.get('content-type')?.includes('json')?JSON.parse(text):text;
   if(status!==null)assert.equal(r.status,status,method+' '+path+' '+text+' '+errors);
   return {status:r.status,data:payload};
 };};
 const host=client(),other=client(),guest=client();
 for(const [u,n] of [[host,'host'],[other,'other']]){
   await u('/api/auth/register','POST',{name:n,email:n+'@example.invalid',password:'Long passphrase for testing 739!'},201);
   const s=(await u('/api/availability')).data.schedule;
   await u('/api/availability','PUT',{...s,timezone:'UTC',weekly:Array.from({length:7},()=>[['08:00','20:00']])});
 }
 const date=iso(Date.now()+3*DAY).slice(0,10),next=iso(Date.now()+4*DAY).slice(0,10);
 const stamp=(hh,d=date)=>d+'T'+hh+':00.000Z';
 const makeType=async(u=host,extra={})=>(await u('/api/appointment-types','POST',{...baseType,...extra},201)).data.type;
 const type=await makeType(),otherType=await makeType(other);
 return {host,other,guest,client,type,otherType,date,next,stamp,makeType};
}
test('real HTTP: private busy rules, exact repeat display, cross-resource conflict, optimistic replace and deletion',async t=>{
 const {host,other,guest,type,otherType,date,next,stamp}=await harness(t),path='/api/book/'+type.id;
 const body=busyData(stamp('10:00'),stamp('11:00'),{repeatCount:2});
 const created=(await host('/api/busy-blocks','POST',body,201)).data.block,p='/api/busy-blocks/'+created.id;
 await guest('/api/busy-blocks','GET',undefined,401);await other(p,'GET',undefined,404);
 const detail=(await host(p)).data.block;assert.equal(detail.occurrences.length,2);
 assert.equal(Date.parse(detail.occurrences[1].start)-Date.parse(detail.occurrences[0].start),7*DAY);
 assert.equal((await other('/api/busy-blocks')).data.blocks.length,0);
 const open=(await guest(path+'?from='+date+'&days=1')).data;
 assert.ok(!open.slots.some(x=>x.start===stamp('10:30')));assert.ok(!JSON.stringify(open).includes(body.title));
 assert.ok((await guest('/api/book/'+otherType.id+'?from='+date+'&days=1')).data.slots.some(x=>x.start===stamp('10:30')));
 const overlap=await host('/api/busy-blocks','POST',busyData(stamp('10:30'),stamp('11:00')),409);assert.equal(overlap.data.code,'schedule_conflict');
 assert.equal((await host('/api/busy-blocks')).data.blocks.length,1);
 const changed={...body,title:'更新的私人标签',start:stamp('11:00'),end:stamp('12:00'),version:created.version};
 const updated=(await host(p,'PUT',changed)).data.block;assert.equal(updated.version,2);
 await host(p,'PUT',{...body,version:created.version},409);
 assert.equal((await host(p)).data.block.occurrences[0].start,stamp('11:00'));
 // Both manual busy and confirmed booking block group finalization.
 const pollBody={title:'群组活动',description:'',location:'',timezone:'UTC',duration:30,slots:[stamp('11:30'),stamp('12:30')]};
 const poll=(await host('/api/polls','POST',pollBody,201)).data.poll,pp='/api/polls/'+poll.id;
 await host(pp+'/finalize','POST',{slotId:poll.slots[0].id},409);
 await guest(path,'POST',bookingData(stamp('11:30')),409);
 const booked=(await guest(path,'POST',bookingData(stamp('12:30')),201)).data.booking;
 await host(p,'PUT',{...changed,start:stamp('12:30'),end:stamp('13:00'),version:updated.version},409);
 assert.equal((await host(p)).data.block.occurrences[0].start,stamp('11:00'));
 // Overlapping another new busy rule with the existing confirmed booking is also rejected.
 await host('/api/busy-blocks','POST',busyData(stamp('12:30'),stamp('13:00')),409);
 const cal='/api/calendar?from='+date+'&to='+next+'&timezone=UTC';
 const entries=(await host(cal)).data.events;assert.equal(entries.filter(x=>x.kind==='busy').length,1);assert.equal(entries.find(x=>x.kind==='busy').title,changed.title);
 assert.ok(!(await other(cal)).data.events.some(x=>x.kind==='busy'));
 await host(p,'DELETE',{version:created.version},409);
 await host(p,'DELETE',{version:updated.version});
 await host(pp+'/finalize','POST',{slotId:poll.slots[0].id});
 assert.ok(!(await host(cal)).data.events.some(x=>x.kind==='busy'));
 assert.ok((await host(cal)).data.events.some(x=>x.kind==='booking'&&x.start===booked.start));
});
test('real HTTP: busy creation and booking of the same interval are atomically exclusive',async t=>{
 const {host,guest,type,stamp}=await harness(t),data=busyData(stamp('10:00'),stamp('11:00')),book=bookingData(stamp('10:15'));
 const results=await Promise.all([host('/api/busy-blocks','POST',data,null),guest('/api/book/'+type.id,'POST',book,null)]);
 assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
 const blocks=(await host('/api/busy-blocks')).data.blocks,books=(await host('/api/bookings')).data.bookings;
 assert.equal(blocks.length+books.length,1);
});
test('real HTTP: move preserves reservation, old idempotency, original snapshot and stable calendar identity; erasure revokes keys',async t=>{
 const {host,other,guest,type,date,stamp,makeType}=await harness(t),path='/api/book/'+type.id;
 const start=stamp('09:00'),original=bookingData(start);
 const booking=(await guest(path,'POST',original,201)).data.booking,bp='/api/bookings/'+booking.id;
 const another=await makeType(host,{title:'别的链接'});
 await guest('/api/book/'+another.id,'POST',bookingData(stamp('11:00')),201);
 await host('/api/busy-blocks','POST',busyData(stamp('13:00'),stamp('14:00')),201);
 const oldICS=unfold((await guest(bp+'/calendar.ics','POST',{key:original.key})).data);
 await host(bp+'/guest','DELETE',{},409);await other(bp+'/guest','DELETE',{},404);
 await guest(bp+'/options','POST',{key:key(),from:date,days:1},404);
 const slots=(await guest(bp+'/options','POST',{key:original.key,from:date,days:1})).data;
 assert.ok(slots.slots.some(s=>s.start===start));assert.ok(!slots.slots.some(s=>s.start===stamp('11:00')||s.start===stamp('13:30')));
 await guest(bp+'/reschedule','POST',{key:original.key,start:stamp('11:00'),sequence:0},409);
 assert.equal((await guest(bp+'/access','POST',{key:original.key})).data.booking.start,start);
 // A changed/archived template doesn't rewrite the agreed duration/location/guest details.
 const newType={...baseType,title:'新预约名称',duration:60,bufferBefore:30,bufferAfter:30,dailyLimit:1,version:type.version,active:false};
 await host('/api/appointment-types/'+type.id,'PUT',newType);
 await host('/api/appointment-types/'+type.id,'DELETE',{});
 const options=(await host(bp+'/options','POST',{from:date,days:1})).data;
 assert.equal(options.type.duration,30);assert.equal(options.type.bufferBefore,15);assert.ok(options.slots.some(x=>x.start===stamp('15:00')));
 const target=stamp('15:00'),move={key:original.key,start:target,sequence:booking.sequence};
 const result=(await guest(bp+'/reschedule','POST',move)).data;assert.equal(result.changed,true);
 assert.equal(result.booking.id,booking.id);assert.equal(result.booking.start,target);assert.equal(result.booking.sequence,1);
 assert.equal(Date.parse(result.booking.end)-Date.parse(result.booking.start),30*MIN);assert.equal(result.booking.title,booking.title);assert.equal(result.booking.contact,original.contact);
 assert.equal((await guest(bp+'/reschedule','POST',move)).data.changed,false);
 assert.equal((await guest(bp+'/reschedule','POST',{...move,start:stamp('16:00')},409)).data.code,'update_conflict');
 assert.equal((await guest(path,'POST',original)).data.booking.start,target);
 const after=unfold((await guest(bp+'/calendar.ics','POST',{key:original.key})).data);
 assert.equal(oldICS.match(/^UID:.+$/m)[0],after.match(/^UID:.+$/m)[0]);assert.match(after,/SEQUENCE:1/);assert.match(after,/DTSTART:.*T150000Z/);
 // Old time freed, new time still conflicts across templates.
 assert.ok((await guest('/api/book/'+another.id+'?from='+date+'&days=1')).data.slots.some(x=>x.start===start));
 assert.ok(!(await guest('/api/book/'+another.id+'?from='+date+'&days=1')).data.slots.some(x=>x.start===target));
 await guest(bp+'/cancel','POST',{key:original.key});
 const erased=(await host(bp+'/guest','DELETE',{})).data.booking;
 assert.ok(erased.anonymizedAt);assert.equal(erased.name,'');assert.equal(erased.contact,'');assert.equal(erased.note,'');assert.equal(erased.status,'cancelled');
 const again=(await host(bp+'/guest','DELETE',{})).data.booking;assert.equal(again.anonymizedAt,erased.anonymizedAt);
 await guest(bp+'/access','POST',{key:original.key},410);await guest(bp+'/calendar.ics','POST',{key:original.key},410);
 await guest(bp+'/cancel','POST',{key:original.key},410);await guest(bp+'/reschedule','POST',{...move,sequence:2},410);
 await guest(path+'/receipt','POST',{key:original.key},410);await guest(path,'POST',original,410);
 const history=(await host(bp)).data.booking;assert.equal(history.id,booking.id);assert.equal(history.sequence,2);assert.equal(history.start,target);
});
test('real HTTP: two future bookings trying to move to the same interval, failed mover keeps original',async t=>{
 const {host,guest,type,stamp,makeType}=await harness(t);
 const b=await makeType(host),r1=bookingData(stamp('09:00')),r2=bookingData(stamp('11:00'));
 const a1=(await guest('/api/book/'+type.id,'POST',r1,201)).data.booking,a2=(await guest('/api/book/'+b.id,'POST',r2,201)).data.booking;
 const target=stamp('15:00');
 const all=await Promise.all([guest('/api/bookings/'+a1.id+'/reschedule','POST',{key:r1.key,start:target,sequence:0},null),guest('/api/bookings/'+a2.id+'/reschedule','POST',{key:r2.key,start:target,sequence:0},null)]);
 assert.deepEqual(all.map(x=>x.status).sort(),[200,409]);const losing=all.findIndex(x=>x.status===409),before=[a1,a2][losing];
 const after=(await host('/api/bookings/'+before.id)).data.booking;
 assert.equal(after.start,before.start);assert.equal(after.sequence,0);assert.equal(after.status,'confirmed');
 assert.equal((await host('/api/bookings?status=confirmed')).data.bookings.filter(x=>x.start===target).length,1);
});

test('ended confirmed booking can have guest data erased in the active database while retaining non-personal history and a deny-only digest',async t=>{
 const {openDatabase}=await import('../server/database.mjs'),{createWorker}=await import('../src/worker.mjs'),{createHash}=await import('node:crypto');
 const DB=openDatabase(':memory:'),env={DB,CLIENT_IP:'192.0.2.25'},app=createWorker(async()=>null),origin='https://erasure.example.invalid';
 t.after(()=>DB.close());
 let cookie='';
 const invoke=async(path,method='GET',data,status=200,asOwner=true)=>{
   const r=await app.fetch(new Request(origin+path,{method,headers:{origin,'content-type':'application/json',cookie:asOwner?cookie:''},...(data===undefined?{}:{body:JSON.stringify(data)})}),env,{});
   assert.equal(r.status,status,path+' '+await r.clone().text());for(const x of r.headers.getSetCookie())cookie=x.split(';')[0];
   return r.headers.get('content-type')?.includes('json')?r.json():r.text();
 };
 const user=(await invoke('/api/auth/register','POST',{name:'Record owner',email:'history@example.invalid',password:'Long history password 934'},201)).user;
 const type=(await invoke('/api/appointment-types','POST',baseType,201)).type,secret=key(),digest=createHash('sha256').update('rendeloom:booking-key:v1:'+secret).digest('hex');
 const id='a'.repeat(32),start=Date.now()-2*DAY,end=start+30*MIN,at=iso(start-DAY);
 await DB.prepare(`INSERT INTO bookings(id,type_id,owner_id,key_hash,title,description,location,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,guest_note,created_at,initial_start_ms,updated_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,type.id,user.id,digest,'Past consultation','Agreed notes','Room','UTC',start,end,start-15*MIN,end+15*MIN,'ERASE CANARY NAME','erase-canary@example.invalid','ERASE CANARY NOTES',at,start,at).run();
 const path='/api/bookings/'+id;
 const result=await invoke(path+'/guest','DELETE',{});
 assert.equal(result.booking.status,'confirmed');assert.equal(result.booking.start,iso(start));assert.equal(result.booking.contact,'');assert.ok(result.booking.anonymizedAt);
 const stored=await DB.prepare('SELECT * FROM bookings WHERE id=?').bind(id).first();
 assert.equal(stored.guest_name,'已清除');assert.equal(stored.guest_contact,'已清除');assert.equal(stored.guest_note,'');assert.equal(stored.key_hash,digest);assert.equal(stored.sequence,0);
 assert.ok(!JSON.stringify(stored).includes('CANARY')&&!JSON.stringify(stored).includes('erase-canary'));
 await invoke(path+'/access','POST',{key:secret},410,false);
 await invoke('/api/book/'+type.id+'/receipt','POST',{key:secret},410,false);
});

test('completed bookings retain their confirmed history even when an open page tries to cancel',async t=>{
 const {openDatabase}=await import('../server/database.mjs');
 const {createWorker}=await import('../src/worker.mjs');
 const db=openDatabase(),app=createWorker(async()=>null),origin='https://completed.example.invalid';
 t.after(()=>db.close());
 const request=async(path,method='GET',data,cookie='',lang='en')=>{
  const r=await app.fetch(new Request(origin+path,{method,headers:{origin,cookie,'Content-Type':'application/json','X-RL-Language':lang},...(data===undefined?{}:{body:JSON.stringify(data)})}),{DB:db,CLIENT_IP:'192.0.2.1'});
  const text=await r.text();
  return {status:r.status,data:r.headers.get('content-type').includes('json')?JSON.parse(text):text,headers:r.headers};
 };
 const registered=await request('/api/auth/register','POST',{name:'Fixture host',email:'completed@example.invalid',password:'A long synthetic password 739!'});
 assert.equal(registered.status,201);
 const cookie=registered.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
 const host=(path,m,data,lang)=>request(path,m,data,cookie,lang);
 const rules=(await host('/api/availability')).data.schedule;
 assert.equal((await host('/api/availability','PUT',{...rules,timezone:'UTC',weekly:Array.from({length:7},()=>[['00:00','24:00']]),exceptions:[]})).status,200);
 const type=(await host('/api/appointment-types','POST',{...baseType,bufferBefore:0,bufferAfter:0})).data.type;
 const create=async offset=>{
  const start=iso(Math.ceil((Date.now()+2*3600000)/1800000)*1800000+offset*1800000);
  const body=bookingData(start),res=await request('/api/book/'+type.id,'POST',body);
  assert.equal(res.status,201);
  return {id:res.data.booking.id,path:'/api/bookings/'+res.data.booking.id,body:{key:body.key}};
 };
 const setPeriod=(id,from,to)=>db.prepare('UPDATE bookings SET start_ms=?,end_ms=?,busy_start=?,busy_end=? WHERE id=?').bind(from,to,from,to,id).run();
 const completed=await create(0);
 // Advance the appointment's fixture times to emulate a meeting that ended since the receipt was opened.
 const past=Date.now()-3600000;
 await setPeriod(completed.id,past-1800000,past);
 const before=await host(completed.path+'/calendar.ics');
 for (const [result,expected] of [
  [await request(completed.path+'/cancel','POST',completed.body,'','zh-CN'),'已结束的预约不能取消。'],
  [await request(completed.path+'/cancel','POST',completed.body,'','en'),'Completed appointments cannot be cancelled.'],
  [await host(completed.path+'/cancel','POST',{},'en'),'Completed appointments cannot be cancelled.'],
 ]){
  assert.equal(result.status,409);assert.equal(result.data.code,'booking_not_cancellable');
  assert.equal(result.data.error,expected);
 }
 const unchanged=(await host(completed.path)).data.booking;
 assert.equal(unchanged.status,'confirmed');assert.equal(unchanged.sequence,0);assert.equal(unchanged.cancelledAt,null);
 assert.equal((await host(completed.path+'/calendar.ics')).data,before.data);
 assert.equal((await request(completed.path+'/cancel','POST',{key:key()})).status,404);
 assert.equal((await host(completed.path+'/guest','DELETE',{})).status,200);
 assert.equal((await request(completed.path+'/cancel','POST',completed.body)).status,410);

 const underway=await create(1);
 // In-progress appointments can still be cancelled, matching the existing interface.
 const start=Date.now()-600000;
 await setPeriod(underway.id,start,start+1800000);
 const cancellation=await request(underway.path+'/cancel','POST',underway.body);
 assert.equal(cancellation.status,200);assert.equal(cancellation.data.booking.status,'cancelled');
 assert.equal(cancellation.data.booking.sequence,1);
 await setPeriod(underway.id,past-1800000,past);
 // Retries after the original appointment ends do not increment its revision again.
 for(const r of [await request(underway.path+'/cancel','POST',underway.body),await host(underway.path+'/cancel','POST',{})]){
  assert.equal(r.status,200);assert.equal(r.data.booking.status,'cancelled');assert.equal(r.data.booking.sequence,1);
 }
});

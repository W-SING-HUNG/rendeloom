import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
const key=()=>randomBytes(32).toString('hex'),iso=d=>new Date(d).toISOString(),day=86400000;
const appointment={title:'咨询时段',description:'准备资料。',location:'B座;二楼',duration:30,step:15,bufferBefore:15,bufferAfter:15,minNotice:0,horizonDays:14,dailyLimit:0,active:true};
function payload(start,extra={}){return {start,name:'测试来宾',contact:'private-guest@example.invalid',note:'私密备注',key:key(),...extra};}
const unfold=s=>s.replace(/\r\n[ \t]/g,'');
async function harness(t){
 const cp=spawn(process.execPath,['server/start.mjs'],{cwd:new URL('../',import.meta.url),env:{...process.env,HOST:'127.0.0.1',PORT:'0',DATABASE_PATH:':memory:',PUBLIC_ORIGIN:''},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{if(cp.exitCode===null){cp.kill('SIGTERM');await once(cp,'exit');}});
 let logs='';cp.stderr.on('data',d=>logs+=d);
 const port=await Promise.race([once(cp.stdout,'data').then(([x])=>Number(String(x).match(/:(\d+)\s*$/)?.[1])),once(cp,'exit').then(()=>{throw Error('Server terminated: '+logs);})]);
 assert.ok(port);const origin='http://127.0.0.1:'+port;
 const client=()=>{const cookies=new Map();return async(path,method='GET',data,status=200,requestOrigin=origin)=>{
   const r=await fetch(origin+path,{method,headers:{origin:requestOrigin,'Content-Type':'application/json',cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')},...(data===undefined?{}:{body:JSON.stringify(data)})});
   for(const h of r.headers.getSetCookie()){const m=h.match(/^([^=]+)=([^;]*)/);cookies.set(m[1],m[2]);}
   const text=await r.text(),value=r.headers.get('content-type')?.includes('application/json')?JSON.parse(text):text;
   if(status!==null)assert.equal(r.status,status,path+' '+method+' '+text);
   return {status:r.status,data:value,headers:r.headers};
 };};
 const host=client(),other=client(),guest=client();
 for(const [c,name] of [[host,'first'],[other,'second']])await c('/api/auth/register','POST',{name,email:name+'@example.invalid',password:'A-long-passphrase-2028'},201);
 for(const c of [host,other]){
   const s=(await c('/api/availability')).data.schedule;
   assert.equal(s.version,0);const a={...s,timezone:'UTC',weekly:Array.from({length:7},()=>[['08:00','18:00']]),exceptions:[]};
   assert.equal((await c('/api/availability','PUT',a)).data.schedule.version,1);
 }
 const date=iso(Date.now()+3*day).slice(0,10);
 const stamp=time=>date+'T'+time+':00.000Z';
 const create=async(c=host,a=appointment)=>(await c('/api/appointment-types','POST',a,201)).data.type;
 return {host,other,guest,client,date,stamp,create};
}
test('real HTTP: private guest receipt, cross-template reservation race, idempotent cancellation/calendar, archive',async t=>{
 const {host,other,guest,create,date,stamp}=await harness(t);
 const a=await create(),b=await create(host,{...appointment,title:'另一个预约类型'}),c=await create(other);
 const pa='/api/book/'+a.id,pb='/api/book/'+b.id,pc='/api/book/'+c.id;
 const publicData=(await guest(pa+'?from='+date+'&days=1')).data;
 assert.equal(publicData.timezone,'UTC');assert.ok(publicData.slots.some(s=>s.start===stamp('09:00')));
 assert.ok(!('owner_id' in publicData.type));
 const inputA=payload(stamp('09:00')),inputB=payload(stamp('09:00'));
 const both=await Promise.all([guest(pa,'POST',inputA,null),guest(pb,'POST',inputB,null)]);
 assert.deepEqual(both.map(x=>x.status).sort(),[201,409]);
 const i=both.findIndex(x=>x.status===201),winner=both[i].data,loser=both[1-i].data;
 assert.equal(loser.code,'slot_unavailable');
 const request=[inputA,inputB][i],path=[pa,pb][i],book=winner.booking,bookingPath='/api/bookings/'+book.id;
 assert.equal((await guest(path+'/receipt','POST',{key:request.key})).data.booking.id,book.id);
 assert.equal((await guest(path+'/receipt','POST',{},400)).data.code,'validation');
 await guest(path+'/receipt?key='+request.key,'GET',undefined,405);
 assert.equal((await guest(path+'/receipt','POST',{key:key()},404)).data.code,'receipt_not_found');
 assert.equal((await guest(pc+'/receipt','POST',{key:request.key},404)).data.code,'receipt_not_found');
 assert.equal(winner.managePath,'/booking/'+book.id+'#key='+request.key);
 assert.equal((await guest(path,'POST',request)).data.booking.id,book.id);
 assert.equal((await guest(path,'POST',{...request,note:'不同意向'},409)).data.code,'key_reused');
 // A different owner may still accept the same time.
 await guest(pc,'POST',payload(stamp('09:00')),201);
 // No simultaneous or buffer-only overlap, including on a sibling appointment link.
 for(const p of [pa,pb]){
   const visible=(await guest(p+'?from='+date+'&days=1')).data;
   assert.ok(!JSON.stringify(visible).includes('private-guest'));assert.ok(!JSON.stringify(visible).includes(book.id));
   assert.ok(!visible.slots.some(s=>s.start===stamp('09:00')||s.start===stamp('09:45')));
 }
 assert.equal((await guest(pa,'POST',payload(stamp('09:45')),409)).data.code,'slot_unavailable');
 // 09:00 plus duration30 and symmetric buffers occupies 08:45–09:45, so 10:00 start can touch safely.
 const adjacent=await guest(pa,'POST',payload(stamp('10:00')),201);assert.equal(adjacent.data.booking.start,stamp('10:00'));
 await guest('/api/bookings','GET',undefined,401);await other(bookingPath,'GET',undefined,404);
 await guest(bookingPath+'/access','POST',{key:key()},404);
 assert.equal((await guest(bookingPath+'/access','POST',{key:request.key})).data.booking.contact,request.contact);
 assert.equal((await host(bookingPath)).data.booking.id,book.id);
 const hostList=(await host('/api/bookings')).data.bookings;assert.equal(hostList.length,2);assert.ok(hostList.every(x=>x.contact===request.contact));
 const before=unfold((await guest(bookingPath+'/calendar.ics','POST',{key:request.key})).data);
 assert.match(before,/STATUS:CONFIRMED/);assert.match(before,/SEQUENCE:0/);assert.ok(!before.includes(request.key)&&!before.includes(request.contact)&&!before.includes(request.note));
 await other(bookingPath+'/cancel','POST',{key:key()},404);
 const cancelled=(await guest(bookingPath+'/cancel','POST',{key:request.key})).data.booking;
 assert.equal(cancelled.status,'cancelled');
 await host(bookingPath+'/cancel','POST',{});
 const after=unfold((await host(bookingPath+'/calendar.ics')).data);
 assert.match(after,/STATUS:CANCELLED/);assert.match(after,/SEQUENCE:1/);assert.equal(before.match(/^UID:.+$/m)[0],after.match(/^UID:.+$/m)[0]);
 assert.equal((await guest(path,'POST',request)).data.booking.status,'cancelled');
 // Cancelling releases the original interval even while the other adjacent appointment persists.
 assert.ok((await guest(path+'?from='+date+'&days=1')).data.slots.some(x=>x.start===stamp('09:00')));
 const winnerType=i===0?a:b;
 await host('/api/appointment-types/'+winnerType.id,'DELETE',{});
 await guest(path,'GET',undefined,404);assert.equal((await guest(path,'POST',request)).data.booking.status,'cancelled');
 assert.equal((await guest(path+'/receipt','POST',{key:request.key})).data.booking.status,'cancelled');
 assert.equal((await host(bookingPath)).data.booking.id,book.id);
 const idem=payload(stamp('15:00'));const repeated=await Promise.all([guest(pc,'POST',idem,null),guest(pc,'POST',idem,null)]);
 assert.deepEqual(repeated.map(x=>x.status).sort(),[200,201]);assert.equal(repeated[0].data.booking.id,repeated[1].data.booking.id);
 assert.equal((await guest(pc+'/receipt','POST',{key:idem.key})).data.booking.id,repeated[0].data.booking.id);
});
test('real HTTP: confirmed appointment and cancelled calendar record share identity but release calendar occupancy',async t=>{
 const {host,other,guest,stamp,create}=await harness(t);
 const a=await create(),data=payload(stamp('13:00'));
 const confirmed=(await guest('/api/book/'+a.id,'POST',data,201)).data.booking;
 const path='/api/bookings/'+confirmed.id,calendar=path+'/calendar.ics';
 const property=(content,name)=>unfold(content).match(new RegExp('^'+name+':([^\\r\\n]+)','m'))?.[1];
 const check=async(status,transp,sequence)=>{
   const [ownerFile,guestFile]=await Promise.all([host(calendar),guest(calendar,'POST',{key:data.key})]);
   assert.match(ownerFile.headers.get('content-type'),/^text\/calendar/);
   assert.equal(ownerFile.data,guestFile.data);
   const content=ownerFile.data;
   assert.equal(property(content,'STATUS'),status);
   assert.equal(property(content,'TRANSP'),transp);
   assert.equal(property(content,'SEQUENCE'),String(sequence));
   assert.match(property(content,'UID'),/^[a-f0-9]{64}@rendeloom$/);
   assert.match(property(content,'DTSTAMP'),/^\d{8}T\d{6}Z$/);
   assert.ok(!content.includes(data.key)&&!content.includes(data.contact)&&!content.includes(data.note));
   return content;
 };
 await other(calendar,'GET',undefined,404);
 await guest(calendar,'POST',{key:key()},404);
 const before=await check('CONFIRMED','OPAQUE',0);
 const cancelled=(await host(path+'/cancel','POST',{})).data.booking;
 assert.equal(cancelled.status,'cancelled');
 const after=await check('CANCELLED','TRANSPARENT',1);
 for(const name of ['UID','DTSTART','DTEND'])assert.equal(property(after,name),property(before,name));
 assert.ok(property(after,'DTSTAMP')>=property(before,'DTSTAMP'));
});
test('real HTTP: profile/type update CAS, exact date exceptions, daily cap and immutable confirmed booking',async t=>{
 const {host,other,guest,date,stamp,create}=await harness(t);const a=await create(host,{...appointment,dailyLimit:1}),path='/api/book/'+a.id;
 const initial=(await host('/api/availability')).data.schedule;
 const changed={...initial,exceptions:[{date,windows:[['09:00','12:00']]}]};
 assert.equal((await host('/api/availability','PUT',changed)).data.schedule.version,2);
 await host('/api/availability','PUT',changed,409);
 await guest('/api/availability','GET',undefined,401);
 const v=(await guest(path+'?from='+date+'&days=1')).data;
 assert.ok(v.slots.every(s=>s.start>=stamp('09:15')&&s.end<=stamp('11:45')));
 await guest(path+'?from=2027-02-30','GET',undefined,400);
 await guest(path+'?days=15','GET',undefined,400);
 await guest(path,'POST',payload(stamp('09:00')),409);
 const one=payload(v.slots[0].start);const first=(await guest(path,'POST',one,201)).data.booking;
 assert.equal((await guest(path+'?from='+date+'&days=1')).data.slots.length,0);
 assert.equal((await guest(path,'POST',payload(stamp('11:00')),409)).data.code,'slot_unavailable');
 const next={...appointment,title:'修改后的预约模板',active:false,dailyLimit:1,version:a.version};
 await other('/api/appointment-types/'+a.id,'PUT',next,404);
 assert.equal((await host('/api/appointment-types/'+a.id,'PUT',next)).data.type.version,2);
 await host('/api/appointment-types/'+a.id,'PUT',next,409);
 await guest(path,'GET',undefined,404);
 assert.equal((await host('/api/bookings/'+first.id)).data.booking.title,'咨询时段');
 assert.equal((await guest(path,'POST',one)).data.booking.id,first.id);
 // Completely closing that date does not silently cancel a previously confirmed reservation.
 const sc=(await host('/api/availability')).data.schedule;
 await host('/api/availability','PUT',{...sc,exceptions:[{date,windows:[]}]});
 assert.equal((await guest('/api/bookings/'+first.id+'/access','POST',{key:one.key})).data.booking.status,'confirmed');
 await host('/api/bookings/'+first.id+'/cancel','POST',{});
 assert.equal((await host('/api/bookings?status=confirmed')).data.bookings.length,0);
 assert.equal((await host('/api/bookings?status=cancelled')).data.bookings.length,1);
});
test('real HTTP: new booking network admission limit does not prevent receipt recovery or cancellation',async t=>{
 const {host,guest,date,stamp,create}=await harness(t);
 const a=await create(host,{...appointment,duration:5,step:5,bufferBefore:0,bufferAfter:0}),path='/api/book/'+a.id;
 const first=stamp('09:00');const requests=Array.from({length:25},(_,i)=>payload(iso(Date.parse(first)+i*300000)));
 let booking;
 for(let i=0;i<24;i++){const r=await guest(path,'POST',requests[i],201);if(!i)booking=r.data.booking;}
 const blocked=await guest(path,'POST',requests[24],429);assert.equal(blocked.data.code,'rate_limited');assert.ok(Number(blocked.headers.get('retry-after'))>0);
 assert.equal((await guest(path,'POST',requests[0])).data.booking.id,booking.id);
 assert.equal((await guest('/api/bookings/'+booking.id+'/cancel','POST',{key:requests[0].key})).data.booking.status,'cancelled');
});

test('first appointment type initializes browser timezone only if current owner has no rule, receipt absence never creates booking',async t=>{
 const {host,guest,client,create}=await harness(t);
 const third=client();await third('/api/auth/register','POST',{name:'Third',email:'third@example.invalid',password:'Another secure passphrase 384'},201);
 const a=await create(third,{...appointment,timezone:'Asia/Kathmandu'});
 const initial=(await third('/api/availability')).data.schedule;
 assert.equal(initial.timezone,new Intl.DateTimeFormat('en',{timeZone:'Asia/Kathmandu'}).resolvedOptions().timeZone);
 assert.equal(initial.version,0);
 await create(third,{...appointment,timezone:'America/New_York'});
 assert.equal((await third('/api/availability')).data.schedule.timezone,initial.timezone);
 await create(host,{...appointment,timezone:'America/New_York'});
 assert.equal((await host('/api/availability')).data.schedule.timezone,'UTC');
 const before=await guest('/api/book/'+a.id+'/receipt','POST',{key:key()},404);assert.equal(before.data.code,'receipt_not_found');
 assert.equal((await third('/api/bookings')).data.bookings.length,0);
 const fourth=client();await fourth('/api/auth/register','POST',{name:'Fourth',email:'fourth@example.invalid',password:'Another secure passphrase 395'},201);
 await create(fourth);assert.equal((await fourth('/api/availability')).data.schedule.timezone,'UTC');
});

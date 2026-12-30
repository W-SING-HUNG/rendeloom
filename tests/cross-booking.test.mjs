import {modernBallotBody} from './modern-response.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';

const base='https://schedule.test',MIN=60_000;
function setup(t){
 const db=openDatabase(':memory:'),app=createWorker(async()=>null);t.after(()=>db.close());let ip=20;
 function client(){
  const addr='198.51.100.'+ip++,jar=new Map();
  return async function send(path,method='GET',data,expect=[200,201]){
  data=await modernBallotBody(path,method,data,async event=>(await send(event)).data);
    const r=await app.fetch(new Request(base+path,{method,headers:{origin:base,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},...(data===undefined?{}:{body:JSON.stringify(data)})}),{DB:db,CLIENT_IP:addr},{});
    for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');jar.set(p.slice(0,i),p.slice(i+1));}
    const body=await r.text();assert.ok(expect.includes(r.status),method+' '+path+' returned '+r.status+' '+body.slice(0,250));
    return {status:r.status,data:r.headers.get('content-type')?.includes('json')?JSON.parse(body):body};
  };
 }
 return {client};
}
const key=()=>randomBytes(32).toString('hex');
const name='预约使用者',contact='synthetic@example.test',note='备注';
const at=(day,minute)=>new Date(Date.parse(day+'T00:00:00Z')+minute*MIN).toISOString();
async function accountAndType(host){
 const password='Reservation_Compass-99';
 await host('/api/auth/register','POST',{name:'主办人',email:'reservation@example.test',password});
 const initial=(await host('/api/availability')).data.schedule;
 await host('/api/availability','PUT',{timezone:'UTC',weekly:Array.from({length:7},()=>[['00:00','24:00']]),exceptions:[],version:initial.version});
 return (await host('/api/appointment-types','POST',{title:'预约咨询',description:'',location:'',duration:30,step:15,bufferBefore:0,bufferAfter:15,minNotice:0,horizonDays:30,dailyLimit:0,active:true})).data.type;
}
async function makePoll(host,day,mins){
 const poll=(await host('/api/polls','POST',{title:'多人活动',timezone:'UTC',duration:30,slots:mins.map(m=>at(day,m))})).data.poll;
 return {path:'/api/polls/'+poll.id,ids:poll.slots.map(s=>s.id)};
}
async function makeSeries(host,day,mins){
 const {id}=(await host('/api/series','POST',{title:'多场活动',timezone:'UTC',duration:30,sessionCount:2,slots:mins.map(m=>at(day,m))})).data;
 const path='/api/series/'+id;
 const series=(await host(path)).data.series;
 return {path,ids:series.slots.map(s=>s.id),revision:series.revision};
}
const tomorrow=()=>new Date(Date.now()+2*86400_000).toISOString().slice(0,10);
const reserve=(guest,path,start,expect)=>guest(path,'POST',{start,name,contact,note,key:key()},expect);

test('bookings, polls and series share the same host commitment timeline in both directions',async t=>{
 const {client}=setup(t),host=client(),guest=client();
 const type=await accountAndType(host),path='/api/book/'+type.id,day=tomorrow();
 const request={start:at(day,0),name,contact,note,key:key()};
 const confirmed=(await guest(path,'POST',request)).data;
 assert.equal(confirmed.booking.status,'confirmed');
 // Meeting ended at 00:30, but its 15-minute after-buffer is still occupied.
 const p=await makePoll(host,day,[30,45,120]);
 assert.deepEqual((await host(p.path)).data.blockedSlots,[p.ids[0]]);
 assert.ok(!('blockedSlots' in (await guest(p.path)).data));
 await host(p.path+'/finalize','POST',{slotId:p.ids[0]},[409]);
 await host(p.path+'/finalize','POST',{slotId:p.ids[1]});
 assert.equal((await host(p.path)).data.poll.finalSlotId,p.ids[1]);
 await reserve(guest,path,at(day,45),[409]);
 const q=await makeSeries(host,day,[45,90,150,240]);
 const seriesGuest=(await guest(q.path)).data;
 await guest(q.path+'/ballot','PUT',{name:'答复者',choices:Object.fromEntries(seriesGuest.series.slots.map(x=>[x.id,'yes']))});
 const qNow=(await host(q.path)).data;
 q.revision=qNow.series.revision;
 assert.deepEqual(qNow.blockedSlots,[q.ids[0]]);
 assert.ok(!qNow.result.slotIds.includes(q.ids[0]));
 assert.ok(!('blockedSlots' in (await guest(q.path)).data));
 await host(q.path+'/finalize','POST',{slotIds:[q.ids[0],q.ids[2]],revision:q.revision},[409]);
 await host(q.path+'/finalize','POST',{slotIds:[q.ids[1],q.ids[2]],revision:q.revision});
 const pub=(await guest(path+'?from='+day+'&days=1')).data.slots.map(s=>s.start);
 assert.ok(!pub.includes(at(day,45))&&!pub.includes(at(day,90))&&!pub.includes(at(day,150)));
 assert.ok(pub.includes(at(day,180)),'touching group end is acceptable for the next unbuffered start');
 await reserve(guest,path,at(day,150),[409]);
 // Anonymous cancellation privately releases only the first booking; group commitments persist.
 await guest('/api/bookings/'+confirmed.booking.id+'/cancel','POST',{key:request.key});
 const reopened=(await guest(path+'?from='+day+'&days=1')).data.slots.map(s=>s.start);
 assert.ok(reopened.includes(at(day,0)));assert.ok(!reopened.includes(at(day,45)));
});

test('same host poll/booking and series/booking races admit only one commitment',async t=>{
 const {client}=setup(t),host=client(),g=client(),g2=client();
 const type=await accountAndType(host),path='/api/book/'+type.id,day=tomorrow();
 const p=await makePoll(host,day,[0,120]),s=await makeSeries(host,day,[180,240,300]);
 const raceA=await Promise.all([reserve(g,path,at(day,0),[201,409]),
 host(p.path+'/finalize','POST',{slotId:p.ids[0]},[200,409])]);
 assert.equal(raceA.filter(r=>r.status===409).length,1);
 const raceB=await Promise.all([reserve(g2,path,at(day,180),[201,409]),host(s.path+'/finalize','POST',{slotIds:[s.ids[0],s.ids[1]],revision:s.revision},[200,409])]);
 assert.equal(raceB.filter(r=>r.status===409).length,1);
 const [pv,sv,bv]=await Promise.all([host(p.path),host(s.path),host('/api/bookings')]);
 const booked=bv.data.bookings.filter(b=>b.status==='confirmed').map(b=>b.start);
 assert.notEqual(pv.data.poll.status==='final',booked.includes(at(day,0)));
 assert.notEqual(sv.data.series.status==='final',booked.includes(at(day,180)));
});

test('a poll and series cannot both finalize an overlapping creator commitment concurrently',async t=>{
 const {client}=setup(t),host=client();
 await accountAndType(host);
 const day=tomorrow(),p=await makePoll(host,day,[0,120]),s=await makeSeries(host,day,[0,60,180]);
 const race=await Promise.all([host(p.path+'/finalize','POST',{slotId:p.ids[0]},[200,409]),
 host(s.path+'/finalize','POST',{slotIds:[s.ids[0],s.ids[1]],revision:s.revision},[200,409])]);
 assert.equal(race.filter(r=>r.status===200).length,1);
 const pv=(await host(p.path)).data,sv=(await host(s.path)).data;
 assert.notEqual(pv.poll.status==='final',sv.series.status==='final');
});

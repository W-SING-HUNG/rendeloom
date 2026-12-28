import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.mjs';
import { createWorker } from '../src/worker.mjs';

function fixture(t){
 const db=openDatabase(':memory:'),worker=createWorker(async()=>null);
 t.after(()=>db.close());let idx=1;
 function client(){
  const jar=new Map(),ip='192.0.2.'+idx++;
  return async(path,method='GET',body,statuses=[200,201],extra={})=>{
   const base='https://test.example.test',headers={origin:base,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...extra};
   const r=await worker.fetch(new Request(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,CLIENT_IP:ip},{});
   for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');jar.set(p.slice(0,i),p.slice(i+1));}
   const text=await r.text();assert.ok(statuses.includes(r.status),method+' '+path+' status '+r.status+' '+text.slice(0,300));
   return {status:r.status,value:r.headers.get('content-type')?.includes('json')?JSON.parse(text):text,headers:r.headers};
  };
 }
 return {db,client};
}
const password='Snowcap-Forest_38#';
const register=(user,name)=>user('/api/auth/register','POST',{name,email:name+'@example.test',password});
function baseSeries(){
 const ts=Date.now()+14*86400_000;
 const iso=h=>new Date(ts+h*3600_000).toISOString();
 return {title:'茶, 读; 书 & 聊天',description:'多场活动',location:'河畔, A室',timezone:'America/New_York',duration:60,
  sessionCount:2,slots:[iso(0),iso(.5),iso(2),iso(3),iso(6)]};
}
const unfold=s=>s.replace(/\r\n[ \t]/g,'');
function eventSignatures(s){
 return [...unfold(s).matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT/g)].map(x=>Object.fromEntries(x[1].split('\r\n').filter(l=>/^(UID|SEQUENCE|DTSTART|DTEND|SUMMARY):/.test(l)).map(l=>[l.slice(0,l.indexOf(':')),l.slice(l.indexOf(':')+1)])));
}
function checkPrivate(view,names,pids){
 assert.equal(view.isOwner,false);
 assert.ok(!view.people);
 assert.ok(!view.result?.coverage);
 const text=JSON.stringify(view);
 for(const n of [...names,...pids])assert.ok(!text.includes(n),'privacy: '+n);
}

test('series lifecycle: anonymous response isolation, required member priority, stale finalize, calendar, reopening and deletion',async t=>{
 const {client}=fixture(t),host=client(),outside=client(),first=client(),second=client(),fresh=client();
 await register(host,'series-host');await register(outside,'series-outside');
 const a=baseSeries();
 const create=(await host('/api/series','POST',a)).value;
 const path='/api/series/'+create.id;
 const initial=(await host(path)).value;
 const ids=initial.series.slots.map(x=>x.id),nameA='PRIVATE_GUEST_CEDAR',nameB='PRIVATE_GUEST_BIRCH';
 await first(path);await second(path);
 await fresh(path+'/calendar.ics','GET',undefined,[409]);
 const ballot=(name,vals)=>({name,choices:Object.fromEntries(ids.map((id,i)=>[id,vals[i]]))});
 const voteA=ballot(nameA,['no','yes','yes','no','maybe']);
 const voteB=ballot(nameB,['yes','no','maybe','yes','yes']);
 await first(path+'/ballot','PUT',voteA);
 await second(path+'/ballot','PUT',voteB);
 const manager=(await host(path)).value;
 const pids=manager.people.map(p=>p.id),pidA=manager.people.find(p=>p.name===nameA).id;
 assert.equal(manager.series.responseCount,2);assert.equal(manager.result.coverage.length,2);
 checkPrivate((await fresh(path)).value,[nameA,nameB],pids);
 checkPrivate((await outside(path)).value,[nameA,nameB],pids);
 const own=(await first(path)).value;assert.equal(own.mine.id,pidA);assert.equal(own.result.mine.id,pidA);
 checkPrivate(own,[nameB],pids.filter(p=>p!==pidA));
 await outside(path+'/people/'+pidA,'PUT',{required:true},[403,404]);
 await first(path+'/people/'+pidA,'PUT',{required:true},[401,403,404]);
 await host(path+'/people/'+pidA,'PUT',{required:true});
 const updated=(await host(path)).value;
 assert.equal(updated.result.requiredNo,0);
 assert.ok(updated.result.slotIds.includes(ids[1]));
 assert.ok(updated.result.slotIds.includes(ids[2]));
 await host(path+'/finalize','POST',{slotIds:updated.result.slotIds,revision:manager.series.revision},[409]);
 await host(path+'/finalize','POST',{slotIds:[ids[0],ids[1]],revision:updated.series.revision},[400]);
 await host(path+'/finalize','POST',{slotIds:[ids[0],ids[0]],revision:updated.series.revision},[400]);
 await host(path+'/finalize','POST',{slotIds:updated.result.slotIds,revision:updated.series.revision},[403],{origin:'https://outside.example.test'});
 await outside(path+'/finalize','POST',{slotIds:updated.result.slotIds,revision:updated.series.revision},[403,404]);
 await host(path+'/finalize','POST',{slotIds:updated.result.slotIds,revision:updated.series.revision});
 const done=(await host(path)).value;
 assert.equal(done.series.status,'final');assert.deepEqual(done.series.finalSlots,updated.result.slotIds);
 await second(path+'/ballot','PUT',voteB,[409]);
 await second(path+'/ballot','DELETE',undefined,[409]);
 const r=await fresh(path+'/calendar.ics'),ics=r.value;
 assert.match(r.headers.get('content-type'),/^text\/calendar/);
 assert.ok(!/(?<!\r)\n/.test(ics));
 assert.ok(ics.split('\r\n').every(s=>Buffer.byteLength(s)<=75));
 assert.ok(!ics.includes(nameA)&&!ics.includes(nameB)&&!ics.includes('@example.test'));
 const firstCal=eventSignatures(ics);assert.equal(firstCal.length,2);assert.equal(new Set(firstCal.map(e=>e.UID)).size,2);
 assert.ok(firstCal.every(e=>e.SEQUENCE==='1'&&e.SUMMARY.includes('茶\\, 读\\; 书 & 聊天')));
 const patch={title:'优化后的系列名称',location:'新地点',description:'新安排',revision:done.series.revision};
 await outside(path+'/details','PUT',patch,[403,404]);
 await host(path+'/details','PUT',{...patch,revision:done.series.revision-1},[409]);
 await host(path+'/details','PUT',patch);
 const edited=(await host(path)).value;
 assert.equal(edited.series.title,patch.title);assert.equal(edited.series.location,patch.location);
 assert.equal(edited.series.responseCount,done.series.responseCount);
 const editedCal=eventSignatures((await fresh(path+'/calendar.ics')).value);
 assert.deepEqual(editedCal.map(e=>e.UID),firstCal.map(e=>e.UID));assert.ok(editedCal.every(e=>e.SEQUENCE==='2'&&e.SUMMARY.includes(patch.title)));
 await host(path+'/details','PUT',{...patch,revision:edited.series.revision});
 assert.ok(eventSignatures((await fresh(path+'/calendar.ics')).value).every(e=>e.SEQUENCE==='2'));
 await host(path+'/reopen','POST',{});
 await second(path+'/ballot','DELETE');
 const reopened=(await host(path)).value;assert.equal(reopened.series.status,'open');assert.equal(reopened.series.responseCount,1);
 await fresh(path+'/calendar.ics','GET',undefined,[409]);
 const moved=[ids[2],ids[3]];
 await host(path+'/finalize','POST',{slotIds:moved,revision:reopened.series.revision});
 const secondCal=eventSignatures((await fresh(path+'/calendar.ics')).value);
 assert.deepEqual(secondCal.map(e=>e.UID),firstCal.map(e=>e.UID));assert.ok(secondCal.every(e=>e.SEQUENCE==='3'));
 assert.notDeepEqual(secondCal.map(e=>e.DTSTART),firstCal.map(e=>e.DTSTART));
 await outside(path,'DELETE',undefined,[403,404]);
 await host(path,'DELETE');
 await fresh(path,'GET',undefined,[404]);
});

test('series: invalid or overlapping creation rejected; concurrent answer and stale finalize cannot both commit',async t=>{
 const {client}=fixture(t),host=client(),guest=client();
 await register(host,'race-host');
 const a=baseSeries();
 await host('/api/series','POST',{...a,slots:[a.slots[0],a.slots[0],a.slots[1]]},[400]);
 await host('/api/series','POST',{...a,duration:1440,slots:a.slots.slice(0,3)},[400]);
 await host('/api/series','POST',{...a,timezone:'Mars/Base'},[400]);
 const {id}=(await host('/api/series','POST',a)).value;
 const path='/api/series/'+id;
 await guest(path);
 const snapshot=(await host(path)).value,ids=snapshot.series.slots.map(s=>s.id);
 const request={name:'Racing guest',choices:Object.fromEntries(ids.map(id=>[id,'yes']))};
 const results=await Promise.all([
   guest(path+'/ballot','PUT',request,[200,409]),
   host(path+'/finalize','POST',{slotIds:[ids[0],ids[2]],revision:snapshot.series.revision},[200,409])
 ]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409],'exactly one write can commit');
 const after=(await host(path)).value;
 if(results[0].status===200){assert.equal(after.series.status,'open');assert.equal(after.series.responseCount,1);}
 else{assert.equal(after.series.status,'final');assert.equal(after.series.responseCount,0);}
});

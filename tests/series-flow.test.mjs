import {modernBallotBody} from './modern-response.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.mjs';
import { createWorker } from '../src/worker.mjs';

function fixture(t){
 const db=openDatabase(':memory:'),worker=createWorker(async()=>null);
 t.after(()=>db.close());let idx=1;
 function client(){
  const jar=new Map(),ip='192.0.2.'+idx++;
  return async function send(path,method='GET',body,statuses=[200,201],extra={},database=db){
  body=await modernBallotBody(path,method,body,async event=>(await send(event,'GET',undefined,[200],{},db)).value);
   const base='https://test.example.test',headers={origin:base,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...extra};
   const r=await worker.fetch(new Request(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:database,CLIENT_IP:ip},{});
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
 const request={name:'Racing guest',responseId:null,choices:Object.fromEntries(ids.map(id=>[id,'yes']))};
 const results=await Promise.all([
   guest(path+'/ballot','PUT',request,[200,409]),
   host(path+'/finalize','POST',{slotIds:[ids[0],ids[2]],revision:snapshot.series.revision},[200,409])
 ]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409],'exactly one write can commit');
 const after=(await host(path)).value;
 if(results[0].status===200){assert.equal(after.series.status,'open');assert.equal(after.series.responseCount,1);}
 else{assert.equal(after.series.status,'final');assert.equal(after.series.responseCount,0);}
});

test('series candidate revisions preserve prior votes and disclose unanswered choices without recommending them',async t=>{
 const {db,client}=fixture(t),host=client(),a=client(),b=client(),outsider=client();
 await register(host,'revision-host');await register(outsider,'revision-outsider');
 const input=baseSeries();
 const p='/api/series/'+(await host('/api/series','POST',input)).value.id;
 const before=(await host(p)).value;
 const original=before.series.slots, first=original[0];
 const choices=Object.fromEntries(original.map(s=>[s.id,'yes']));
 await a(p);await b(p);
 await a(p+'/ballot','PUT',{name:'Required person',choices,candidateRevision:1});
 await b(p+'/ballot','PUT',{name:'Second person',choices,candidateRevision:1});
 const initial=(await host(p)).value;
 const required=initial.people.find(x=>x.name==='Required person');
 await host(p+'/people/'+required.id,'PUT',{required:true});
 const start=new Date(Date.parse(original.at(-1).start)+86400_000).toISOString();
 const next={revision:1,add:[start],remove:[first.id]};
 await outsider(p+'/candidates','PUT',next,[403,404]);
 const changed=await host(p+'/candidates','PUT',next);
 assert.equal(changed.value.candidateRevision,2);
 const fresh=(await host(p)).value,id=fresh.series.slots.find(s=>s.start===start).id;
 assert.equal(fresh.people.length,2);
 assert.equal(fresh.people.find(x=>x.id===required.id).required,true);
 assert.equal(fresh.series.completeResponseCount,0);
 assert.equal(fresh.series.pendingResponseCount,2);
 assert.deepEqual(fresh.series.withdrawnSlots.map(s=>s.id),[first.id]);
 assert.equal(fresh.ranking.find(s=>s.slotId===id).unanswered,2);
 assert.equal(fresh.ranking.find(s=>s.slotId===id).requiredUnanswered,1);
 assert.equal(fresh.ranking.find(s=>s.slotId===id).yes,0);
 assert.ok(!fresh.result?.slotIds.includes(id));
 assert.deepEqual(fresh.series.slots.filter(s=>s.id!==id).map(s=>s.id),original.slice(1).map(s=>s.id));
 const guest=(await a(p)).value;
 assert.equal(guest.mine.id,required.id);
 assert.equal(guest.mine.choices[id],undefined);
 assert.equal(guest.mine.choices[first.id],undefined);
 assert.equal(guest.series.withdrawnSlots,undefined);
 assert.equal((await outsider(p)).value.people,undefined);
 const stale=await a(p+'/ballot','PUT',{name:'Required person',choices,candidateRevision:1,responseId:required.id},[409]);
 assert.equal(stale.value.code,'candidates_changed');
 const revised={...guest.mine.choices,[id]:'maybe'};
 await a(p+'/ballot','PUT',{name:'Required person',choices:revised,candidateRevision:2});
 const mid=(await host(p)).value;
 assert.equal(mid.series.completeResponseCount,1);
 assert.equal(mid.ranking.find(s=>s.slotId===id).maybe,1);
 assert.equal(mid.ranking.find(s=>s.slotId===id).requiredMaybe,1);
 assert.equal(mid.ranking.find(s=>s.slotId===id).unanswered,1);
 const stored=await db.prepare("SELECT choices FROM series_ballots WHERE id=?").bind(required.id).first();
 assert.equal(JSON.parse(stored.choices)[first.id],'yes');
 // Explicit confirmation is still permitted for a partially answered future option.
 const selected=[mid.series.slots.find(s=>s.id!==id).id,id];
 const legacyDecision=await host(p+'/finalize','POST',{slotIds:selected,revision:mid.series.revision},[409]);
 assert.equal(legacyDecision.value.code,'candidates_changed');
 const oldDecision=await host(p+'/finalize','POST',{slotIds:selected,revision:initial.series.revision,candidateRevision:1},[409]);
 assert.equal(oldDecision.value.code,'candidates_changed');
 await host(p+'/finalize','POST',{slotIds:selected,revision:mid.series.revision,candidateRevision:2});
 const done=(await host(p)).value;
 assert.equal(done.series.status,'final');
 assert.equal(done.result.totalUnanswered,1);assert.equal(done.result.totalNo,0);
 assert.equal(done.result.requiredUnanswered,0);
 assert.equal(done.result.perSession.find(s=>s.id===id).unanswered,1);
 await host(p+'/candidates','PUT',{revision:2,add:[new Date(Date.parse(start)+86400_000).toISOString()],remove:[]},[409]);
 const ics=await host(p+'/calendar.ics');
 assert.ok(ics.value.includes('BEGIN:VEVENT'));
 const exportResult=await host('/api/account/export','POST',{password});
 const exported=exportResult.value.series.find(s=>s.id===before.series.id);
 assert.equal(exported.withdrawnSlots[0].id,first.id);
 assert.equal(exported.candidateRevision,2);
});

test('series guests need only answer future choices and cannot rewrite an elapsed slot',async t=>{
 const {db,client}=fixture(t),host=client(),existing=client(),newGuest=client(),racer=client();
 await register(host,'elapsed-series-host');
 const p='/api/series/'+(await host('/api/series','POST',baseSeries())).value.id;
 const initial=(await host(p)).value.series, first=initial.slots[0].id;
 const answer=slots=>Object.fromEntries(slots.map(s=>[s.id,'yes']));
 await existing(p);
 await existing(p+'/ballot','PUT',{name:'Attendee',choices:answer(initial.slots),candidateRevision:1});
 const start=new Date(Date.parse(initial.slots.at(-1).start)+86400_000).toISOString();
 await host(p+'/candidates','PUT',{revision:1,add:[start],remove:[]});
 const added=(await host(p)).value.series, newId=added.slots.find(s=>s.start===start).id;
 const expire=async (...ids)=>{
   const {slots}=await db.prepare("SELECT slots FROM series WHERE id=?").bind(initial.id).first();
   const elapsed=new Date(Date.now()-7200000).toISOString();
   const changed=JSON.parse(slots).map(s=>ids.includes(s.id)?{...s,start:elapsed}:s);
   await db.prepare("UPDATE series SET slots=? WHERE id=?").bind(JSON.stringify(changed),initial.id).run();
 };
 // Advancing the fixture clock does not alter candidate revision.
 await expire(first,newId);
 const snapshot=(await host(p)).value.series;
 assert.equal(snapshot.candidateRevision,2);assert.equal(snapshot.repliesOpen,true);
 assert.equal(snapshot.pendingResponseCount,0);assert.equal(snapshot.completeResponseCount,1);
 assert.ok(!snapshot.respondableSlotIds.includes(first));
 assert.ok(!snapshot.respondableSlotIds.includes(newId));
 const attempted=Object.fromEntries(snapshot.slots.map(s=>[s.id,'no']));
 assert.equal((await existing(p+'/ballot','PUT',{name:'Attendee',choices:attempted,candidateRevision:2},[409])).value.code,'candidates_changed');
 // A client omitting the candidate revision but sending its response identity
 // can save future answers, but cannot fill or overwrite the earlier time.
 await existing(p+'/ballot','PUT',{name:'Attendee',choices:attempted});
 const own=(await existing(p)).value.mine;
 assert.equal(own.choices[first],'yes');assert.equal(own.choices[newId],undefined);
 assert.ok(snapshot.respondableSlotIds.every(id=>own.choices[id]==='no'));
 const future=Object.fromEntries(snapshot.respondableSlotIds.map(id=>[id,'yes']));
 await newGuest(p);await newGuest(p+'/ballot','PUT',{name:'Late guest',choices:future,candidateRevision:2});
 const late=(await newGuest(p)).value.mine;
 assert.equal(late.choices[first],undefined);assert.equal(late.choices[newId],undefined);
 assert.equal(Object.keys(late.choices).length,snapshot.respondableSlotIds.length);
 const interpose=(pattern,id)=>{
   let fired=false;
   function wrap(sql,stmt){return {...stmt,bind:(...v)=>wrap(sql,stmt.bind(...v)),run:async()=>{
     if(!fired&&pattern.test(sql)){fired=true;await expire(id);}
     return stmt.run();
   }};}
   return {...db,prepare:sql=>wrap(sql,db.prepare(sql))};
 };
 const crossed=snapshot.respondableSlotIds[0];
 // The deadline check in JS ran before the first time elapsed.
 // The write predicate must reject rather than changing any part of the ballot.
 const raced=await existing(p+'/ballot','PUT',{name:'Do not save',choices:future,candidateRevision:2,responseId:own.id},[409],{},interpose(/UPDATE series_ballots SET name=/,crossed));
 assert.equal(raced.value.code,'candidates_changed');
 assert.deepEqual((await existing(p)).value.mine,own);
 const current=(await host(p)).value.series;
 assert.equal(current.repliesOpen,true);const nextCrossed=current.respondableSlotIds[0];
 await racer(p);
 const uncommitted=await racer(p+'/ballot','PUT',{name:'Racer',choices:Object.fromEntries(current.respondableSlotIds.map(id=>[id,'yes'])),candidateRevision:2,responseId:null},[409],{},interpose(/INSERT INTO series_ballots/,nextCrossed));
 assert.equal(uncommitted.value.code,'candidates_changed');
 assert.equal((await racer(p)).value.mine,null);
 assert.equal((await host(p)).value.series.responseCount,2);
});

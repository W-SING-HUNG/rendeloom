import {modernBallotBody} from './modern-response.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';

const origin='https://lifecycle.example.test';
const day=86400000, minute=60000, password='Lifecycle Maple 2032!';
const iso=ms=>new Date(ms).toISOString();
const anchor=()=>Date.parse(iso(Date.now()+4*day).slice(0,10)+'T00:00:00Z');
const stamp=(ms,m)=>iso(ms+m*minute);
function harness(t){
 const db=openDatabase(':memory:'),app=createWorker(async()=>null);
 t.after(()=>db.close());let n=1;
 function client(){
  const ip='203.0.113.'+n++,jar=new Map();
  return async function send(path,method='GET',body,expected=[200,201],database=db){
  body=await modernBallotBody(path,method,body,async event=>(await send(event,'GET',undefined,[200],db)).data);
    const r=await app.fetch(new Request(origin+path,{method,headers:{origin,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:database,CLIENT_IP:ip},{});
    for(const h of r.headers.getSetCookie()){const p=h.split(';')[0],i=p.indexOf('=');jar.set(p.slice(0,i),p.slice(i+1));}
    const raw=await r.text(),data=r.headers.get('content-type')?.includes('json')?JSON.parse(raw):raw;
    assert.ok(expected.includes(r.status),method+' '+path+' -> '+r.status+' '+raw.slice(0,350));
    return {status:r.status,data};
  }
 }
 const register=async(c,handle)=>(await c('/api/auth/register','POST',{name:handle,email:handle+'@example.test',password},[201])).data.user;
 return {db,client,register};
}
const one=(kind,data)=>data[kind==='polls'?'poll':'series'];
const payload=ms=>({title:'周会 · 系列安排',description:'共享议程',location:'会面室',timezone:'UTC',duration:30,sessionCount:2,slots:[stamp(ms,540),stamp(ms,600),stamp(ms,660)]});
const choices=event=>({name:'合成访客',choices:Object.fromEntries(event.slots.map(x=>[x.id,'yes']))});
async function create(c,k,body){
 const created=(await c('/api/'+k,'POST',body,[201])).data;
 const path='/api/'+k+'/'+(created.id??created.poll.id);
 return {path,event:one(k,(await c(path)).data)};
}
function patch(e,x={}){return {replyDeadline:e.replyDeadline,paused:e.repliesPaused,archived:e.archived,revision:e.lifecycleRevision,...x};}
const booking=(start,key=randomBytes(32).toString('hex'))=>({start,key,name:'CANARY_VISITOR',contact:'canary@example.invalid',note:'CANARY_PRIVATE_NOTE'});
const busy=(s,e)=>({title:'ONLY_OWNER_CAN_READ',timezone:'UTC',start:s,end:e,repeatWeeks:1,repeatCount:1});
async function prepareBooking(c){
 const s=(await c('/api/availability')).data.schedule;
 await c('/api/availability','PUT',{...s,timezone:'UTC',weekly:Array.from({length:7},()=>[['00:00','24:00']]),exceptions:[]});
 return (await c('/api/appointment-types','POST',{title:'开放咨询',description:'',location:'会议室',duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true},[201])).data.type;
}
// Deterministically interleave a valid local database transaction at the write boundary.
// Both the application and its actual SQL are exercised; there is no fake time or fake data source.
function interpose(db,pattern,action,timing='before'){
 let fired=0;
 function decorate(sql,statement){
  const wrap={...statement,bind:(...args)=>decorate(sql,statement.bind(...args))};
  wrap.run=async()=>{
   const match=pattern.test(sql)&&fired===0;
   if(match&&timing==='before'){fired++;await action();}
   const out=await statement.run();
   if(match&&timing==='after'){fired++;await action();}
   return out;
  };
  return wrap;
 }
 return {database:{...db,prepare:sql=>decorate(sql,db.prepare(sql))},fired:()=>fired};
}
for(const kind of ['polls','series']){
 test(kind+': explicit deadline, optimistic settings, archive, safe copy and existing links',async t=>{
  const {db,client,register}=harness(t),host=client(),other=client(),guest=client(),fresh=client();
  await register(host,'host');await register(other,'other');
  const start=anchor(),a=payload(start),deadline=stamp(start,480);
  await host('/api/'+kind,'POST',{...a,replyDeadline:iso(Date.now()-minute)},[400]);
  await host('/api/'+kind,'POST',{...a,replyDeadline:stamp(start,601)},[400]);
  await host('/api/'+kind,'POST',{...payload(Date.now()-5*day)},[400]);
  const {path,event}=await create(host,kind,{...a,replyDeadline:deadline});
  assert.equal(event.replyDeadline,deadline);assert.equal(event.repliesOpen,true);
  const publicView=(await guest(path)).data,publicEvent=one(kind,publicView);
  assert.ok(!('lifecycleRevision'in publicEvent)&&!('archived'in publicEvent));
  await guest(path+'/ballot','PUT',choices(event));
  await other(path+'/lifecycle','PUT',patch(event,{paused:true}),[403]);
  await guest(path+'/duplicate','POST',{slots:a.slots},[401]);
  await other(path+'/duplicate','POST',{slots:a.slots},[403]);
  const ops=await Promise.all([host(path+'/lifecycle','PUT',patch(event,{paused:true}),[200,409]),host(path+'/lifecycle','PUT',patch(event,{archived:true}),[200,409])]);
  assert.deepEqual(ops.map(x=>x.status).sort(),[200,409]);
  let current=one(kind,(await host(path)).data);
  assert.equal(current.lifecycleRevision,event.lifecycleRevision+1);
  await host(path+'/lifecycle','PUT',patch(current,{paused:true,archived:true}));
  current=one(kind,(await host(path)).data);
  assert.equal(current.archived,true);assert.equal(current.replyClosedReason,'paused');
  // Existing responder cannot edit/withdraw; another cannot submit; old data remains available.
  const modified={...choices(event),name:'不应出现的名字'};
  for(const c of [guest,fresh]){
   await c(path+'/ballot','PUT',modified,[409]);await c(path+'/ballot','DELETE',undefined,[409]);
  }
  let record=(await guest(path)).data;
  assert.equal(record.mine.name,'合成访客');assert.equal(one(kind,record).responseCount,1);
  assert.equal(one(kind,record).replyClosedReason,'paused');
  const list=(await host('/api/'+kind)).data[kind];
  assert.ok(list.some(x=>x.id===event.id&&x.archived===true));
  let manager=(await host(path)).data;
  await host(path+'/people/'+manager.people[0].id,'PUT',{required:true});
  manager=(await host(path)).data;
  const finalize=kind==='polls'?{slotId:event.slots[0].id}:{slotIds:event.slots.slice(0,2).map(x=>x.id),revision:manager.series.revision};
  await host(path+'/finalize','POST',finalize);
  current=one(kind,(await host(path)).data);
  assert.equal(current.status,'final');assert.equal(current.replyClosedReason,'final');
  const oldICS=(await fresh(path+'/calendar.ics')).data;
  assert.equal((oldICS.match(/BEGIN:VEVENT/g)||[]).length,kind==='polls'?1:2);
  const priorFinalCount=(await host('/api/inbox')).data.items.filter(x=>x.subject===event.id&&x.action==='finalized').length;
  const previousRevision=current.revision;
  await host(path+'/finalize','POST',finalize);
  assert.equal(one(kind,(await host(path)).data).revision,previousRevision);
  assert.equal((await fresh(path+'/calendar.ics')).data,oldICS);
  assert.equal((await host('/api/inbox')).data.items.filter(x=>x.subject===event.id&&x.action==='finalized').length,priorFinalCount);
  await host(path+'/lifecycle','PUT',patch(current,{paused:false}),[409]);
  await host(path+'/lifecycle','PUT',patch(current,{archived:false}));
  current=one(kind,(await host(path)).data);
  assert.equal(current.archived,false);assert.equal((await fresh(path+'/calendar.ics')).data,oldICS);
  const newDates=a.slots.map(s=>iso(Date.parse(s)+day));
  await host(path+'/duplicate','POST',{slots:[newDates[0]]},[400]);
  await host(path+'/duplicate','POST',{slots:[newDates[0],newDates[0],newDates[2]]},[400]);
  const newId=(await host(path+'/duplicate','POST',{slots:newDates},[201])).data.id;
  const duplicate=(await guest('/api/'+kind+'/'+newId)).data,copy=one(kind,duplicate);
  assert.notEqual(copy.id,event.id);assert.equal(copy.title,event.title);assert.equal(copy.duration,event.duration);
  assert.equal(copy.timezone,event.timezone);assert.equal(copy.location,event.location);assert.equal(copy.description,event.description);
  assert.equal(copy.status,'open');assert.equal(copy.replyDeadline,null);assert.equal(copy.replyClosedReason,null);
  assert.equal(copy.responseCount,0);assert.equal(duplicate.mine,null);
  if(kind==='series')assert.equal(copy.sessionCount,event.sessionCount);
  assert.deepEqual(copy.slots.map(x=>x.start),newDates);
  assert.ok(copy.slots.every(x=>!event.slots.some(y=>x.id===y.id)));
  const original=one(kind,(await host(path)).data);assert.equal(original.responseCount,1);assert.equal(original.status,'final');
  await host(path+'/reopen','POST',{});
  current=one(kind,(await host(path)).data);
  assert.equal(current.replyDeadline,null);assert.equal(current.repliesPaused,false);assert.equal(current.repliesOpen,true);
  await guest(path+'/ballot','PUT',{...choices(event),name:'已恢复回应'});
  assert.equal((await guest(path)).data.mine.name,'已恢复回应');
  assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all().then(x=>x.results),[]);
 });

 test(kind+': real SQL prevents admission crossing deadline; expired historical candidates remain readable',async t=>{
  const {db,client,register}=harness(t),host=client(),guest=client(),later=client();
  await register(host,'deadline');
  const ms=anchor(),a=payload(ms),{path,event}=await create(host,kind,{...a,replyDeadline:stamp(ms,480)});
  const table=kind,ballots=kind==='polls'?'ballots':'series_ballots';
  const close=()=>db.prepare('UPDATE '+table+' SET reply_deadline=? WHERE id=?').bind(iso(Date.now()-minute),event.id).run();
  const restore=()=>db.prepare('UPDATE '+table+' SET reply_deadline=? WHERE id=?').bind(stamp(ms,480),event.id).run();
  const insert=interpose(db,new RegExp('INSERT INTO '+ballots+'\\b'),close);
  await guest(path);await guest(path+'/ballot','PUT',{...choices(event),responseId:null},[409],insert.database);
  assert.equal(insert.fired(),1);assert.equal(one(kind,(await host(path)).data).responseCount,0);
  assert.equal(one(kind,(await later(path)).data).replyClosedReason,'deadline');
  await restore();await guest(path+'/ballot','PUT',{...choices(event),responseId:null});
  const responseId=(await guest(path)).data.mine.id;
  const edit=interpose(db,new RegExp('UPDATE '+ballots+' SET name='),close);
  await guest(path+'/ballot','PUT',{...choices(event),name:'不可提交',responseId},[409],edit.database);
  assert.equal(edit.fired(),1);assert.equal((await guest(path)).data.mine.name,'合成访客');
  await restore();
  const withdraw=interpose(db,new RegExp('DELETE FROM '+ballots+' WHERE'),close);
  await guest(path+'/ballot','DELETE',{responseId},[409],withdraw.database);
  assert.equal(withdraw.fired(),1);assert.ok((await guest(path)).data.mine);
  await restore();
  const after=interpose(db,new RegExp('DELETE FROM '+ballots+' WHERE'),close,'after');
  await guest(path+'/ballot','DELETE',{responseId},[200],after.database);
  assert.equal(after.fired(),1);assert.equal((await guest(path)).data.mine,null);

  // Simulate a persisted historic event without rewinding the host system clock.
  await db.prepare('UPDATE '+table+' SET reply_deadline=NULL,slots=? WHERE id=?').bind(JSON.stringify(event.slots.map((s,i)=>({...s,start:kind==='series'&&i===2?s.start:iso(Date.now()-(4-i)*day)}))),event.id).run();
  const past=one(kind,(await host(path)).data);
  assert.equal(past.repliesOpen,false);assert.equal(past.replyClosedReason,'expired');
  assert.equal(one(kind,(await later(path)).data).status,'open');
  await guest(path+'/ballot','PUT',choices(event),[409]);await guest(path+'/ballot','DELETE',undefined,[409]);
  const finale=kind==='polls'?{slotId:event.slots[0].id}:{slotIds:event.slots.slice(0,2).map(x=>x.id),revision:past.revision};
  await host(path+'/finalize','POST',finale,[400,409]);
  const duplicated=(await host(path+'/duplicate','POST',{slots:a.slots},[201])).data.id;
  assert.ok(one(kind,(await host('/api/'+kind+'/'+duplicated)).data).repliesOpen);
  const finalId=kind==='polls'?'final_slot_id':'final_slots';
  const selection=kind==='polls'?event.slots[0].id:JSON.stringify(event.slots.slice(0,2).map(s=>s.id));
  await db.prepare("UPDATE "+table+" SET status='final', "+finalId+"=?,finalized_at=? WHERE id=?").bind(selection,iso(Date.now()-5*day),event.id).run();
  const historic=(await guest(path+'/calendar.ics')).data;
  await host(path+'/reopen','POST',{},[409]);
  assert.equal(one(kind,(await host(path)).data).status,'final');
  assert.equal((await guest(path+'/calendar.ics')).data,historic);
 });
}
test('three-way races between a private busy block, an anonymous booking, and group finalization admit exactly one',async t=>{
 const {db,client,register}=harness(t),host=client(),guest=client(),outside=client();
 await register(host,'racehost');await register(outside,'raceoutside');
 const at=anchor(),type=await prepareBooking(host),base='/api/book/'+type.id;
 for(const [kind,offset] of [['polls',0],['series',day]]){
  const ms=at+offset,{path,event}=await create(host,kind,payload(ms)),selected=event.slots[0];
  const finalist=kind==='polls'?{slotId:selected.id}:{slotIds:event.slots.slice(0,2).map(x=>x.id),revision:event.revision};
  const req=booking(selected.start),blocked=busy(selected.start,stamp(ms,570));
  const jobs=await Promise.all([host('/api/busy-blocks','POST',blocked,[201,409]),guest(base,'POST',req,[201,409]),host(path+'/finalize','POST',finalist,[200,409])]);
  assert.equal(jobs.filter(j=>j.status===409).length,2);
  const e=one(kind,(await host(path)).data),blocks=(await host('/api/busy-blocks')).data.blocks,bookings=(await host('/api/bookings')).data.bookings;
  const atTime=[e.status==='final',blocks.some(b=>b.start===selected.start),bookings.some(b=>b.start===selected.start&&b.status==='confirmed')].filter(Boolean);
  assert.equal(atTime.length,1);
  const publicView=(await guest(base+'?from='+iso(ms).slice(0,10)+'&days=1')).data;
  assert.ok(!publicView.slots.some(x=>x.start===selected.start));assert.ok(!JSON.stringify(publicView).includes(blocked.title));
  assert.ok(!JSON.stringify((await guest(path)).data).includes(blocked.title));
  assert.ok(!JSON.stringify((await outside('/api/calendar?from='+iso(ms).slice(0,10)+'&to='+iso(ms+day).slice(0,10))).data).includes(blocked.title));
 }
 assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all().then(x=>x.results),[]);
});

test('a committed appointment move is the only event that changes calendar and private historical guest data can be erased',async t=>{
 const {db,client,register}=harness(t),host=client(),outside=client(),guest=client(),otherGuest=client();
 await register(host,'movehost');await register(outside,'moveoutside');
 const at=anchor(),start=stamp(at,540),type=await prepareBooking(host),p='/api/book/'+type.id,req=booking(start);
 const b=(await guest(p,'POST',req,[201])).data.booking,record='/api/bookings/'+b.id;
 const signatures=raw=>Object.fromEntries(raw.replace(/\r\n[ \t]/g,'').split('\r\n').filter(l=>/^(UID|DTSTART|SEQUENCE):/.test(l)).map(l=>[l.split(':')[0],l.slice(l.indexOf(':')+1)]));
 const before=signatures((await guest(record+'/calendar.ics','POST',{key:req.key})).data);
 const busyStart=stamp(at,600);await host('/api/busy-blocks','POST',busy(busyStart,stamp(at,660)),[201]);
 await outside(record+'/reschedule','POST',{key:randomBytes(32).toString('hex'),start:stamp(at,720),sequence:0},[404]);
 await guest(record+'/reschedule','POST',{key:req.key,start:busyStart,sequence:0},[409]);
 assert.deepEqual(signatures((await guest(record+'/calendar.ics','POST',{key:req.key})).data),before);
 const targets=[stamp(at,720),stamp(at,780)],jobs=await Promise.all([
   guest(record+'/reschedule','POST',{key:req.key,start:targets[0],sequence:0},[200,409]),
   host(record+'/reschedule','POST',{start:targets[1],sequence:0},[200,409])
 ]);
 assert.deepEqual(jobs.map(r=>r.status).sort(),[200,409]);
 const winner=targets[jobs.findIndex(x=>x.status===200)],after=(await host(record)).data.booking;
 assert.equal(after.id,b.id);assert.equal(after.start,winner);assert.equal(after.sequence,1);
 const calendar=signatures((await guest(record+'/calendar.ics','POST',{key:req.key})).data);
 assert.equal(calendar.UID,before.UID);assert.equal(calendar.SEQUENCE,'1');assert.notEqual(calendar.DTSTART,before.DTSTART);
 const stream=(await host('/api/inbox')).data;assert.equal(stream.items.filter(x=>x.subject===b.id&&x.action==='rescheduled').length,1);
 assert.ok(!JSON.stringify(stream).includes('CANARY_PRIVATE_NOTE')&&!JSON.stringify(stream).includes('canary@example.invalid'));
 await guest(record+'/cancel','POST',{key:req.key});
 const clean=(await host(record+'/guest','DELETE',{})).data.booking;
 assert.equal(clean.id,b.id);assert.equal(clean.status,'cancelled');assert.equal(clean.name,'');assert.equal(clean.contact,'');assert.equal(clean.note,'');assert.ok(clean.anonymizedAt);
 for(const [op,body] of [['access',{key:req.key}],['options',{key:req.key,from:iso(at).slice(0,10),days:1}],['calendar.ics',{key:req.key}],['reschedule',{key:req.key,start:targets[0],sequence:2}],['cancel',{key:req.key}]]){
   await otherGuest(record+'/'+op,'POST',body,[410]);
 }
 await guest(p+'/receipt','POST',{key:req.key},[410]);await guest(p,'POST',req,[410]);
 const stored=await db.prepare('SELECT * FROM bookings WHERE id=?').bind(b.id).first();
 assert.ok(!JSON.stringify(stored).includes('CANARY')&&!JSON.stringify(stored).includes('canary@example.invalid'));
 const exported=(await host('/api/account/export','POST',{password})).data;
 assert.ok(!JSON.stringify(exported).includes('CANARY')&&!JSON.stringify(exported).includes(req.key));
 assert.ok(!(await outside('/api/inbox')).data.items.some(x=>x.subject===b.id));
});

test('notification visibility and copied-event permissions follow workspace moves, not prior memberships',async t=>{
 const {db,client,register}=harness(t),host=client(),editor=client(),other=client(),guest=client();
 const h=await register(host,'spaceowner'),e=await register(editor,'spaceeditor');await register(other,'spacemember');
 const first=(await host('/api/workspaces','POST',{name:'起始团队'},[201])).data.workspace,second=(await other('/api/workspaces','POST',{name:'另一团队'},[201])).data.workspace;
 const join=async(space,owner,c,role)=>{const inv=(await owner('/api/workspaces/'+space.id+'/invites','POST',{role},[201])).data;await c('/api/workspaces/accept','POST',{token:inv.token},[201]);};
 await join(first,host,editor,'editor');
 await join(first,host,other,'viewer');
 const a=payload(anchor()),{path,event}=await create(editor,'series',{...a,workspaceId:first.id});
 await guest(path);await guest(path+'/ballot','PUT',choices(event));
 const notice=(await host('/api/inbox')).data.items.find(x=>x.subject===event.id&&x.action==='response');
 assert.ok(notice);
 await other(path+'/duplicate','POST',{slots:a.slots},[403]);
 await editor(path+'/duplicate','POST',{slots:a.slots,workspaceId:second.id},[403]);
 const clone=(await host(path+'/duplicate','POST',{slots:a.slots},[201])).data.id;
 assert.equal((await host('/api/series/'+clone)).data.series.workspaceId,first.id);
 assert.equal((await host('/api/series/'+clone)).data.series.responseCount,0);
 await editor(path+'/workspace','PUT',{workspaceId:null});
 const st=(await host('/api/inbox')).data;assert.ok(!st.items.some(x=>x.subject===event.id));
 await host('/api/inbox/'+notice.id+'/read','PUT',{},[404]);
 const editorView=(await editor(path)).data;assert.ok(editorView.isOwner);assert.equal(editorView.series.workspaceId,null);
 assert.equal((await guest(path)).data.mine.name,'合成访客');
 await editor(path+'/lifecycle','PUT',patch(editorView.series,{paused:true}));
 const relevant=(await editor('/api/inbox')).data.items.filter(x=>x.subject===event.id);
 assert.ok(relevant.some(x=>x.action==='rules_changed'));
 assert.ok(!JSON.stringify(relevant).includes('合成访客'));
 assert.ok(!(await other('/api/inbox')).data.items.some(x=>x.subject===event.id));
 await editor(path,'DELETE');
 assert.ok(!(await editor('/api/inbox')).data.items.some(x=>x.subject===event.id));
 assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all().then(x=>x.results),[]);
});

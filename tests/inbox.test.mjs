import {modernBallotBody} from './modern-response.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';
const base='https://notifications.example.test',password='Group Update Cedar 2028';
function harness(t){
 const DB=openDatabase();t.after(()=>DB.close());const app=createWorker(async()=>null);
 let i=1;
 function client(){
   const ip='192.0.2.'+(i++),jar=new Map();
   return async function send(path,method='GET',body,expected=200){
  body=await modernBallotBody(path,method,body,event=>send(event));
     const r=await app.fetch(new Request(base+path,{method,headers:{origin:base,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},...(method==='GET'?{}:{body:JSON.stringify(body??{})})}),{DB,CLIENT_IP:ip});
     for(const s of r.headers.getSetCookie()){const[k,v]=s.split(';')[0].split('=');jar.set(k,v);}
     const d=await r.json();assert.equal(r.status,expected,path+' '+JSON.stringify(d));return d;
   };
 }
 const register=async(c,n)=>(await c('/api/auth/register','POST',{email:n+'@example.test',name:n,password},201)).user;
 const inbox=c=>c('/api/inbox');
 const dates=Array.from({length:3},(_,i)=>new Date(Date.now()+(10+i)*86400000).toISOString());
 return {DB,client,register,inbox,dates};
}
test('inbox notices come from committed activity mutations, never guest identities; reads and pagination are isolated',async t=>{
 const {client,register,inbox,dates}=harness(t),host=client(),other=client(),guest=client();
 await register(host,'organizer');await register(other,'unrelated');
 const {poll:p}=await host('/api/polls','POST',{title:'个人活动',timezone:'UTC',duration:30,slots:dates},201),path='/api/polls/'+p.id;
 assert.equal((await inbox(host)).unreadCount,0);
 await guest(path);const choices=Object.fromEntries(p.slots.map((s,i)=>[s.id,i===0?'yes':'maybe']));
 await guest(path+'/ballot','PUT',{name:'PRIVATE GUEST NAME',choices});
 let feed=await inbox(host),notice=feed.items.find(x=>x.kind==='poll'&&x.action==='response');
 assert.ok(notice);assert.equal(notice.title,p.title);assert.equal(notice.read,false);assert.equal(notice.href,'/p/'+p.id);assert.ok(!JSON.stringify(feed).includes('PRIVATE GUEST'));
 await guest('/api/inbox','GET',undefined,401);assert.equal((await inbox(other)).items.length,0);
 await other('/api/inbox/'+notice.id+'/read','PUT',{},404);
 await host('/api/inbox/'+notice.id+'/read','PUT',{});assert.equal((await inbox(host)).unreadCount,0);
 await guest(path+'/ballot','PUT',{name:'PRIVATE GUEST NAME',choices});assert.equal((await inbox(host)).unreadCount,0,'unchanged replay must not create a notice');
 await guest(path+'/ballot','PUT',{name:'PRIVATE GUEST NAME',choices:{...choices,[p.slots[1].id]:'no'}});
 assert.ok((await inbox(host)).unreadCount>=1);
 await host(path+'/finalize','POST',{slotId:p.slots[0].id});
 await host(path+'/reopen','POST',{});
 const newest=await host('/api/inbox?limit=1');assert.equal(newest.items.length,1);assert.ok(newest.nextCursor);
 const page=await host('/api/inbox?limit=100&before='+newest.nextCursor);assert.ok(page.items.every(x=>x.id<newest.items[0].id));
 feed=await inbox(host);assert.ok(feed.items.some(x=>x.action==='finalized'));assert.ok(feed.items.some(x=>x.action==='reopened'));
 await host('/api/inbox/read-all','PUT',{});assert.equal((await inbox(host)).unreadCount,0);
 await host(path,'DELETE');assert.equal((await inbox(host)).items.length,0);
});
test('workspace recipients are scoped at the event and at read; role changes remove former manager notices',async t=>{
 const {client,register,inbox,dates}=harness(t),host=client(),editor=client(),late=client(),guest=client();
 await register(host,'owner');const e=await register(editor,'editor'),l=await register(late,'late');
 const {workspace:w}=await host('/api/workspaces','POST',{name:'团队'},201),wp='/api/workspaces/'+w.id;
 const invite1=await host(wp+'/invites','POST',{role:'editor'},201);
 await editor('/api/workspaces/accept','POST',{token:invite1.token},201);
 assert.ok((await inbox(editor)).items.some(x=>x.action==='member_joined'));
 const {poll:p}=await editor('/api/polls','POST',{workspaceId:w.id,title:'团队活动',timezone:'UTC',duration:30,slots:dates},201),path='/api/polls/'+p.id;
 await guest(path);const choices=Object.fromEntries(p.slots.map(x=>[x.id,'yes']));
 await guest(path+'/ballot','PUT',{name:'仅管理者可见',choices});
 assert.ok((await inbox(host)).items.some(x=>x.subject===p.id));
 const old=(await inbox(editor)).items.find(x=>x.subject===p.id);assert.ok(old);
 const invite2=await host(wp+'/invites','POST',{role:'viewer'},201);
 await late('/api/workspaces/accept','POST',{token:invite2.token},201);
 assert.ok(!(await inbox(late)).items.some(x=>x.subject===p.id),'joining later must not import older events');
 await host(wp+'/members/'+e.id,'PUT',{role:'viewer'});
 assert.ok(!(await inbox(editor)).items.some(x=>x.subject===p.id));
 await editor('/api/inbox/'+old.id+'/read','PUT',{},404);
 assert.ok((await inbox(editor)).items.some(x=>x.action==='role_changed'));
 await host(wp+'/members/'+e.id,'PUT',{role:'editor'});
 assert.ok(!(await inbox(editor)).items.some(x=>x.subject===p.id),'re-promotion does not restore removed history');
 await guest(path+'/ballot','PUT',{name:'仅管理者可见',choices:{...choices,[p.slots[0].id]:'maybe'}});
 assert.ok((await inbox(editor)).items.some(x=>x.subject===p.id));assert.ok(!(await inbox(late)).items.some(x=>x.subject===p.id));
 await editor(wp+'/members/'+e.id,'DELETE',{});
 assert.ok(!(await inbox(editor)).items.some(x=>x.subject===p.id||x.subject===w.id));
 assert.ok((await inbox(host)).items.some(x=>x.action==='member_left'));
 await host(wp,'DELETE',{});
 assert.ok(!(await inbox(host)).items.some(x=>x.subject===p.id||x.subject===w.id));
 assert.ok(!(await inbox(late)).items.some(x=>x.subject===w.id));
});

test('booking admission, cancellation and state-aware stream never emit guest PII',async t=>{
 const {client,register,inbox,dates}=harness(t),host=client(),other=client(),guest=client();
 await register(host,'booker');await register(other,'outsider');
 const defaultSchedule=(await host('/api/availability')).schedule;
 await host('/api/availability','PUT',{...defaultSchedule,timezone:'UTC',weekly:Array.from({length:7},()=>[['08:00','18:00']]),exceptions:[]});
 const {type}=await host('/api/appointment-types','POST',{title:'预约服务',description:'说明',location:'前台',duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true},201);
 const key='c'.repeat(64),start=dates[0].slice(0,10)+'T09:00:00.000Z';
 const payload={start,key,name:'PRIVATE GUEST',contact:'private@example.test',note:'CONFIDENTIAL NOTE'};
 const result=await guest('/api/book/'+type.id,'POST',payload,201);const booking=result.booking;
 assert.ok((await inbox(host)).items.some(x=>x.subject===booking.id&&x.action==='booked'));
 const before=await inbox(host);assert.ok(!JSON.stringify(before).includes('PRIVATE GUEST'));assert.ok(!JSON.stringify(before).includes('private@example.test'));assert.ok(!JSON.stringify(before).includes(key));
 await guest('/api/book/'+type.id,'POST',payload);
 assert.equal((await inbox(host)).items.filter(x=>x.action==='booked').length,1);
 await guest('/api/bookings/'+booking.id+'/reschedule','POST',{key,start:dates[0].slice(0,10)+'T11:00:00.000Z',sequence:0});
 assert.ok((await inbox(host)).items.some(x=>x.subject===booking.id&&x.action==='rescheduled'));
 await guest('/api/bookings/'+booking.id+'/cancel','POST',{key});
 assert.ok((await inbox(host)).items.some(x=>x.subject===booking.id&&x.action==='cancelled'));
 assert.equal((await inbox(other)).items.length,0);
});
test('retention bounds per-account records and expires stale notices',async t=>{
 const {DB,client,register,inbox}=harness(t),c=client(),u=await register(c,'retained');
 const {workspace:w}=await c('/api/workspaces','POST',{name:'保留'},201);
 const epoch=Math.floor(Date.now()/1000);
 const sql='INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at) VALUES (?,\'workspace\',?,?,\'member_joined\',?,?)';
 for(let i=0;i<1002;i++)await DB.prepare(sql).bind(u.id,w.id,w.id,i,epoch).run();
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM inbox_items WHERE user_id=?').bind(u.id).first()).n,1000);
 await DB.prepare(sql).bind(u.id,w.id,w.id,2000,epoch-91*86400).run();
 const data=await inbox(c);assert.equal(data.unreadCount,999);assert.ok(data.items.every(x=>Date.parse(x.createdAt)>Date.now()-90*86400000));
});

test('series updates, lifecycle edits and failed transactions produce only committed notices',async t=>{
 const {DB,client,register,inbox,dates}=harness(t),host=client(),guest=client();
 const u=await register(host,'series-owner');
 const {id}=await host('/api/series','POST',{title:'两场系列',timezone:'UTC',duration:45,sessionCount:2,slots:dates},201),path='/api/series/'+id;
 const before=await guest(path);
 const slots=before.series.slots,choices=Object.fromEntries(slots.map(s=>[s.id,'yes']));
 await guest(path+'/ballot','PUT',{name:'参与者',choices});
 assert.ok((await inbox(host)).items.some(x=>x.kind==='series'&&x.action==='response'));
 const rule=await host(path+'/lifecycle','PUT',{replyDeadline:null,paused:true,archived:false,revision:1});
 assert.equal(rule.lifecycle.repliesPaused,true);assert.ok((await inbox(host)).items.some(x=>x.action==='rules_changed'&&x.kind==='series'));
 await guest(path+'/ballot','PUT',{name:'参与者',choices},409);
 await host(path+'/lifecycle','PUT',{replyDeadline:null,paused:false,archived:false,revision:rule.lifecycle.lifecycleRevision});
 const latest=await host(path);
 await host(path+'/finalize','POST',{slotIds:slots.slice(0,2).map(s=>s.id),revision:latest.series.revision});
 assert.ok((await inbox(host)).items.some(x=>x.action==='finalized'&&x.kind==='series'));
 await host(path+'/reopen','POST',{});
 assert.ok((await inbox(host)).items.some(x=>x.action==='reopened'&&x.kind==='series'));
 const count=await DB.prepare('SELECT count(*) AS n FROM inbox_items WHERE user_id=?').bind(u.id).first();
 await assert.rejects(DB.batch([
   DB.prepare("UPDATE series SET replies_paused=1 WHERE id=?").bind(id),
   DB.prepare("INSERT INTO workspace_members (workspace_id,user_id,role,joined_at) VALUES ('missing',?,'editor',0)").bind(u.id)
 ]));
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM inbox_items WHERE user_id=?').bind(u.id).first()).n,count.n);
 assert.equal((await DB.prepare('SELECT replies_paused FROM series WHERE id=?').bind(id).first()).replies_paused,0);
});

test('account download includes only current lifecycle, personal busy rules and authorized inbox updates',async t=>{
 const {DB,client,register,dates}=harness(t),host=client(),editor=client(),guest=client();
 const h=await register(host,'data-owner'),e=await register(editor,'data-editor');
 const {workspace:w}=await host('/api/workspaces','POST',{name:'共享'},201),wp='/api/workspaces/'+w.id;
 const invite=await host(wp+'/invites','POST',{role:'editor'},201);await editor('/api/workspaces/accept','POST',{token:invite.token},201);
 const {poll:p}=await editor('/api/polls','POST',{workspaceId:w.id,title:'团队原作',timezone:'UTC',duration:30,slots:dates},201),path='/api/polls/'+p.id;
 await guest(path);await guest(path+'/ballot','PUT',{name:'PRIVATE BALLOT',choices:Object.fromEntries(p.slots.map(s=>[s.id,'yes']))});
 await editor(path+'/lifecycle','PUT',{replyDeadline:null,paused:true,archived:true,revision:1});
 const start=Date.parse(dates[0]),end=start+60000;
 for(const [person,title,block] of [[h,'仅他人的私人安排','a'.repeat(32)],[e,'我的私人安排','b'.repeat(32)]])
  await DB.prepare('INSERT INTO busy_blocks(id,owner_id,title,timezone,start_ms,end_ms,repeat_weeks,repeat_count,write_token,created_at,updated_at) VALUES (?,?,?,\'UTC\',?,?,1,1,\'DO_NOT_EXPORT\',?,?)').bind(block,person.id,title,start,end,dates[0],dates[0]).run();
 let exported=await editor('/api/account/export','POST',{password});
 assert.equal(exported.polls[0].repliesPaused,true);assert.equal(exported.polls[0].archived,true);
 assert.equal(exported.busyBlocks[0].title,'我的私人安排');assert.ok(exported.updates.some(x=>x.subject===p.id));
 assert.ok(!JSON.stringify(exported).includes('DO_NOT_EXPORT'));assert.ok(!JSON.stringify(exported).includes('仅他人的私人安排'));assert.ok(!JSON.stringify(exported).includes('PRIVATE BALLOT'));
 await editor(wp+'/members/'+e.id,'DELETE',{});
 exported=await editor('/api/account/export','POST',{password});
 assert.ok(!exported.polls.some(x=>x.id===p.id));assert.ok(!exported.updates.some(x=>x.subject===p.id||x.subject===w.id));
 assert.equal(exported.busyBlocks[0].title,'我的私人安排');
});

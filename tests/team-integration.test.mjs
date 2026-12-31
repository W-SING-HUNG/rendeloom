import {modernBallotBody} from './modern-response.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';
const base='https://team.example.test',password='Fir-Pine_Branch201#';
function harness(t){
 const db=openDatabase(':memory:'),worker=createWorker(async()=>null);t.after(()=>db.close());let i=10;
 function client(){
  const jar=new Map(),ip='203.0.113.'+i++;
  return async function send(path,method='GET',body,status=[200,201],extra={}){
  body=await modernBallotBody(path,method,body,async event=>(await send(event)).data);
   const r=await worker.fetch(new Request(base+path,{method,headers:{origin:base,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,CLIENT_IP:ip},{});
   for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],j=p.indexOf('=');jar.set(p.slice(0,j),p.slice(j+1));}
   const raw=await r.text();assert.ok(status.includes(r.status),method+' '+path+' -> '+r.status+' '+raw.slice(0,200));
   return {status:r.status,data:r.headers.get('content-type')?.includes('json')?JSON.parse(raw):raw,headers:r.headers};
  };
 }
 return {db,client};
}
const signup=async(c,name)=>(await c('/api/auth/register','POST',{name,email:name+'@example.test',password})).data.user;
const eventDates=()=>Array.from({length:3},(_,i)=>new Date(Date.now()+(i+10)*86400_000).toISOString());
const eventData=workspaceId=>({workspaceId,title:'团队活动',timezone:'UTC',duration:30,slots:eventDates()});
const makePoll=async(c,w)=>(await c('/api/polls','POST',eventData(w))).data.poll;
const makeSeries=async(c,w)=>(await c('/api/series','POST',{...eventData(w),sessionCount:2})).data;
const pollList=async c=>(await c('/api/polls')).data.polls;
const seriesList=async c=>(await c('/api/series')).data.series;
const invites=async(a,path,role)=>(await a(path+'/invites','POST',{role})).data;
const accept=async(c,token,status=[201])=>(await c('/api/workspaces/accept','POST',{token},status)).data;
const teamItems=(items,id)=>items.filter(x=>x.workspaceId===id);
const denied=[401,403,404];

test('cross-workspace roles, event management, private roster, invite revocation, departure and deletion',async t=>{
 const {client}=harness(t),owner=client(),editor=client(),viewer=client(),outsider=client(),guest=client();
 const [ou,ed,vi,ob]=await Promise.all([signup(owner,'team-owner'),signup(editor,'team-editor'),signup(viewer,'team-viewer'),signup(outsider,'team-outsider')]);
 const ws=(await owner('/api/workspaces','POST',{name:'一起读书'})).data.workspace,basePath='/api/workspaces/'+ws.id;
 const ws2=(await outsider('/api/workspaces','POST',{name:'不关联空间'})).data.workspace,otherPath='/api/workspaces/'+ws2.id;
 const ei=await invites(owner,basePath,'editor'),vv=await invites(owner,basePath,'viewer');
 const preview=(await guest('/api/workspaces/invitation/'+ei.token)).data;
 assert.deepEqual(Object.keys(preview).sort(),['expiresAt','role','workspaceName']);
 assert.equal(preview.workspaceName,ws.name);assert.equal(preview.role,'editor');
 const masked=(await owner(basePath)).data;assert.ok(!JSON.stringify(masked).includes(ei.token));
 await accept(editor,ei.token);await accept(viewer,vv.token);
 await outsider('/api/workspaces/invitation/'+ei.token,'GET',undefined,[404]);await accept(outsider,ei.token,[404,409]);
 const roster=(await viewer(basePath)).data;
 assert.equal(roster.workspace.role,'viewer');assert.equal(roster.members.length,3);assert.ok(!roster.invites);
 assert.ok(!JSON.stringify(roster).includes('@example.test'));
 await outsider(basePath,'GET',undefined,[404]);
 await editor(basePath+'/invites','POST',{role:'viewer'},[403]);
 await viewer(basePath+'/members/'+ed.id,'PUT',{role:'viewer'},[403]);
 await owner(basePath+'/members/'+ou.id,'PUT',{role:'viewer'},[409]);
 await owner(basePath+'/members/'+ou.id,'DELETE',undefined,[409]);
 const revoked=await invites(owner,basePath,'viewer');
 await owner(basePath+'/invites/'+revoked.invitation.id,'DELETE');
 await outsider('/api/workspaces/invitation/'+revoked.token,'GET',undefined,[404]);await accept(outsider,revoked.token,[404,409]);

 const personal=await makePoll(owner,null),p=await makePoll(editor,ws.id),s=await makeSeries(editor,ws.id);
 assert.ok(teamItems(await pollList(viewer),ws.id).some(x=>x.id===p.id));assert.ok(teamItems(await seriesList(viewer),ws.id).some(x=>x.id===s.id));
 assert.ok(!(await pollList(viewer)).some(x=>x.id===personal.id));
 assert.ok(!(await pollList(outsider)).some(x=>x.id===p.id));
 assert.ok(!(await seriesList(outsider)).some(x=>x.id===s.id));
 await viewer('/api/polls','POST',eventData(ws.id),[403]);await viewer('/api/series','POST',{...eventData(ws.id),sessionCount:2},[403]);
 await editor('/api/polls','POST',eventData(ws2.id),[403]);await editor('/api/series','POST',{...eventData(ws2.id),sessionCount:2},[403]);

 const pp='/api/polls/'+p.id,sp='/api/series/'+s.id;
 await guest(pp);await guest(sp);
 await guest(pp+'/ballot','PUT',{name:'PRIVATE_PERSONAL_BALLOT',choices:Object.fromEntries(p.slots.map(s=>[s.id,'yes']))});
 const series=(await editor(sp)).data.series;
 await guest(sp+'/ballot','PUT',{name:'PRIVATE_SERIES_BALLOT',choices:Object.fromEntries(series.slots.map(s=>[s.id,'yes']))});
 const pAdmin=(await owner(pp)).data,sAdmin=(await owner(sp)).data;
 assert.equal(pAdmin.isOwner,true);assert.equal(sAdmin.isOwner,true);
 assert.equal(pAdmin.people[0].name,'PRIVATE_PERSONAL_BALLOT');assert.equal(sAdmin.people[0].name,'PRIVATE_SERIES_BALLOT');
 for(const c of [viewer,outsider,client()]){
  const pv=(await c(pp)).data,sv=(await c(sp)).data;
  assert.equal(pv.isOwner,false);assert.equal(sv.isOwner,false);
  assert.ok(!pv.people&&!sv.people&&!sv.result?.coverage);
  assert.ok(!JSON.stringify([pv,sv]).includes('PRIVATE_'));
 }
 assert.equal((await outsider(pp)).data.workspace,null);
 await viewer(pp+'/people/'+pAdmin.people[0].id,'PUT',{required:true},denied);
 await viewer(sp+'/people/'+sAdmin.people[0].id,'PUT',{required:true},denied);
 await owner(pp+'/people/'+pAdmin.people[0].id,'PUT',{required:true});
 await owner(sp+'/people/'+sAdmin.people[0].id,'PUT',{required:true});
 // The workspace owner can edit member-created events but cannot take them personally.
 await owner(pp+'/workspace','PUT',{workspaceId:null},[403]);
 await owner(sp+'/workspace','PUT',{workspaceId:null},[403]);
 await editor(pp+'/workspace','PUT',{workspaceId:ws2.id},[403]);

 await owner(basePath+'/members/'+ed.id,'PUT',{role:'viewer',expectedRole:'editor'});
 // A newer role cannot be overwritten by an earlier, now stale confirmation.
 await owner(basePath+'/members/'+ed.id,'PUT',{role:'editor',expectedRole:'editor'},[409]);
 await editor(pp+'/finalize','POST',{slotId:p.slots[0].id},[403]);
 const down=(await editor(sp)).data;
 assert.equal(down.isOwner,false);assert.ok(!down.people);
 await editor(sp+'/finalize','POST',{slotIds:series.slots.slice(0,2).map(x=>x.id),revision:down.series.revision},[403]);
 await owner(basePath+'/members/'+ed.id,'PUT',{role:'editor'});
 assert.equal((await editor(pp)).data.isOwner,true);
 await editor(basePath+'/members/'+ed.id,'DELETE');
 assert.ok(!(await pollList(editor)).some(x=>x.id===p.id));
 assert.ok(!(await seriesList(editor)).some(x=>x.id===s.id));
 // Knowing an invitation link preserves ordinary participant access, but not team privileges.
 assert.equal((await editor(pp)).data.isOwner,false);assert.equal((await editor(sp)).data.isOwner,false);
 await editor(pp,'DELETE',undefined,[403]);await editor(sp+'/workspace','PUT',{workspaceId:null},[403]);
 await owner(basePath,'DELETE');
 const returned=(await pollList(editor)).find(x=>x.id===p.id),retSeries=(await seriesList(editor)).find(x=>x.id===s.id);
 assert.equal(returned.workspaceId,null);assert.equal(retSeries.workspaceId,null);
 assert.equal((await editor(pp)).data.isOwner,true);assert.equal((await editor(sp)).data.isOwner,true);
 assert.ok(!(await pollList(owner)).some(x=>x.id===p.id));
 assert.equal((await outsider(otherPath)).data.workspace.id,ws2.id);
 assert.equal((await guest(pp)).data.poll.id,p.id);
});

test('a one-use invitation gets one claimant under simultaneous acceptance',async t=>{
 const {client}=harness(t),owner=client(),a=client(),b=client();
 await Promise.all([signup(owner,'invite-owner'),signup(a,'invite-a'),signup(b,'invite-b')]);
 const {workspace}= (await owner('/api/workspaces','POST',{name:'协作组'})).data,path='/api/workspaces/'+workspace.id;
 const i=await invites(owner,path,'editor');
 const states=await Promise.all([a('/api/workspaces/accept','POST',{token:i.token},[201,404,409]),b('/api/workspaces/accept','POST',{token:i.token},[201,404,409])]);
 assert.equal(states.filter(s=>s.status===201).length,1);
 assert.equal((await owner(path)).data.members.length,2);
 assert.equal((await owner(path)).data.invites.length,0);
});

test('account sessions and export: password-gated, scoped to owner and excludes collaborators and guest ballot data',async t=>{
 const {client}=harness(t),a=client(),second=client(),other=client(),guest=client();
 const au=await signup(a,'account-owner');await signup(other,'account-other');
 await second('/api/auth/login','POST',{email:'account-owner@example.test',password});
 const all=(await a('/api/account/sessions')).data.sessions;
 assert.equal(all.length,2);assert.equal(all.filter(x=>x.current).length,1);
 assert.ok(all.every(x=>Object.keys(x).sort().join(',')==='createdAt,current,expiresAt,id,lastSeenAt'));
 const foreign=(await other('/api/account/sessions')).data.sessions[0];
 await a('/api/account/sessions/'+foreign.id,'DELETE',undefined,[404]);
 const otherSession=all.find(x=>!x.current);
 await a('/api/account/sessions/'+otherSession.id,'DELETE');
 assert.equal((await second('/api/me')).data.user,null);
 assert.ok((await other('/api/me')).data.user);
 const name='Updated organiser';
 const p=(await a('/api/account/profile','PUT',{name})).data.user;assert.equal(p.id,au.id);assert.equal((await a('/api/me')).data.user.name,name);
 const own=await makePoll(a,null),theirs=await makePoll(other,null);
 await guest('/api/polls/'+own.id);
 await guest('/api/polls/'+own.id+'/ballot','PUT',{name:'PRIVATE_DO_NOT_EXPORT',choices:Object.fromEntries(own.slots.map(s=>[s.id,'yes']))});
 await a('/api/account/export','POST',{password:'wrongsecret'},[400,401]);
 await a('/api/account/export','POST',{password},[403],{origin:'https://elsewhere.example.test'});
 const x=(await a('/api/account/export','POST',{password})).data;
 assert.equal(x.profile.name,name);assert.deepEqual(x.polls.map(p=>p.id),[own.id]);
 const raw=JSON.stringify(x);for(const value of ['PRIVATE_DO_NOT_EXPORT',theirs.id,'account-other@example.test','token_hash','password_hash','recovery_hash'])assert.ok(!raw.includes(value));
 const now=(await a('/api/account/sessions')).data.sessions[0];assert.ok(now.current);
 const ended=await a('/api/account/sessions/'+now.id,'DELETE');assert.match(ended.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal((await a('/api/me')).data.user,null);
});

test('a downgraded team creator can export active event data but not organizer-only withdrawal history',async t=>{
 const {client}=harness(t),owner=client(),editor=client(),guest=client();
 await signup(owner,'history-owner');
 const member=await signup(editor,'history-editor');
 const team=(await owner('/api/workspaces','POST',{name:'Candidate history'})).data.workspace;
 const path='/api/workspaces/'+team.id;
 await accept(editor,(await invites(owner,path,'editor')).token);
 const p=await makePoll(editor,team.id),s=await makeSeries(editor,team.id);
 const entries=[['polls','poll',p],['series','series',s]];
 for(const [plural,singular,item] of entries){
  const eventPath='/api/'+plural+'/'+item.id;
  const detail=(await editor(eventPath)).data[singular];
  const removed=detail.slots.at(-1);
  await guest(eventPath);
  await guest(eventPath+'/ballot','PUT',{name:'PRIVATE_WITHDRAWAL_GUEST',choices:Object.fromEntries(detail.slots.map(x=>[x.id,'yes']))});
  const newStart=new Date(Date.parse(removed.start)+3*86400000).toISOString();
  await owner(eventPath+'/candidates','PUT',{revision:detail.candidateRevision,add:[newStart],remove:[removed.id]});
  const allowed=(await editor(eventPath)).data;
  assert.equal(allowed[singular].withdrawnSlots[0].id,removed.id);
  const before=(await editor('/api/account/export','POST',{password})).data[plural].find(x=>x.id===item.id);
  assert.deepEqual(before.withdrawnSlots,allowed[singular].withdrawnSlots);
  assert.ok(!JSON.stringify(before).includes('PRIVATE_WITHDRAWAL_GUEST'));
 }
 await owner(path+'/members/'+member.id,'PUT',{role:'viewer'});
 const after=(await editor('/api/account/export','POST',{password})).data;
 for(const [plural,singular,item] of entries){
  const active=(await editor('/api/'+plural+'/'+item.id)).data;
  const exported=after[plural].find(x=>x.id===item.id);
  assert.ok(exported);assert.equal(active.isOwner,false);
  assert.ok(!Object.hasOwn(active[singular],'withdrawnSlots'));
  assert.ok(!Object.hasOwn(exported,'withdrawnSlots'));
  assert.deepEqual(exported.slots,active[singular].slots);
  assert.ok(!JSON.stringify(exported).includes('PRIVATE_WITHDRAWAL_GUEST'));
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';
const origin='https://groups.example.test', password='Genuine Sample Password 46';
function setup(t){
 const DB=openDatabase();t.after(()=>DB.close());
 const app=createWorker(async()=>null);
 function client(){
   const jar=new Map();
   return async(path,method='GET',data,expected=200)=>{
     const req=new Request(origin+path,{method,headers:{origin,'content-type':'application/json',cookie:[...jar].map(([k,v])=>k+'='+v).join('; ')},...(method==='GET'?{}:{body:JSON.stringify(data??{})})});
     const r=await app.fetch(req,{DB,CLIENT_IP:'192.0.2.153'});
     for(const s of r.headers.getSetCookie()){const [k,v]=s.split(';')[0].split('=');jar.set(k,v);}
     const b=await r.json();if(expected!==null)assert.equal(r.status,expected,path+' '+JSON.stringify(b));return {...b,http:r.status};
   };
 }
 async function register(c,name){
   return (await c('/api/auth/register','POST',{name,email:name+'@example.test',password},201)).user;
 }
 return {DB,client,register};
}

test('workspace membership is invite-only, role changes are live, and removal returns no private workspace details',async t=>{
 const {DB,client,register}=setup(t);
 const owner=client(),editor=client(),viewer=client(),outsider=client(),guest=client();
 const host=await register(owner,'owner'),e=await register(editor,'edit'),v=await register(viewer,'read');await register(outsider,'out');
 const {workspace}=await owner('/api/workspaces','POST',{name:'工作室'},201),p='/api/workspaces/'+workspace.id;
 assert.equal(workspace.role,'owner');assert.equal((await owner('/api/workspaces')).workspaces.length,1);
 assert.equal((await outsider('/api/workspaces')).workspaces.length,0);
 await outsider(p,'GET',null,404);
 const a=await owner(p+'/invites','POST',{role:'editor'},201);
 assert.equal((await guest('/api/workspaces/invitation/'+a.token)).workspaceName,'工作室');
 const stored=await DB.prepare('SELECT * FROM workspace_invites WHERE id=?').bind(a.invitation.id).first();
 assert.notEqual(stored.token_hash,a.token);assert.equal(stored.token_hash.length,64);
 await guest('/api/workspaces/accept','POST',{token:a.token},401);
 const simultaneous=await Promise.all([editor('/api/workspaces/accept','POST',{token:a.token},null),viewer('/api/workspaces/accept','POST',{token:a.token},null)]);
 assert.equal(simultaneous.filter(x=>x.http===201).length,1);
 assert.ok(simultaneous.some(x=>[404,409].includes(x.http)));
 // Whichever participant consumed the one-time link, the owner can manage their role.
 const accepted=simultaneous[0].http===201?{client:editor,user:e}:{client:viewer,user:v};
 const other=simultaneous[0].http===201?{client:viewer,user:v}:{client:editor,user:e};
 const otherInvite=await owner(p+'/invites','POST',{role:'viewer'},201);
 await other.client('/api/workspaces/accept','POST',{token:otherInvite.token},201);
 const view=await owner(p);assert.equal(view.members.length,3);assert.equal(view.invites.length,0);
 assert.ok(!JSON.stringify(view).includes('@example.test'));
 assert.equal((await accepted.client(p)).workspace.role,'editor');assert.equal((await other.client(p)).workspace.role,'viewer');
 assert.equal((await other.client(p)).invites,undefined);
 await accepted.client(p+'/invites','POST',{role:'viewer'},403);
 await other.client(p+'/members/'+accepted.user.id,'PUT',{role:'viewer'},403);
 await owner(p+'/members/'+host.id,'DELETE',{},409);
 await owner(p+'/members/'+accepted.user.id,'PUT',{role:'viewer'});
 assert.equal((await accepted.client(p)).workspace.role,'viewer');
 const revoked=await owner(p+'/invites','POST',{role:'editor'},201);
 await owner(p+'/invites/'+revoked.invitation.id,'DELETE',{});
 await guest('/api/workspaces/invitation/'+revoked.token,'GET',null,404);
 const expired=await owner(p+'/invites','POST',{role:'viewer'},201);
 await DB.prepare('UPDATE workspace_invites SET expires_at=0 WHERE id=?').bind(expired.invitation.id).run();
 await outsider('/api/workspaces/accept','POST',{token:expired.token},404);
 await accepted.client(p+'/members/'+accepted.user.id,'DELETE',{});
 await accepted.client(p,'GET',null,404);
 await owner(p+'/members/'+other.user.id,'DELETE',{});
 await other.client(p,'GET',null,404);
 assert.equal((await owner(p)).members.length,1);
});

test('workspace ownership removal preserves other creators poll ownership and their original data',async t=>{
 const {DB,client,register}=setup(t);const host=client(), editor=client(),outsider=client();
 const h=await register(host,'principal'), e=await register(editor,'creator');await register(outsider,'extra');
 const {workspace:w}=await host('/api/workspaces','POST',{name:'跨区项目'},201),path='/api/workspaces/'+w.id;
 const inv=await host(path+'/invites','POST',{role:'editor'},201);
 await editor('/api/workspaces/accept','POST',{token:inv.token},201);
 const fixtureYear=new Date().getUTCFullYear()+1;
 const p=await editor('/api/polls','POST',{workspaceId:w.id,title:'会议',description:'设计复核',location:'办公室',timezone:'UTC',duration:30,slots:[fixtureYear+'-01-01T18:00:00Z',fixtureYear+'-01-02T18:00:00Z']},201);
 await editor(path+'/members/'+e.id,'DELETE',{});
 const pollPath='/api/polls/'+p.poll.id;
 await editor(pollPath+'/details','PUT',{title:'不应可改',description:'',location:''},403);
 const own=(await editor('/api/polls')).polls;assert.ok(!own.some(x=>x.id===p.poll.id));
 await host('/api/auth/account','DELETE',{password});
 const stored=await DB.prepare('SELECT owner_id,workspace_id,title FROM polls WHERE id=?').bind(p.poll.id).first();
 assert.equal(stored.owner_id,e.id);assert.equal(stored.workspace_id,null);assert.equal(stored.title,'会议');
 assert.ok((await editor('/api/polls')).polls.some(x=>x.id===p.poll.id));
});

test('account profile, device revocation and password-authorized export use only the current account',async t=>{
 const {client,register,DB}=setup(t),primary=client(),otherDevice=client(),outsider=client();
 const user=await register(primary,'person'),other=await register(outsider,'other');
 await otherDevice('/api/auth/login','POST',{email:user.email,password});
 const profile=await primary('/api/account/profile','PUT',{name:'新称呼'});assert.equal(profile.user.name,'新称呼');
 assert.equal((await otherDevice('/api/account/profile')).user.name,'新称呼');
 const s=(await primary('/api/account/sessions')).sessions;assert.equal(s.length,2);assert.equal(s.filter(r=>r.current).length,1);
 assert.deepEqual(Object.keys(s[0]).sort(),['createdAt','current','expiresAt','id','lastSeenAt']);
 const target=s.find(r=>!r.current).id;
 await outsider('/api/account/sessions/'+target,'DELETE',{},404);
 await primary('/api/account/sessions/'+target,'DELETE',{});assert.equal((await otherDevice('/api/me')).user,null);
 const {workspace:w}=await primary('/api/workspaces','POST',{name:'私人团队'},201);
 const data=await primary('/api/account/export','POST',{password});
 assert.equal(data.profile.email,user.email);assert.equal(data.profile.name,'新称呼');
 assert.equal(data.workspaces[0].id,w.id);assert.equal(data.sessions.length,1);
 for(const forbidden of ['token_hash','password_hash','recovery_hash',other.email,password])assert.ok(!JSON.stringify(data).includes(forbidden));
 await primary('/api/account/export','POST',{password:'bad value'},401);
 const cur=(await primary('/api/account/sessions')).sessions[0];
 await primary('/api/account/sessions/'+cur.id,'DELETE',{});assert.equal((await primary('/api/me')).user,null);
});

test('large account export spans multiple appointment pages and excludes every guest credential',async t=>{
 const {DB,client,register}=setup(t),c=client(),other=client();const user=await register(c,'archive'), second=await register(other,'unrelated');
 const type='0'.repeat(32),outsiderType='1'.repeat(32);
 for(const [id,owner] of [[type,user.id],[outsiderType,second.id]])
  await DB.prepare('INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at) VALUES (?,?,?,30,30,0,0,0,30,0,?)').bind(id,owner,'会面','2026-12-28T00:00:00Z').run();
 for(let i=0;i<130;i++){
  const id=(i+2).toString(16).padStart(32,'0');
  await DB.prepare('INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at,active,archived) VALUES (?,?,?,30,30,0,0,0,30,0,?,0,1)').bind(id,user.id,'过往链接','2026-12-28T00:00:00Z').run();
 }
 for(let i=0;i<270;i++){
  const start=Date.UTC(2030,0,1)+Math.floor(i/3)*3600000,owner=i===269?second.id:user.id,kind=i===269?outsiderType:type;
  const id=i.toString(16).padStart(32,'0');
  await DB.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,guest_note,created_at) VALUES (?,?,?,?,?,'UTC',?,?,?,?,'hidden guest','hidden contact','hidden note',?)").bind(id,kind,owner,id+'0'.repeat(32),'会面',start,start+1800000,start,start+1800000,'2026-12-28T00:00:00Z').run();
 }
 const data=await c('/api/account/export','POST',{password});
 assert.equal(data.appointmentTypes.length,131);assert.equal(data.appointments.length,269);
 assert.equal(new Set(data.appointments.map(x=>x.id)).size,269);
 assert.ok(!data.appointments.some(x=>x.type_id===outsiderType));
 for(const privateField of ['key_hash','hidden guest','hidden contact','hidden note'])assert.ok(!JSON.stringify(data).includes(privateField));
});

test('password-confirmed export includes only the current account subscription settings, never its read credential',async t=>{
 const {DB,client,register}=setup(t),a=client(),b=client();
 const ua=await register(a,'feed-owner-a'),ub=await register(b,'feed-owner-b');
 const sa=await a('/api/calendar/subscription','POST',{mode:'busy',horizonDays:90,locale:'en'},201);
 const sb=await b('/api/calendar/subscription','POST',{mode:'details',horizonDays:180,locale:'zh-CN'},201);
 await a('/api/account/export','POST',{password:'Incorrect password'},401);
 const result=await a('/api/account/export','POST',{password});
 assert.deepEqual(Object.keys(result.calendarSubscription).sort(),['createdAt','horizonDays','locale','mode','updatedAt']);
 assert.equal(result.calendarSubscription.mode,'busy');assert.equal(result.calendarSubscription.horizonDays,90);assert.equal(result.calendarSubscription.locale,'en');
 const secret=(await DB.prepare('SELECT token_hash,revision FROM calendar_subscriptions WHERE owner_id=?').bind(ua.id).first());
 for(const value of [secret.token_hash,secret.revision,sa.path,sb.path,ub.email])assert.ok(!JSON.stringify(result).includes(value));
 await a('/api/calendar/subscription','DELETE',{revision:sa.subscription.revision});
 assert.equal((await a('/api/account/export','POST',{password})).calendarSubscription,null);
 assert.equal((await b('/api/account/export','POST',{password})).calendarSubscription.mode,'details');
});

test('personal and shared activity lists follow live team membership, including archived items and tied dates', async t => {
  const { DB, client, register } = setup(t);
  const account = client(), peer = client();
  const me = await register(account, 'organizer'), other = await register(peer, 'teamlead');
  const id = n => n.toString(16).padStart(32, '0');
  const [own, edit, view, foreign] = [1, 2, 3, 4].map(id);
  for (const [team, owner, name] of [[own, me, 'My team'], [edit, other, 'Editors'], [view, other, 'Readers'], [foreign, other, 'Another team']]) {
    await DB.prepare('INSERT INTO workspaces(id,owner_id,name,created_at) VALUES(?,?,?,100)')
      .bind(team, owner.id, name).run();
  }
  // An overlapping membership must not duplicate the owner's team or downgrade its role.
  for (const [team, role] of [[own, 'viewer'], [edit, 'editor'], [view, 'viewer']]) {
    await DB.prepare('INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,100)')
      .bind(team, me.id, role).run();
  }
  const fixtures = [
    [1, me, null, false], [2, other, own, false], [3, me, edit, false],
    [4, other, view, true], [5, me, foreign, false], [6, other, null, false],
  ];
  for (const table of ['polls', 'series']) {
    const series = table === 'series';
    const insert = DB.prepare(`INSERT INTO ${table}(id,owner_id,workspace_id,title,timezone,duration,slots,created_at,archived${series ? ',session_count' : ''})
      VALUES(?,?,?,?,'UTC',30,?,'2030-01-01',?${series ? ',2' : ''})`);
    const slots = JSON.stringify([1, 2, 3].map(n => ({ id: 's' + n, start: `2030-02-0${n}T10:00:00Z` })));
    for (const [number, owner, team, archived] of fixtures) {
      await insert.bind(id(number), owner.id, team, 'Event ' + number, slots, Number(archived)).run();
    }
  }
  async function checkLists(expectedEvents, teams) {
    const { workspaces } = await account('/api/workspaces');
    assert.deepEqual(workspaces.map(w => [w.id, w.role]), teams);
    for (const key of ['polls', 'series']) {
      const result = (await account('/api/' + key))[key];
      assert.deepEqual(result.map(row => row.id), expectedEvents.map(id));
      assert.equal(result.find(row => row.id === id(4)).archived, true);
      assert.equal(result.find(row => row.id === id(4)).workspaceName, 'Readers');
    }
  }
  await checkLists([1, 2, 3, 4], [[own, 'owner'], [edit, 'editor'], [view, 'viewer']]);
  await peer('/api/workspaces/' + edit + '/members/' + me.id, 'DELETE', {});
  // The creator's revoked team events must not reappear as personal events.
  await checkLists([1, 2, 4], [[own, 'owner'], [view, 'viewer']]);
});

import {modernBallotBody} from './modern-response.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankSlots,calendarDocument,polls} from '../src/polls.mjs';
import {openDatabase} from '../server/database.mjs';
import {HttpError} from '../src/http.mjs';

const fixtureYear=new Date().getUTCFullYear()+1;
const starts=['10-29T09:00:00.000Z','10-30T10:30:00.000Z','10-31T10:30:00.000Z'].map(x=>fixtureYear+'-'+x);
// Last Sunday in October gives a realistic explicit-offset fold in Berlin.
const endOct=new Date(Date.UTC(fixtureYear,10,0));
const foldDay=String(endOct.getUTCDate()-endOct.getUTCDay()).padStart(2,'0');
const base={title:'秋季徒步路线会',description:'带上水壶，山下见。',duration:75,timezone:'Asia/Shanghai',location:'南门茶室',slots:starts};
const origin='https://example.org';
function visitor(env,user=null){
 const jar=new Map();
 return async function send(path,method='GET',data){
  data=await modernBallotBody(path,method,data,async event=>(await send(event)).data);
  const header=[...jar].filter(([,v])=>path===v.path||path.startsWith(v.path+'/')).map(([k,v])=>k+'='+v.value).join('; ');
  const req=new Request(origin+path,{method,headers:{'Content-Type':'application/json',cookie:header,origin},...(data?{body:JSON.stringify(data)}:{})});
  let r;try{r=await polls(req,env,{user});}catch(e){if(!(e instanceof HttpError))throw e;r=new Response(JSON.stringify({error:e.message}),{status:e.status,headers:{'content-type':'application/json'}});}
  for(const s of r.headers.getSetCookie()){const [,key,val]=/^([^=]+)=([^;]+)/.exec(s);jar.set(key,{value:val,path:/; Path=([^;]+)/i.exec(s)[1]});}
  return {status:r.status,text:await r.clone().text(),data:r.headers.get('content-type')?.includes('json')?await r.json():null,headers:r.headers};
 };
}
const choices=(s,vals)=>Object.fromEntries(s.map((v,i)=>[v.id,vals[i]]));
async function harness(t){
 const DB=openDatabase(), env={DB};t.after(()=>DB.close());
 // Register through the same public account route used by a newly signed-up organizer.
 const {auth}=await import('../src/auth.mjs');
 const account=async(email,name)=>{
   const req=new Request(origin+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email,name,password:'Long-Meadow!27-Season'})});
   const res=await auth(req,env,{user:null});assert.ok([200,201].includes(res.status));return (await res.json()).user;
 };
 const alice=await account('alice@example.org','路遥'), bob=await account('bob@example.org','安然');
 const host=visitor(env,alice),other=visitor(env,bob),guest=visitor(env),guest2=visitor(env);
 const result=await host('/api/polls','POST',base);assert.equal(result.status,201);
 const p=result.data.poll;return {DB,env,host,other,guest,guest2,p,path:'/api/polls/'+p.id};
}
test('排序优先照顾必到成员、其次冲突与确定性；同分按实际时间',()=>{
 const s=['A','B','C'].map((id,i)=>({id,start:starts[i]}));
 const v=[{required:true,choices:{A:'maybe',B:'yes',C:'no'}},{required:false,choices:{A:'yes',B:'no',C:'yes'}}];
 const result=rankSlots(s,v);assert.deepEqual(result.map(x=>x.slotId),['B','A','C']);
 assert.deepEqual(result[0],{slotId:'B',yes:1,maybe:0,no:1,unanswered:0,requiredNo:0,requiredMaybe:0,requiredUnanswered:0});
 assert.deepEqual(rankSlots([...s].reverse(),[]).map(x=>x.slotId),['A','B','C']);
});
test('日历转义、中文 UTF-8 折行、时长跨日、稳定 UID 和修订号',async()=>{
 const p={id:'p123',finalized_at:'2028-10-30T12:34:56Z',sequence:2,title:'一起，去散步'.repeat(16),description:'A;B,C\\D\r\nEND:VEVENT',location:'街角;咖啡',duration:75};
 const out=await calendarDocument(p,{start:'2028-10-30T23:30:00Z'});
 for(const line of out.split('\r\n'))assert.ok(Buffer.byteLength(line,'utf8')<=75,line);
 assert.ok(out.includes('DTEND:20281031T004500Z\r\n'));assert.ok(out.includes('DTSTAMP:20281030T123456Z\r\n'));assert.ok(out.includes('SEQUENCE:2\r\n'));assert.match(out.replaceAll('\r\n ',''),/UID:[0-9a-f]{64}@rendeloom\r\n/);assert.ok(!out.includes('UID:p123@'));
 assert.ok(out.replaceAll('\r\n ','').includes('SUMMARY:'+p.title+'\r\n'));assert.ok(out.includes('A\\;B\\,C\\\\D\\nEND:VEVENT'));assert.equal(out.split('\r\nEND:VEVENT\r\n').length,2);
});
test('完整旅程：多人回票、隐私、必到、最终选择、日历与重新开放',async t=>{
 const {host,other,guest,guest2,p,path}=await harness(t),s=p.slots;
 assert.equal((await other('/api/polls')).data.polls.length,0);
 assert.equal((await guest('/api/polls')).status,401);
 const publicView=await guest(path);assert.equal(publicView.data.people,undefined);assert.equal(publicView.data.mine,null);
 assert.match(publicView.headers.get('set-cookie'),/HttpOnly/);assert.match(publicView.headers.get('set-cookie'),/Secure/);
 assert.equal((await guest(path+'/calendar.ics')).status,409);
 await Promise.all([guest(path+'/ballot','PUT',{name:'小林',choices:choices(s,['no','yes','maybe'])}),guest2(path+'/ballot','PUT',{name:'阿青',choices:choices(s,['yes','no','maybe'])})]);
 const gv=(await guest(path)).data;assert.equal(gv.mine.name,'小林');assert.equal(gv.poll.responseCount,2);assert.equal(gv.people,undefined);assert.ok(!JSON.stringify(gv).includes('阿青'));
 let h=(await host(path)).data;assert.equal(h.people.length,2);
 const who=h.people.find(x=>x.name==='小林').id;
 assert.equal((await other(path+'/people/'+who,'PUT',{required:true})).status,403);
 assert.equal((await host(path+'/people/'+who,'PUT',{required:true})).status,200);assert.equal((await host(path)).data.ranking[0].slotId,s[1].id);
 assert.equal((await other(path+'/finalize','POST',{slotId:s[1].id})).status,403);
 assert.equal((await host(path+'/finalize','POST',{slotId:s[1].id})).status,200);
 assert.equal((await host(path+'/finalize','POST',{slotId:s[1].id})).status,200);
 assert.equal((await host(path+'/finalize','POST',{slotId:s[2].id})).status,409);
 assert.equal((await guest(path+'/ballot','DELETE')).status,409);assert.equal((await host(path+'/people/'+who,'PUT',{required:false})).status,409);
 assert.ok((await guest(path+'/calendar.ics')).text.includes('DTSTART:'+fixtureYear+'1030T103000Z'));
 assert.equal((await host(path+'/reopen','POST',{})).status,200);
 assert.equal((await guest(path+'/ballot','PUT',{name:'小林',choices:choices(s,['yes','maybe','no'])})).status,200);
 assert.equal((await guest(path)).data.poll.responseCount,2);assert.equal((await host(path)).data.people.find(x=>x.id===who).required,true);
 assert.equal((await guest(path+'/ballot','DELETE')).status,200);assert.equal((await guest(path)).data.poll.responseCount,1);
 await host(path+'/finalize','POST',{slotId:s[2].id});assert.match((await guest(path+'/calendar.ics')).text,/SEQUENCE:2/);
 assert.equal((await other(path,'DELETE')).status,403);assert.equal((await host(path,'DELETE')).status,200);assert.equal((await guest(path)).status,404);
});
test('创建边界、时区转换、无效回复与独立活动令牌',async t=>{
 const {host,guest,env,p,path}=await harness(t);
 for(const patch of [{title:' '},{duration:4},{duration:1441},{timezone:'Ocean/Mars'},{slots:starts.slice(0,1)},{slots:[starts[0],fixtureYear+'-10-29T10:00:00+01:00']},{slots:['2027-02-29T00:00:00Z',starts[1]]},{slots:[fixtureYear+'-10-30T22:30',starts[1]]}])assert.equal((await host('/api/polls','POST',{...base,...patch})).status,400,JSON.stringify(patch));
 const dl=await host('/api/polls','POST',{...base,timezone:'Europe/Berlin',slots:[fixtureYear+'-10-'+foldDay+'T02:30:00+01:00',fixtureYear+'-10-'+foldDay+'T02:30:00+02:00']});
 assert.equal(dl.status,201);assert.equal(Date.parse(dl.data.poll.slots[1].start)-Date.parse(dl.data.poll.slots[0].start),3600000);
 const cs=choices(p.slots,['yes','yes','yes']);
 for(const choice of [null,{},[],{...cs,extra:'yes'},{...cs,[p.slots[0].id]:'available'}])assert.equal((await guest(path+'/ballot','PUT',{name:'test',choices:choice})).status,400);
 await guest(path+'/ballot','PUT',{name:'山口',choices:cs});assert.equal((await visitor(env)(path)).data.mine,null);
 const other='/api/polls/'+dl.data.poll.id;assert.equal((await guest(other)).data.mine,null);
 const race=await Promise.all(p.slots.slice(0,2).map(s=>host(path+'/finalize','POST',{slotId:s.id})));assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
});

test('主办方仅能移除自己的开放活动中的回应，已定档回应保持完整',async t=>{
 const {host,other,guest,p,path}=await harness(t);
 const vote={name:'同行伙伴',choices:choices(p.slots,['yes','maybe','no'])};
 assert.equal((await guest(path+'/ballot','PUT',vote)).status,200);
 const before=(await host(path)).data.people[0].id,replyPath=path+'/people/'+before;
 assert.equal((await guest(replyPath,'DELETE')).status,401);
 assert.equal((await other(replyPath,'DELETE')).status,403);
 await host(path+'/finalize','POST',{slotId:p.slots[0].id});
 const cal=await guest(path+'/calendar.ics');
 assert.equal(cal.status,200);assert.ok(!cal.text.includes(p.id));
 const uid=cal.text.replaceAll('\r\n ','').match(/UID:([^\r]+)\r\n/)[1];
 assert.equal((await host(replyPath,'DELETE')).status,409);
 await host(path+'/reopen','POST',{});
 assert.equal((await host(replyPath,'DELETE')).status,200);assert.equal((await host(replyPath,'DELETE')).status,200);
 const after=(await guest(path)).data;assert.equal(after.mine,null);assert.equal(after.poll.responseCount,0);
 await host(path+'/finalize','POST',{slotId:p.slots[1].id});
 const reread=(await guest(path+'/calendar.ics')).text.replaceAll('\r\n ','');
 assert.ok(reread.includes('UID:'+uid+'\r\n'));assert.match(reread,/SEQUENCE:2/);
});
test('同一 IPv6 网络的新增回票限额集体生效，已有回应可继续编辑，独立网络正常',async t=>{
 const {env,p,path,host}=await harness(t);
 const v={name:'新来访',choices:choices(p.slots,['yes','yes','yes'])};
 const same=(n)=>visitor({...env,CLIENT_IP:'2001:db8:1:2::'+n.toString(16)});
 const first=same(1);assert.equal((await first(path+'/ballot','PUT',v)).status,200);
 for(let i=2;i<=60;i++)assert.equal((await same(i)(path+'/ballot','PUT',v)).status,200);
 assert.equal((await same(99)(path+'/ballot','PUT',v)).status,429);
 assert.equal((await first(path+'/ballot','PUT',{...v,name:'已修改'})).status,200);
 assert.equal((await first(path)).data.mine.name,'已修改');
 assert.equal((await visitor({...env,CLIENT_IP:'2001:db8:1:3::1'})(path+'/ballot','PUT',v)).status,200);
 assert.equal((await host(path)).data.poll.responseCount,61);
});

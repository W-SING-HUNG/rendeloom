import {modernBallotBody} from './modern-response.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port;
  await new Promise((r) => server.close(r)); return port;
}

test('real HTTP: account lifecycle, private ballots, ranking, finalization and interoperable calendar', { timeout: 60000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rendeloom-contract-'));
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server/start.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: String(port), HOST:'127.0.0.1', DATABASE_PATH: join(dir, 'qa.sqlite') },
    stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32'
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', b => output = (output + b).slice(-3000));
  t.after(async () => {
    try { if (process.platform === 'win32') child.kill(); else process.kill(-child.pid, 'SIGTERM'); } catch {}
    await rm(dir, { recursive: true, force: true });
  });
  let alive = false;
  for (let i=0; i<120; i++) {
    if (child.exitCode !== null) break;
    try { if ((await fetch(base + '/healthz')).ok) { alive=true; break; } } catch {}
    await sleep(100);
  }
  assert.ok(alive, 'server failed to become healthy: ' + output);

  function client() {
    const cookies = new Map();
    return async function send(path, method='GET', body, statuses) {
  body=await modernBallotBody(path,method,body,async event=>(await send(event)).json);
      const headers = { origin: base };
      if (cookies.size) headers.cookie = [...cookies].map(([k,v])=>k+'='+v).join('; ');
      if (method !== 'GET') headers['content-type'] = 'application/json';
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const cookie of res.headers.getSetCookie()) {
        const pair=cookie.split(';')[0], split=pair.indexOf('=');
        cookies.set(pair.slice(0,split), pair.slice(split+1));
      }
      const text = await res.text();
      if (statuses) assert.ok(statuses.includes(res.status), method+' '+path+' returned '+res.status+' '+text.slice(0,200));
      else assert.ok(res.ok, method+' '+path+' returned '+res.status+' '+text.slice(0,200));
      return { json: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined, text, res };
    };
  }
  const host=client(), other=client(), a=client(), b=client(), fresh=client();
  const pw='Canoe!Ridge67-Cedar', pw2='Harbor-Pebble66#Star', email='host@example.test';
  assert.equal((await fresh('/api/me')).json.user, null);
  const registration=(await host('/api/auth/register','POST',{email,password:pw,name:'Organizer'}));
  assert.ok(registration.json.recoveryCode);
  assert.ok(registration.res.headers.getSetCookie().some(s=>/HttpOnly/i.test(s) && /SameSite=/i.test(s)));
  await other('/api/auth/register','POST',{email:'secondary@example.test',password:pw,name:'Second'});
  const year=new Date().getUTCFullYear()+1, utc=[year+'-03-06T18:30:00.000Z', year+'-03-21T18:30:00.000Z'];
  const title='茶叙, 日程; 见面', location='线上, 一号室';
  const {json:created}=await host('/api/polls','POST',{title,location,description:'共享一个方便的时间', timezone:'America/New_York',duration:45,slots:utc});
  const id=created.poll.id, path='/api/polls/'+id;
  assert.ok((await host('/api/polls')).json.polls.some(i=>i.id===id));
  assert.ok(!(await other('/api/polls')).json.polls.some(i=>i.id===id));
  const data=(await fresh(path)).json;
  assert.equal(data.isOwner,false); assert.equal(data.mine,null);
  assert.equal(data.poll.timezone,'America/New_York');
  const byTime=[...data.poll.slots].sort((l,r)=>new Date(l.start)-new Date(r.start));
  assert.deepEqual(byTime.map(s=>new Date(s.start).toISOString()),utc);
  const [s1,s2]=byTime.map(s=>s.id);
  await fresh(path+'/calendar.ics','GET',undefined,[400,404,409,422]);
  await a(path+'/ballot','PUT',{name:'甲独立姓名', choices:{[s1]:'no',[s2]:'yes'}});
  await b(path+'/ballot','PUT',{name:'乙独立姓名', choices:{[s1]:'yes',[s2]:'no'}});
  const mine=(await a(path)).json; assert.equal(mine.mine.name,'甲独立姓名');
  assert.ok(!JSON.stringify(mine).includes('乙独立姓名'));
  const publicView=(await fresh(path)).json;
  assert.equal(publicView.poll.responseCount,2); assert.ok(!publicView.people);
  for(const privateValue of ['甲独立姓名','乙独立姓名',email]) assert.ok(!JSON.stringify(publicView).includes(privateValue));
  const roster=(await host(path)).json.people, pid=roster.find(p=>p.name==='甲独立姓名').id;
  await other(path+'/people/'+pid,'PUT',{required:true},[401,403,404]);
  await host(path+'/people/'+pid,'PUT',{required:true});
  assert.equal((await fresh(path)).json.ranking[0].slotId,s2);
  await other(path+'/finalize','POST',{slotId:s1},[401,403,404]);
  await host(path+'/finalize','POST',{slotId:s2});
  await b(path+'/ballot','PUT',{name:'乙独立姓名',choices:{[s1]:'no',[s2]:'yes'}},[400,403,409,422]);
  const cal=await fresh(path+'/calendar.ics'), folded=cal.text.replace(/\r\n[ \t]/g,'');
  assert.match(cal.res.headers.get('content-type'),/text\/calendar/);
  assert.ok(!/(?<!\r)\n/.test(cal.text)); assert.ok(cal.text.split('\r\n').every(l=>Buffer.byteLength(l)<=75));
  assert.ok(folded.includes('BEGIN:VCALENDAR') && folded.includes('END:VEVENT'));
  assert.ok(folded.includes('DTSTART:'+year+'0321T183000Z') && folded.includes('DTEND:'+year+'0321T191500Z'));
  assert.ok(folded.includes('SUMMARY:茶叙\\, 日程\\; 见面')); assert.ok(!folded.includes(email));
  await host(path+'/reopen','POST',{});
  await b(path+'/ballot','DELETE'); assert.equal((await fresh(path)).json.poll.responseCount,1);
  await a(path+'/ballot','PUT',{name:'甲独立姓名',choices:{[s1]:'yes',[s2]:'maybe'}});
  assert.equal((await fresh(path)).json.poll.responseCount,1);
  const logged=client(); await logged('/api/auth/login','POST',{email,password:pw});
  await host('/api/auth/logout','POST',{}); assert.equal((await host('/api/me')).json.user,null);
  const recovery=client();
  const rev=(await recovery('/api/auth/recover','POST',{email,recoveryCode:registration.json.recoveryCode,password:pw2})).json;
  assert.ok(rev.recoveryCode && rev.recoveryCode!==registration.json.recoveryCode);
  assert.equal((await logged('/api/me')).json.user,null);
  await recovery('/api/auth/account','DELETE',{password:pw2});
  await fresh(path,'GET',undefined,[404,410]); assert.equal((await recovery('/api/me')).json.user,null);
});

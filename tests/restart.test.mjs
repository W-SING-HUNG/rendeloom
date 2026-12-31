import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('a clean restart retains sessions, ballots, account recovery and the existing rate limit window', {timeout:30000}, async t=>{
 const dir=await mkdtemp(join(tmpdir(),'rendeloom-restart-'));
 let child, origin;
 async function start() {
   child=spawn(process.execPath,['server/start.mjs'],{cwd:new URL('../',import.meta.url),
     env:{...process.env,HOST:'127.0.0.1',PORT:'0',PUBLIC_ORIGIN:'',DATABASE_PATH:join(dir,'main.sqlite')},
     stdio:['ignore','pipe','pipe']});
   const service=child;
   await new Promise((resolve,reject)=>{
     let stdout='',stderr='';
     const timer=setTimeout(()=>reject(Error('server did not listen: '+stderr)),10000);
     service.stderr.on('data',s=>{stderr=(stderr+s).slice(-600)});
     service.on('error',e=>{clearTimeout(timer);reject(e)});
     service.once('exit',()=>{clearTimeout(timer);reject(Error('server exited: '+stderr))});
     service.stdout.on('data',s=>{stdout+=s;const m=/http:\/\/127\.0\.0\.1:\d+/.exec(stdout);if(m){clearTimeout(timer);origin=m[0];resolve();}});
   });
 }
 async function stop(){
   if(!child || child.exitCode!==null || child.signalCode!==null)return;
   const exited=once(child,'exit');child.kill('SIGTERM');await exited;
 }
 t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
 async function call(path,method='GET',body,token) {
   const res=await fetch(origin+path,{method,headers:{origin,'content-type':'application/json',...(token?{cookie:token}:{})},
     body:body===undefined?undefined:JSON.stringify(body)});
   return {status:res.status,body:await res.json(),cookie:res.headers.getSetCookie()[0]?.split(';')[0]};
 }
 await start();
 const email='family@example.org', password='Family Gathering 101', password2='Gathering Later 202';
 const signup=await call('/api/auth/register','POST',{name:'小宁',email,password});assert.equal(signup.status,201);
 const host=signup.cookie;
 const fixtureYear=new Date().getUTCFullYear()+1;
 const poll=await call('/api/polls','POST',{title:'一起吃饭',timezone:'Asia/Shanghai',duration:60,
   slots:[fixtureYear+'-08-04T09:00:00.000Z',fixtureYear+'-08-05T09:00:00.000Z']},host);assert.equal(poll.status,201);
 const path='/api/polls/'+poll.body.poll.id;const entry=await call(path);assert.ok(entry.cookie);
 const slots=entry.body.poll.slots;const vote=await call(path+'/ballot','PUT',{name:'小珂',responseId:null,choices:{[slots[0].id]:'yes',[slots[1].id]:'maybe'}},entry.cookie);assert.equal(vote.status,200);
 // Fill four of the six recovery attempts available per half-hour on a separate mailbox.
 for(let i=0;i<4;i++)assert.equal((await call('/api/auth/recover','POST',{email:'other@example.org',recoveryCode:'invalid',password:password2})).status,401);
 await stop();await start();
 assert.equal((await call('/api/me','GET',undefined,host)).body.user.email,email);
 const saved=await call(path,'GET',undefined,entry.cookie);assert.equal(saved.status,200);
 assert.equal(saved.body.poll.responseCount,1);assert.equal(saved.body.mine.name,'小珂');
 for(let i=0;i<2;i++)assert.equal((await call('/api/auth/recover','POST',{email:'other@example.org',recoveryCode:'invalid',password:password2})).status,401);
 const limits=await call('/api/auth/recover','POST',{email:'other@example.org',recoveryCode:'invalid',password:password2});assert.equal(limits.status,429);
 const recovered=await call('/api/auth/recover','POST',{email,password:password2,recoveryCode:signup.body.recoveryCode});assert.equal(recovered.status,200);
 assert.equal((await call('/api/me','GET',undefined,host)).body.user,null);
 assert.equal((await call('/api/auth/account','DELETE',{password:password2},recovered.cookie)).status,200);
 await stop();await start();
 assert.equal((await call(path)).status,404);assert.equal((await call('/api/me','GET',undefined,recovered.cookie)).body.user,null);
});

test('an already migrated service starts and serves health during an independent write', {timeout:20000}, async t=>{
  const {openDatabase}=await import('../server/database.mjs');
  const {DatabaseSync}=await import('node:sqlite');
  const dir=await mkdtemp(join(tmpdir(),'rendeloom-rolling-start-'));
  const file=join(dir,'current.sqlite');
  openDatabase(file).close();
  const writer=new DatabaseSync(file);
  let child;
  t.after(async()=>{
    if(child&&child.exitCode===null&&child.signalCode===null){
      const exit=once(child,'exit');child.kill('SIGTERM');await exit;
    }
    writer.close();await rm(dir,{recursive:true,force:true});
  });
  writer.exec('BEGIN IMMEDIATE');
  child=spawn(process.execPath,['server/start.mjs'],{cwd:new URL('../',import.meta.url),
    env:{...process.env,HOST:'127.0.0.1',PORT:'0',PUBLIC_ORIGIN:'',DATABASE_PATH:file},
    stdio:['ignore','pipe','pipe']});
  const origin=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('startup did not finish with concurrent writer')),12000);
    let stdout='',stderr='';
    child.on('error',e=>{clearTimeout(timeout);reject(e);});
    child.once('exit',()=>{clearTimeout(timeout);reject(Error('server exited: '+stderr));});
    child.stderr.on('data',s=>{stderr=(stderr+s).slice(-500);});
    child.stdout.on('data',s=>{stdout+=s;const m=/http:\/\/127\.0\.0\.1:\d+/.exec(stdout);if(m){clearTimeout(timeout);resolve(m[0]);}});
  });
  const health=await fetch(origin+'/healthz');assert.equal(health.status,200);
  assert.deepEqual(await health.json(),{status:'ok'});
  writer.exec('ROLLBACK');
});

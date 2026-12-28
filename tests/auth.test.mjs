import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';
import {COMMON_PASSWORD_SHA256} from '../src/password-common.mjs';

const base='https://time.example';
const email='casey@example.org',name='晓怡',pass='Bamboo Hills 9823',pass2='Orchard Winds 3714';
function fixture(t){
  const DB=openDatabase(); t.after(()=>DB.close());
  const app=createWorker(async()=>null);
  const send=async(path,{method='GET',body,token,headers={},ip='192.0.2.10'}={})=>{
    const req=new Request(base+path,{method,headers:{origin:base,...(body!==undefined?{'content-type':'application/json'}:{}),...(token?{cookie:token}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const response=await app.fetch(req,{DB,CLIENT_IP:ip});
    const cookies=response.headers.getSetCookie();
    return {status:response.status,body:await response.json(),cookie:cookies[0]?.split(';')[0],setCookie:cookies[0]??'',headers:response.headers};
  };
  const route=(op,body,token,extra={})=>send('/api/auth/'+op,{method:op==='account'?'DELETE':'POST',body,token,...extra});
  const me=(token)=>send('/api/me',{token});
  const register=(over={})=>route('register',{email,name,password:pass,...over});
  return {DB,send,route,me,register};
}
test('register exposes only profile, creates a host-only opaque session, stores no credential in plaintext',async t=>{
 const {DB,me,register,route}=fixture(t);
 const reg=await register({email:'  CASEY@Example.ORG ',name:' 晓怡 '});
 assert.equal(reg.status,201); assert.match(reg.setCookie,/^__Host-rl_session=[0-9a-f]{64};/);
 for(const attribute of ['; Path=/','; Secure','; HttpOnly','; SameSite=Lax']) assert.ok(reg.setCookie.includes(attribute));
 assert.ok(!reg.setCookie.includes('Domain='));assert.equal(reg.headers.get('cache-control'),'no-store');
 assert.deepEqual(Object.keys(reg.body.user).sort(),['email','id','name']);
 assert.match(reg.body.recoveryCode,/^(?:[A-F\d]{5}-){7}[A-F\d]{5}$/);
 assert.deepEqual((await me(reg.cookie)).body.user,reg.body.user);
 const stored=await DB.prepare('SELECT * FROM users').first();
 assert.equal(stored.email,email);assert.equal(stored.name,name);
 assert.match(stored.password_hash,/^[0-9a-f]{64}$/);assert.match(stored.password_salt,/^[0-9a-f]{32}$/);
 const session=await DB.prepare('SELECT * FROM auth_sessions').first();
 assert.notEqual(session.token_hash,reg.cookie.split('=')[1]);assert.notEqual(stored.recovery_hash,reg.body.recoveryCode.replaceAll('-','').toLowerCase());
 const other=await register({email:'louis@example.org'});assert.equal(other.status,201);
 const second=await DB.prepare('SELECT * FROM users WHERE id=?').bind(other.body.user.id).first();
 assert.notEqual(second.password_hash,stored.password_hash);assert.notEqual(second.password_salt,stored.password_salt);
 const duplicate=await register({email:email.toUpperCase()});assert.equal(duplicate.status,409);assert.equal(duplicate.cookie,undefined);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM users').first()).n,2);
 const login=await route('login',{email,password:pass});assert.equal(login.status,200);assert.equal(login.body.recoveryCode,undefined);
 const wrong=await route('login',{email,password:'Not the password here'}),missing=await route('login',{email:'missing@example.org',password:pass});
 assert.deepEqual([wrong.status,wrong.body],[missing.status,missing.body]);
 assert.equal((await route('logout',{},reg.cookie)).status,200);assert.equal((await me(reg.cookie)).body.user,null);
 assert.equal((await me(login.cookie)).body.user.email,email);
});
test('password change requires the current password and immediately rotates all active sessions',async t=>{
 const {register,route,me}=fixture(t);const reg=await register();
 const logged=await route('login',{email,password:pass});assert.equal(logged.status,200);
 assert.equal((await route('password',{currentPassword:'wrong',password:pass2},reg.cookie)).status,401);
 assert.equal((await route('password',{currentPassword:pass,password:pass},reg.cookie)).status,400);
 const change=await route('password',{currentPassword:pass,password:pass2},reg.cookie);assert.equal(change.status,200);
 assert.equal((await me(reg.cookie)).body.user,null);assert.equal((await me(logged.cookie)).body.user,null);
 assert.equal((await me(change.cookie)).body.user.email,email);
 assert.equal((await route('login',{email,password:pass})).status,401);
 assert.equal((await route('login',{email,password:pass2})).status,200);
});
test('simultaneous recovery uses a code at most once, rotates it, and invalidates all old sessions',async t=>{
 const {DB,register,route,me}=fixture(t);const reg=await register();const code=reg.body.recoveryCode;
 const results=await Promise.all([1,2].map(()=>route('recover',{email,recoveryCode:code.toLowerCase(),password:pass2})));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,401]); const winner=results.find(r=>r.status===200);
 assert.notEqual(winner.body.recoveryCode,code);assert.equal((await me(reg.cookie)).body.user,null);
 assert.equal((await me(winner.cookie)).body.user.email,email);
 assert.equal((await route('recover',{email,password:pass,recoveryCode:code})).status,401);
 assert.equal((await route('account',{password:pass},winner.cookie)).status,401);
 const gone=await route('account',{password:pass2},winner.cookie);
 assert.equal(gone.status,200);assert.match(gone.setCookie,/Max-Age=0/);
 assert.equal((await me(winner.cookie)).body.user,null);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM auth_sessions').first()).n,0);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM users').first()).n,0);
});
test('rejects bad fields or cross-origin mutations; does not create a session for invalid or expired tokens',async t=>{
 const {DB,register,route,send,me}=fixture(t);
 for (const e of ['a@','a@localhost','a..b@example.com','a@-invalid.org']) assert.equal((await register({email:e})).status,400);
 assert.equal((await register({password:'short'})).status,400);assert.equal((await register({name:'\u202e'})).status,400);
 assert.equal((await route('register',{email,name,password:pass},null,{headers:{origin:'https://different.example'}})).status,403);
 assert.equal((await route('login',{email,password:pass},null,{headers:{'content-type':'text/plain'}})).status,415);
 assert.equal((await send('/api/auth/login')).status,405);
 assert.equal((await me('__Host-rl_session=invalid')).body.user,null);assert.equal((await me()).body.user,null);
 const reg=await register();assert.equal(reg.status,201);
 await DB.prepare('UPDATE auth_sessions SET expires_at=0').run();
 assert.equal((await me(reg.cookie)).body.user,null);assert.equal((await route('account',{password:pass},reg.cookie)).status,401);
});
test('one network cannot monopolize recovery for an account, yet a distributed attempt budget remains bounded',async t=>{
 const {DB,register,route}=fixture(t);const reg=await register();assert.equal(reg.status,201);
 for(let i=0;i<6;i++)assert.equal((await route('recover',{email,recoveryCode:'wrong',password:pass2},null,{ip:'192.0.2.30'})).status,401);
 const blocked=await route('recover',{email,recoveryCode:'wrong',password:pass2},null,{ip:'192.0.2.30'});
 assert.equal(blocked.status,429);assert.equal(blocked.body.code,'rate_limited');assert.match(blocked.headers.get('retry-after'),/^[1-9]\d*$/);
 const legitimate=await route('recover',{email,recoveryCode:reg.body.recoveryCode,password:pass2},null,{ip:'192.0.2.31'});assert.equal(legitimate.status,200);
 // A mailbox-wide budget is charged even if every request comes from a different network.
 for(let i=0;i<24;i++)assert.equal((await route('recover',{email:'unregistered@example.org',recoveryCode:'wrong',password:pass},null,{ip:'192.0.2.'+(60+i)})).status,401);
 const global=await route('recover',{email:'unregistered@example.org',recoveryCode:'wrong',password:pass},null,{ip:'192.0.2.200'});
 assert.equal(global.status,429);assert.match(global.headers.get('retry-after'),/^[1-9]\d*$/);
 const {results}=await DB.prepare('SELECT bucket FROM auth_limits').all();assert.ok(results.every(x=>/^[a-f0-9]{64}$/.test(x.bucket)));
});

test('a single source cannot prevent a valid password sign-in from a different network',async t=>{
 const {register,route}=fixture(t);await register();
 for(let i=0;i<8;i++)assert.equal((await route('login',{email,password:'incorrect password'},null,{ip:'192.0.2.40'})).status,401);
 assert.equal((await route('login',{email,password:pass},null,{ip:'192.0.2.40'})).status,429);
 assert.equal((await route('login',{email,password:pass},null,{ip:'192.0.2.41'})).status,200);
 const missing=await route('login',{email:'not-present@example.test',password:'incorrect password'});
 const wrong=await route('login',{email,password:'incorrect password'},null,{ip:'192.0.2.42'});
 assert.deepEqual([missing.status,missing.body],[wrong.status,wrong.body]);
});

test('concurrent valid logins retain at most 20 active sessions and bulk sign-out preserves current device',async t=>{
 const {DB,register,route,me,send}=fixture(t);const first=await register();
 const logged=await Promise.all(Array.from({length:22},(_,i)=>route('login',{email,password:pass},null,{ip:'192.0.2.'+(70+i)})));
 assert.ok(logged.every(x=>x.status===200));
 const fresh=await route('login',{email,password:pass},null,{ip:'192.0.2.190'});assert.equal(fresh.status,200);
 assert.equal((await DB.prepare('SELECT count(*) AS n FROM auth_sessions').first()).n,20);
 assert.equal((await me(fresh.cookie)).body.user.email,email);
 const other=await register({email:'someone-else@example.org'});
 const path='/api/account/sessions/others';
 assert.equal((await send(path,{method:'DELETE',body:{password:'incorrect'},token:fresh.cookie})).status,401);
 const rev=await send(path,{method:'DELETE',body:{password:pass},token:fresh.cookie});assert.equal(rev.status,200);assert.equal(rev.body.revoked,19);
 assert.equal((await me(fresh.cookie)).body.user.email,email);
 assert.equal((await me(other.cookie)).body.user.email,'someone-else@example.org');
 for(const old of [first,...logged])assert.equal((await me(old.cookie)).body.user,null);
 assert.equal((await send(path,{method:'DELETE',body:{password:pass},token:fresh.cookie})).body.revoked,0);
});

test('signed-in organizer can regenerate a lost recovery code, with password confirmation and immediate invalidation',async t=>{
 const {register,route,me}=fixture(t);const reg=await register();
 assert.equal((await route('recovery-code',{password:pass})).status,401);
 assert.equal((await route('recovery-code',{password:'Wrong credential'},reg.cookie)).status,401);
 const fresh=await route('recovery-code',{password:pass},reg.cookie);
 assert.equal(fresh.status,200);assert.notEqual(fresh.body.recoveryCode,reg.body.recoveryCode);
 assert.equal((await me(reg.cookie)).body.user.email,email);
 assert.equal((await route('recover',{email,recoveryCode:reg.body.recoveryCode,password:pass2})).status,401);
 assert.equal((await route('recover',{email,recoveryCode:fresh.body.recoveryCode,password:pass2})).status,200);
 assert.equal((await me(reg.cookie)).body.user,null);
});

test('new passwords count Unicode code points, enforce 15–128 and reject the original public common-password whole value only', async t => {
  const { register, route } = fixture(t);
  const short = "短".repeat(14);
  const minimum = "橙叶海月山湖云风水石茶灯舟松🌱";
  assert.equal([...minimum].length, 15);
  const lengthError = await register({password:short});
  assert.equal(lengthError.status,400);
  assert.equal(lengthError.body.code,"weak_password");
  const longer = "🌱".repeat(129);
  assert.equal((await register({email:'long@example.test',password:longer})).status,400);
  const good = await register({email:'minimum@example.test', password:minimum});
  assert.equal(good.status,201);
  assert.equal((await route('login',{email:'minimum@example.test',password:minimum})).status,200);
  // Non-BMP accepted at 128 code points (256 UTF-16 code units).
  const maximum = "🌱🌲🌳🌴🪴🌷🌸🌻".repeat(16);
  assert.equal([...maximum].length,128);
  assert.equal((await register({email:'maximum@example.test',password:maximum})).status,201);
  assert.equal(COMMON_PASSWORD_SHA256.length,331);
  assert.equal(new Set(COMMON_PASSWORD_SHA256).size,331);
  assert.ok(COMMON_PASSWORD_SHA256.every(v=>/^[a-f0-9]{64}$/.test(v)));
  const blocked = await route('register',{name,email:'screen@example.test',password:'1234567890123456'},null,{headers:{'X-RL-Language':'en'}});
  assert.equal(blocked.status,400);
  assert.deepEqual(blocked.body,{error:'This password is common or easy to guess. Choose a long, unique password.',code:'predictable_password'});
  const accepted = await register({email:'screen@example.test',password:'Maple-1234567890123456-Cabin!'});
  assert.equal(accepted.status,201);
});

test('new passwords screen complete account context on register, validated recovery, and change without consuming recovery or leaking unknown account details', async t => {
  const { register, route, me } = fixture(t);
  const fullName = 'Autumn Harbor Name';
  const accountEmail = 'unique-identity@example.test';
  const upper = await register({name:fullName,email:accountEmail,password:fullName.toUpperCase()});
  assert.equal(upper.body.code,'predictable_password');
  const matching = await register({name:fullName,email:accountEmail,password:accountEmail});
  assert.equal(matching.body.code,'predictable_password');
  const service = await register({name:fullName,email:accountEmail,password:'RendeLoomRendeLoom'});
  assert.equal(service.body.code,'predictable_password');
  const signed = await register({name:fullName,email:accountEmail,password:pass});
  assert.equal(signed.status,201);
  const code = signed.body.recoveryCode;
  const wrong = await route('recover',{email:accountEmail,password:fullName,recoveryCode:'incorrect'});
  const missing = await route('recover',{email:'absent@example.test',password:fullName,recoveryCode:'incorrect'});
  assert.deepEqual([wrong.status,wrong.body],[missing.status,missing.body]);
  assert.equal(wrong.status,401);
  const short = await route('recover',{email:accountEmail,password:'12345678901234',recoveryCode:code});
  assert.equal(short.body.code,'weak_password');
  const predictable = await route('recover',{email:accountEmail,password:fullName,recoveryCode:code});
  assert.equal(predictable.body.code,'predictable_password');
  assert.equal((await me(signed.cookie)).body.user.email,accountEmail);
  const shortChange = await route('password',{currentPassword:pass,password:'12345678901234'},signed.cookie);
  assert.equal(shortChange.body.code,'weak_password');
  const weakChange = await route('password',{currentPassword:pass,password:'1234567890123456'},signed.cookie);
  assert.equal(weakChange.body.code,'predictable_password');
  const recovered = await route('recover',{email:accountEmail,password:pass2,recoveryCode:code});
  assert.equal(recovered.status,200);
  assert.equal((await me(signed.cookie)).body.user,null);
  assert.notEqual(recovered.body.recoveryCode,code);
});

for (const old of ['OldTea_9peak','OldTea_9summit']) test('an existing '+[...old].length+'-character credential can still sign in, confirm an account export and upgrade voluntarily without a schema migration',async t=>{
  const {DB,route,send,me,register}=fixture(t);
  assert.ok([12,14].includes([...old].length));
  const enc=new TextEncoder();
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const toHex=bytes=>Buffer.from(bytes).toString('hex');
  const key=await crypto.subtle.importKey('raw',enc.encode(old),'PBKDF2',false,['deriveBits']);
  const derived=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:100000,hash:'SHA-512'},key,256);
  const oldId='0'.repeat(31)+'1',oldEmail='legacy@example.test';
  const recovery=await crypto.subtle.digest('SHA-256',enc.encode('b'.repeat(40).toUpperCase()));
  await DB.prepare('INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(oldId,oldEmail,'Legacy organizer',toHex(salt),toHex(derived),100000,toHex(recovery),Math.floor(Date.now()/1000)).run();
  assert.equal((await register({email:'new@example.test',password:old})).body.code,'weak_password');
  const signed=await route('login',{email:oldEmail,password:old});
  assert.equal(signed.status,200);
  const verified=await send('/api/account/export',{method:'POST',body:{password:old},token:signed.cookie});
  assert.equal(verified.status,200);
  const reset=await route('recovery-code',{password:old},signed.cookie);
  assert.equal(reset.status,200);
  const second=await route('login',{email:oldEmail,password:old});
  assert.equal(second.status,200);
  const changed=await route('password',{currentPassword:old,password:pass},signed.cookie);
  assert.equal(changed.status,200);
  assert.equal((await me(second.cookie)).body.user,null);
  assert.equal((await route('login',{email:oldEmail,password:old})).status,401);
  assert.equal((await route('login',{email:oldEmail,password:pass})).status,200);
  assert.equal((await DB.prepare('SELECT password_rounds FROM users WHERE id=?').bind(oldId).first()).password_rounds,100000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {openDatabase} from '../server/database.mjs';
import {migrationFiles,migrationSource,verifyDatabaseSchema} from '../server/schema.mjs';
import {readJSON} from '../src/http.mjs';
import {localizedError} from '../src/error-locales.mjs';
import {createWorker} from '../src/worker.mjs';
const root=new URL('../',import.meta.url);
const exec=promisify(execFile);
const makeTemp=async t=>{const path=await mkdtemp(join(tmpdir(),'rl-security-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;};
const cli=(script,args,env={})=>spawnSync(process.execPath,[script,...args],{cwd:root,env:{...process.env,...env},encoding:'utf8'});

test('parallel local startup applies each migration once; a future schema is refused without downgrading',async t=>{
 const dir=await makeTemp(t),path=join(dir,'database.sqlite');
 const script=['--input-type=module','-e',"import {openDatabase} from './server/database.mjs'; const db=openDatabase(process.env.DB_TEST); db.close();"];
 await Promise.all(Array.from({length:4},()=>exec(process.execPath,script,{cwd:root,env:{...process.env,DB_TEST:path}})));
 let raw=new DatabaseSync(path);
 assert.equal(raw.prepare('SELECT count(*) AS n FROM rl_migrations').get().n,migrationFiles().length);
 assert.equal(verifyDatabaseSchema(raw).schema,'ok');
 raw.prepare("INSERT INTO rl_migrations(name) VALUES ('9999_future.sql')").run();raw.close();
 assert.throws(()=>openDatabase(path),/newer, incomplete or unrecognized/);
 raw=new DatabaseSync(path);assert.equal(raw.prepare("SELECT count(*) AS n FROM rl_migrations WHERE name='9999_future.sql'").get().n,1);raw.close();
});

test('backup verification accepts complete legacy schemas and detects missing required tables and triggers',async t=>{
 const dir=await makeTemp(t),legacy=join(dir,'legacy.sqlite'),broken=join(dir,'broken.sqlite'),missingTrigger=join(dir,'missing-trigger.sqlite'),extra=join(dir,'extra-trigger.sqlite');
 const old=new DatabaseSync(legacy);old.exec('PRAGMA foreign_keys=ON;CREATE TABLE rl_migrations(name TEXT PRIMARY KEY,applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
 for(const f of migrationFiles().slice(0,2)){for(const statement of migrationSource(f).split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean))old.prepare(statement).run();old.prepare('INSERT INTO rl_migrations(name) VALUES(?)').run(f);}old.close();
 const validated=cli('scripts/backup.mjs',['verify',legacy]);assert.equal(validated.status,0,validated.stderr);assert.equal(JSON.parse(validated.stdout).migrations,2);
 for(const path of [broken,missingTrigger,extra])openDatabase(path).close();
 const q=new DatabaseSync(broken);q.exec('DROP TABLE inbox_items');q.close();
 const q2=new DatabaseSync(missingTrigger);q2.exec('DROP TRIGGER inbox_poll_finalized');q2.close();
 const q3=new DatabaseSync(extra);q3.exec('CREATE TRIGGER undocumented_trigger AFTER INSERT ON polls BEGIN SELECT 1; END;');q3.close();
 const extraResult=cli('scripts/backup.mjs',['verify',extra]);assert.equal(extraResult.status,1);assert.match(extraResult.stderr,/not recorded/);
 assert.throws(()=>openDatabase(extra),/not recorded/);
 for(const path of [broken,missingTrigger]){const r=cli('scripts/backup.mjs',['verify',path]);assert.equal(r.status,1);assert.match(r.stderr,/schema does not match/i);assert.ok(!r.stdout.includes('"schema":"ok"'));}
});

test('maintenance dry-run is nonmutating; explicit apply purges only bounded expired technical records',async t=>{
 const dir=await makeTemp(t),path=join(dir,'maintenance.sqlite');openDatabase(path).close();
 const raw=new DatabaseSync(path),now=Math.floor(Date.now()/1000);
 raw.exec('PRAGMA foreign_keys=ON;BEGIN');
 raw.prepare('INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,100000,?,?)').run('owner','private@example.test','Name','salt','hash','recovery',now);
 raw.prepare('INSERT INTO auth_sessions(token_hash,user_id,version,expires_at,session_id,created_at,last_seen_at) VALUES (?,?,?,?,?,?,?)').run('expired','owner',1,now-100,'old',now-1000,now-1000);
 raw.prepare('INSERT INTO auth_sessions(token_hash,user_id,version,expires_at,session_id,created_at,last_seen_at) VALUES (?,?,?,?,?,?,?)').run('active','owner',1,now+3600,'new',now,now);
 const put=raw.prepare('INSERT INTO auth_limits(bucket,count,expires_at) VALUES (?,1,?)');
 for(let i=0;i<10001;i++)put.run('expired-'+i,now-100);put.run('active',now+1000);
 raw.prepare('INSERT INTO workspaces(id,owner_id,name,created_at) VALUES(?,?,?,?)').run('w','owner','Team',now);
 raw.prepare('INSERT INTO workspace_invites(id,workspace_id,token_hash,role,expires_at,created_at) VALUES(?,?,?,\'viewer\',?,?)').run('expired','w','old-token',now-10,now-20);
 raw.prepare('INSERT INTO workspace_invites(id,workspace_id,token_hash,role,expires_at,created_at) VALUES(?,?,?,\'viewer\',?,?)').run('active','w','new-token',now+1000,now);
 raw.prepare('INSERT INTO inbox_items(user_id,kind,subject_id,scope_id,action,bucket,created_at) VALUES(\'owner\',\'workspace\',\'w\',\'w\',\'member_joined\',?,?)').run(1,now);
 raw.prepare('UPDATE inbox_items SET created_at=?').run(now-91*86400);
 raw.prepare('INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at) VALUES (?,?,?,?,?,?,?)').run('p','owner','Private event','UTC',30,JSON.stringify([{id:'1',start:'2030-01-01T00:00:00Z'},{id:'2',start:'2030-01-02T00:00:00Z'}]),'2026-12-28T00:00:00Z');
 const seriesSlots=JSON.stringify([{id:'1',start:'2030-01-01T00:00:00Z'},{id:'2',start:'2030-01-02T00:00:00Z'},{id:'3',start:'2030-01-03T00:00:00Z'}]);
 raw.prepare('INSERT INTO series(id,owner_id,title,timezone,duration,session_count,slots,created_at) VALUES (?,?,?,?,?,?,?,?)').run('s','owner','Private series','UTC',30,2,seriesSlots,'2026-12-28T00:00:00Z');
 for(const [ballots,tickets,eventKey,eventId] of [['ballots','poll_response_transfers','poll_id','p'],['series_ballots','series_response_transfers','series_id','s']]){
   for(const [id,key,hash,expiry] of [['expired','a'.repeat(64),'c'.repeat(64),now-1],['active','b'.repeat(64),'d'.repeat(64),now+1000]]){
     raw.prepare(`INSERT INTO ${ballots}(id,${eventKey},editor_key,name,choices) VALUES (?,?,?,?,?)`).run(id,eventId,key,'Fixture responder','{"1":"yes"}');
     raw.prepare(`INSERT INTO ${tickets}(ballot_id,token_hash,source_key,expires_at) VALUES (?,?,?,?)`).run(id,hash,key,expiry);
   }
 }
 raw.prepare('UPDATE inbox_items SET created_at=?').run(now-91*86400);
 raw.exec('COMMIT');
 const run=mode=>cli('scripts/maintenance.mjs',[mode],{DATABASE_PATH:path});
 const dry=run('--dry-run');assert.equal(dry.status,0,dry.stderr);const preview=JSON.parse(dry.stdout);
 assert.ok(preview.records.every(x=>x.removed===0));assert.equal(raw.prepare('SELECT count(*) AS n FROM auth_limits').get().n,10002);
 assert.ok(!dry.stdout.includes('private@example.test'));
 for(const table of ['poll_response_transfers','series_response_transfers']){assert.equal(preview.records.find(x=>x.table===table).eligible,1);assert.equal(raw.prepare('SELECT count(*) AS n FROM '+table).get().n,2);}
 const apply=run('--apply');assert.equal(apply.status,0,apply.stderr);const out=JSON.parse(apply.stdout);
 const limits=out.records.find(x=>x.table==='auth_limits');assert.equal(limits.removed,10000);assert.equal(limits.remaining,1);
 assert.equal(raw.prepare('SELECT count(*) AS n FROM auth_sessions').get().n,1);
 assert.equal(raw.prepare('SELECT count(*) AS n FROM workspace_invites').get().n,1);
 assert.equal(raw.prepare('SELECT count(*) AS n FROM inbox_items').get().n,0);
 for(const [table,ballots] of [['poll_response_transfers','ballots'],['series_response_transfers','series_ballots']]){assert.equal(out.records.find(x=>x.table===table).removed,1);assert.equal(raw.prepare('SELECT ballot_id FROM '+table).get().ballot_id,'active');assert.equal(raw.prepare('SELECT count(*) AS n FROM '+ballots).get().n,2);}
 assert.equal(raw.prepare('SELECT count(*) AS n FROM users').get().n,1);assert.equal(raw.prepare('SELECT count(*) AS n FROM polls').get().n,1);
 assert.equal(run('--apply').status,0);assert.equal(raw.prepare('SELECT count(*) AS n FROM auth_limits').get().n,1);
 raw.close();
});

test('JSON body cap stays strict by default and only explicitly bounded larger routes accept legitimate data',async()=>{
 const make=value=>new Request('https://example.test/',{method:'POST',headers:{'content-type':'application/json'},body:value});
 const body=JSON.stringify({rules:'a'.repeat(66239)});
 await assert.rejects(readJSON(make(body)),e=>e.status===413);
 assert.equal((await readJSON(make(body),{maxBytes:128*1024})).rules.length,66239);
 // Only legacy ballot DELETE permits an empty entity; all other writes require JSON.
 await assert.rejects(readJSON(make('')),e=>e.status===400);
 assert.deepEqual(await readJSON(make(''),{allowEmpty:true}),{});
 await assert.rejects(readJSON(make(' '),{allowEmpty:true}),e=>e.status===400);
 await assert.rejects(readJSON(make('null'),{allowEmpty:true}),e=>e.status===400);
 await assert.rejects(readJSON(make(JSON.stringify({rules:'a'.repeat(132000)})),{maxBytes:128*1024}),e=>e.status===413);
 await assert.rejects(readJSON(make(new Uint8Array([123,34,120,34,58,34,0xff,34,125]))),e=>e.status===400);
 await assert.rejects(readJSON(make('{}'),{maxBytes:256*1024}),/Invalid JSON request limit/);
});

test('server diagnostics preserve exact default Chinese and translate fixed or controlled dynamic messages',()=>{
 const zh=new Request('https://example.test/'),en=new Request('https://example.test/',{headers:{'X-RL-Language':'en'}});
 assert.equal(localizedError(zh,{message:'邮箱或密码不正确。'}),'邮箱或密码不正确。');
 assert.equal(localizedError(en,{message:'邮箱或密码不正确。'}),'The email address or password is incorrect.');
 assert.equal(localizedError(en,{message:'预约时长应为 5 至 480 的整数。'}),'Appointment duration must be an integer from 5 to 480.');
 assert.equal(localizedError(en,{message:'活动名称格式不正确'}),'Event name is invalid.');
 assert.match(localizedError(en,{message:'重复时段 3 遇到时区切换中的重复或不存在时间，请调整时段。'}),/Recurring period 3/);
 assert.notEqual(localizedError(en,{message:'private user-provided text'}),'private user-provided text');
});


test('all current fixed Chinese API diagnostics have an exact English translation, not a generic substitute',async()=>{
 const req=new Request('https://test.example/',{headers:{'X-RL-Language':'en'}}),dir=new URL('../src/',import.meta.url);
 const generic=localizedError(req,{message:'unknown test text'});
 const fixed=new Set();
 for(const name of (await readdir(dir)).filter(n=>n.endsWith('.mjs')&&n!=='error-locales.mjs')){
   const source=await readFile(new URL(name,dir),'utf8');
   for(const match of source.matchAll(/(?:\bfail\s*\(\s*\d+\s*,|\binvalid\s*\()\s*["']([^"'\n]*[\u3400-\u9fff][^"'\n]*)["']/g))if(!/^\s*\+/.test(source.slice(match.index+match[0].length)))fixed.add(match[1]);
 }
 assert.ok(fixed.size>80);
 for(const message of fixed)assert.notEqual(localizedError(req,{message}),generic,message);
});

test('real Worker returns localized diagnostics on invalid method, 404 and unavailable data without exposing internal text',async t=>{
 const DB=openDatabase();t.after(()=>DB.close());const app=createWorker(async()=>null);
 const en={'X-RL-Language':'en',origin:'https://test.example','content-type':'application/json'};
 const missing=await app.fetch(new Request('https://test.example/api/unknown',{headers:en}),{DB});assert.equal(missing.status,404);assert.equal((await missing.json()).error,'This API route could not be found.');
 const method=await app.fetch(new Request('https://test.example/api/auth/login',{headers:en}),{DB});assert.equal(method.status,405);assert.equal((await method.json()).error,'This request method is not supported.');
 const wrong=await app.fetch(new Request('https://test.example/api/auth/login',{method:'POST',headers:en,body:JSON.stringify({email:'someone@example.test',password:'wrong password'})}),{DB});
 assert.equal(wrong.status,401);assert.deepEqual(await wrong.json(),{error:'The email address or password is incorrect.',code:'invalid_credentials'});
 const failure=await app.fetch(new Request('https://test.example/api/me',{headers:{...en,cookie:'__Host-rl_session='+'a'.repeat(64)}}),{DB:{prepare(){throw new Error('PRIVATE INTERNAL DETAILS')}}});
 assert.equal(failure.status,500);const out=await failure.json();assert.equal(out.error,'The request could not be processed. Please try again later.');assert.ok(!JSON.stringify(out).includes('PRIVATE INTERNAL'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {openDatabase} from '../server/database.mjs';
import {createWorker} from '../src/worker.mjs';

test('existing 1.0 data migrates to new workspace and device schema without changing valid session tokens or poll IDs',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'rl-migration-'));const file=join(dir,'old.sqlite');
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const old=new DatabaseSync(file);old.exec('PRAGMA foreign_keys=ON;CREATE TABLE rl_migrations(name TEXT PRIMARY KEY,applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
 for(const f of ['0001_auth.sql','0002_polls.sql']){
   old.exec(await readFile(new URL('../drizzle/'+f,import.meta.url),'utf8'));old.prepare('INSERT INTO rl_migrations(name) VALUES (?)').run(f);
 }
 const token='a'.repeat(64),hash=createHash('sha256').update(token).digest('hex'),owner='b'.repeat(32),id='c'.repeat(32),now=Math.floor(Date.now()/1000);
 old.prepare('INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES (?,?,?,?,?,?,?,?)').run(owner,'historical@example.test','旧账号','d'.repeat(32),'e'.repeat(64),100000,'f'.repeat(64),now-1800);
 old.prepare('INSERT INTO auth_sessions(token_hash,user_id,version,expires_at) VALUES (?,?,1,?)').run(hash,owner,now+10000);
 old.prepare('INSERT INTO polls(id,owner_id,title,timezone,duration,slots,created_at) VALUES (?,?,?,?,?,?,?)').run(id,owner,'旧邀约','UTC',30,JSON.stringify([{id:'s1',start:'2030-01-01T00:00:00Z'},{id:'s2',start:'2030-01-02T00:00:00Z'}]),'2026-12-28T00:00:00Z');
 old.close();
 const DB=openDatabase(file);t.after(()=>DB.close());
 const app=createWorker(async()=>null);
 async function get(path){
   const r=await app.fetch(new Request('https://migration.example'+path,{headers:{cookie:'__Host-rl_session='+token}}),{DB});
   assert.equal(r.status,200,path);return r.json();
 }
 assert.equal((await get('/api/me')).user.email,'historical@example.test');
 const current=(await get('/api/account/sessions')).sessions.find(x=>x.current);assert.ok(current);assert.match(current.id,/^[a-f0-9]{32}$/);
 assert.equal((await get('/api/polls')).polls[0].id,id);
 const raw=await DB.prepare('SELECT workspace_id FROM polls WHERE id=?').bind(id).first();assert.equal(raw.workspace_id,null);
 assert.equal((await get('/api/workspaces')).workspaces.length,0);
 const migrations=await DB.prepare('SELECT name FROM rl_migrations ORDER BY name').all();assert.ok(migrations.results.some(r=>r.name==="0009_inbox.sql"));
});

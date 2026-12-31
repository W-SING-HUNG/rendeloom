import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, link, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationFiles, migrationSource } from '../server/schema.mjs';
import { openDatabase } from '../server/database.mjs';
import { createWorker } from '../src/worker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = migrationFiles();
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const dirFor = async t => { const dir = await mkdtemp(join(tmpdir(), 'rendeloom-preflight-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; };
const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex');
// In lock tests, use a separate process so the observer never closes another
// descriptor to an inode for which the SQLite connection owns advisory locks.
const diskDigest = path => {
  const child = spawnSync(process.execPath,['-e',
    "const fs=require('node:fs'),crypto=require('node:crypto');console.log(crypto.createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'))",path],{encoding:'utf8'});
  assert.equal(child.status,0,child.stderr); return child.stdout.trim();
};
const cli = (path, extras = [], cwd = root) => {
  const r = spawnSync(process.execPath, ['scripts/upgrade-preflight.mjs', ...(path === undefined ? [] : [path]), ...extras], { cwd, encoding: 'utf8' });
  assert.equal(r.error, undefined);
  assert.ok(!r.stderr.includes('private-fixture@example.invalid') && !r.stderr.includes('SECRET_SCHEMA_OBJECT'));
  const data = JSON.parse(r.stdout);
  assert.equal(r.stdout.trim().split('\n').length, 1);
  assert.deepEqual(data.target, { release: version, migrationCount: files.length, latestMigration: files.at(-1) });
  assert.ok(!r.stdout.includes('private-fixture@example.invalid') && !r.stdout.includes('SECRET_SCHEMA_OBJECT'));
  return { exit: r.status, data };
};
const seed = (path, n) => {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; CREATE TABLE rl_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for (const name of files.slice(0, n)) { db.exec(migrationSource(name)); db.prepare('INSERT INTO rl_migrations(name) VALUES (?)').run(name); }
  if (n >= 2) db.prepare('INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)').run('fixture-user','private-fixture@example.invalid','Synthetic','salt','hash',1,'recovery',1);
  db.close();
};
const application = createWorker(async () => null);
const health = async db => (await application.fetch(new Request('https://synthetic.example.invalid/healthz'), { DB: db }, {})).status;

// This intentionally constructs the historical migration prefix from the current
// distribution. Comparing released migration files is a separate release task.
test('supported old schema is complete but not target ready; a separate migrated copy is ready and source is unchanged', async t => {
  const dir = await dirFor(t), old = join(dir, 'old.sqlite'), backup = join(dir, 'before.sqlite'), staged = join(dir, 'staging.sqlite');
  seed(old, 10);
  const original = await digest(old);
  const r = cli(old);
  assert.equal(r.exit, 2); assert.equal(r.data.status, 'migration_required'); assert.equal(r.data.ready, false); assert.equal(r.data.compatible, true);
  assert.deepEqual(r.data.source, { migrationCount: 10, latestMigration: files[9] });
  assert.deepEqual(r.data.pendingMigrations, files.slice(10));
  assert.deepEqual(r.data.checks, { integrity: 'ok', foreignKeys: 'ok', ledger: 'ok', schema: 'ok' });
  assert.equal(await digest(old), original);
  // Check the real new Worker health query against the older database without
  // calling openDatabase(), which would otherwise apply the migrations.
  const untouched = new DatabaseSync(old,{readOnly:true});
  try {
    assert.equal(await health({prepare:sql=>({first:async()=>untouched.prepare(sql).get()})}),503);
  } finally { untouched.close(); }
  const makeBackup = () => spawnSync(process.execPath, ['scripts/backup.mjs', 'create', backup], { cwd: root, env: { ...process.env, DATABASE_PATH: old }, encoding: 'utf8' });
  const created = makeBackup(); assert.equal(created.status, 0, created.stderr); assert.equal(JSON.parse(created.stdout).migrations, 10);
  const snap = await digest(backup);
  assert.equal(makeBackup().status, 1); assert.equal(await digest(backup), snap);
  const verify = spawnSync(process.execPath,['scripts/backup.mjs','verify',backup],{cwd:root,encoding:'utf8'});
  assert.equal(verify.status,0); assert.equal(JSON.parse(verify.stdout).schema,'ok');
  assert.equal(cli(backup).exit, 2);
  await cp(backup, staged, { errorOnExist: true, force: false });
  const upgraded = openDatabase(staged);
  try {
    assert.equal(await health(upgraded), 200);
    assert.equal((await upgraded.prepare('SELECT email FROM users WHERE id=?').bind('fixture-user').first()).email, 'private-fixture@example.invalid');
    const ready = cli(staged);
    assert.equal(ready.exit, 0); assert.equal(ready.data.status, 'ready'); assert.equal(ready.data.ready, true);
    assert.equal(ready.data.compatible, true); assert.deepEqual(ready.data.pendingMigrations, []);
    assert.deepEqual(ready.data.source, { migrationCount: files.length, latestMigration: files.at(-1) });
  } finally { upgraded.close(); }
  assert.equal(await digest(old), original); assert.equal(await digest(backup), snap);
  assert.equal(cli(backup).exit, 2);
});

test('reject unknown, future, incomplete and non-prefix ledgers, unrecorded structure and foreign-key errors', async t => {
  const dir = await dirFor(t);
  const assertRejected = (name, n, change, reason, check) => {
    const path = join(dir, name + '.sqlite'); seed(path, n);
    const db = new DatabaseSync(path);
    try { db.exec(change); } finally { db.close(); }
    const r = cli(path);
    assert.equal(r.exit, 1); assert.equal(r.data.status, 'rejected'); assert.equal(r.data.ready, false); assert.equal(r.data.compatible, false);
    assert.equal(r.data.reason, reason); assert.equal(r.data.checks[check], 'failed'); assert.deepEqual(r.data.pendingMigrations, []);
  };
  assertRejected('future',files.length,"INSERT INTO rl_migrations(name) VALUES('9999_SECRET_SCHEMA_OBJECT.sql')",'ledger_unrecognized','ledger');
  assertRejected('gap',10,"DELETE FROM rl_migrations WHERE name='"+files[5]+"'",'ledger_unrecognized','ledger');
  assertRejected('unknown',10,"UPDATE rl_migrations SET name='9999_SECRET_SCHEMA_OBJECT.sql' WHERE name='"+files[9]+"'",'ledger_unrecognized','ledger');
  assertRejected('missing',10,'DROP TABLE rl_migrations','ledger_unrecognized','ledger');
  assertRejected('too-old',1,'SELECT 1','ledger_incomplete','ledger');
  assertRejected('extra',10,'CREATE TABLE SECRET_SCHEMA_OBJECT(x TEXT)','schema_mismatch','schema');
  assertRejected('drift',10,'DROP INDEX bookings_calendar_end','schema_mismatch','schema');
  assertRejected('fk',10,"PRAGMA foreign_keys=OFF; INSERT INTO workspace_members(workspace_id,user_id,role,joined_at) VALUES('missing','fixture-user','editor',1)",'foreign_keys_failed','foreignKeys');
});

test('path and file errors remain machine-readable and never create a new source', async t => {
  const dir = await dirFor(t), missing = join(dir, 'missing.sqlite'), corrupt = join(dir, 'corrupt.sqlite'), empty = join(dir, 'empty.sqlite'), good = join(dir, 'good.sqlite');
  assert.equal(cli(undefined).data.reason, 'invalid_arguments');
  assert.equal(cli(':memory:').data.reason, 'invalid_arguments');
  assert.equal(cli(missing).data.reason, 'file_missing'); await assert.rejects(lstat(missing), { code:'ENOENT' });
  assert.equal(cli(dir).data.reason, 'invalid_path');
  await writeFile(corrupt, 'not SQLite'); const before = await digest(corrupt);
  const rejected = cli(corrupt); assert.equal(rejected.exit, 1); assert.equal(rejected.data.reason, 'integrity_failed'); assert.equal(await digest(corrupt), before);
  await writeFile(empty, ''); assert.equal(cli(empty).data.reason, 'ledger_unrecognized'); assert.equal((await lstat(empty)).size, 0);
  seed(good, files.length); assert.equal(cli(good, ['extra']).data.reason, 'invalid_arguments');
  const symlinked = join(dir, 'symlink.sqlite'), linked = join(dir, 'hardlinked.sqlite');
  if (process.platform !== 'win32') {
    await symlink(good, symlinked); assert.equal(cli(symlinked).data.reason, 'invalid_path');
  }
  await link(good, linked); assert.equal(cli(linked).data.reason, 'invalid_path'); assert.equal(cli(good).data.reason, 'invalid_path');
});

test('actual committed WAL is included; an uncommitted change does not change the inspected snapshot', async t => {
  const dir = await dirFor(t), path = join(dir, 'active.sqlite'); seed(path, files.length);
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; PRAGMA foreign_keys=OFF;');
    db.exec('BEGIN IMMEDIATE; DROP INDEX bookings_calendar_end');
    assert.equal(cli(path).exit, 0); // snapshot before this uncommitted DDL
    db.exec('COMMIT');
    // New committed schema lives in WAL, not the checkpointed main file.
    assert.ok((await lstat(path+'-wal')).size > 0);
    const oldMain = diskDigest(path);
    const rejected = cli(path); assert.equal(rejected.data.reason, 'schema_mismatch'); assert.equal(rejected.exit, 1);
    assert.equal(diskDigest(path), oldMain);
  } finally { db.close(); }
});

test('published directories and journal aliases are not accepted', async t => {
  const dir = await dirFor(t), install = join(dir, 'install');
  for (const name of ['server/schema.mjs','server/private-path.mjs','server/distribution-files.json','scripts/upgrade-preflight.mjs','drizzle','package.json']) await cp(join(root,name),join(install,name),{recursive:true});
  await mkdir(join(install,'public'),{recursive:true});await mkdir(join(install,'dist'),{recursive:true});
  const publicFile=join(install,'public','existing.sqlite'),distFile=join(install,'dist','existing.sqlite'),privateFile=join(dir,'private.sqlite');
  for (const path of [publicFile,distFile,privateFile]) seed(path,files.length);
  assert.equal(cli(publicFile,[],install).data.reason,'invalid_path');assert.equal(cli(distFile,[],install).data.reason,'invalid_path');
  if (process.platform !== 'win32') {
    const alias=join(dir,'published-alias');await symlink(join(install,'public'),alias,'dir');
    assert.equal(cli(join(alias,'existing.sqlite'),[],install).data.reason,'invalid_path');
    const target=join(dir,'journal-target');await writeFile(target,'untouched');await symlink(target,privateFile+'-wal');
    assert.equal(cli(privateFile,[],install).data.reason,'invalid_path');assert.equal(await readFile(target,'utf8'),'untouched');
  }
});


test('every complete earlier ledger yields its exact migration suffix', async t => {
  const dir = await dirFor(t);
  for (let n = 2; n < files.length; n++) {
    const path = join(dir, 'prefix-'+n+'.sqlite'); seed(path, n);
    const before = await digest(path), r = cli(path);
    assert.equal(r.exit, 2); assert.equal(r.data.compatible, true); assert.equal(r.data.ready, false);
    assert.deepEqual(r.data.pendingMigrations, files.slice(n)); assert.equal(await digest(path), before);
  }
});

test('an exclusive rollback-journal writer fails closed with a retryable reason', async t => {
  const dir = await dirFor(t), path = join(dir, 'busy.sqlite'); seed(path, files.length);
  const db = new DatabaseSync(path);
  try {
    assert.equal(db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode,'delete');
    const original = diskDigest(path);
    db.exec("BEGIN EXCLUSIVE; UPDATE users SET name='Uncommitted' WHERE id='fixture-user'");
    // Do not open/close another local file descriptor to the same inode while
    // SQLite owns POSIX advisory locks; doing so may release this process's locks.
    const r = cli(path);
    assert.equal(r.exit, 1); assert.equal(r.data.reason, 'database_busy');
    assert.equal(r.data.ready, false);
    db.exec('ROLLBACK');
    assert.equal(diskDigest(path), original);
    assert.equal(cli(path).exit, 0);
  } finally { db.close(); }
});


test('a partial or altered target migration set can never report an older database ready', async t => {
  const dir = await dirFor(t), install = join(dir, 'runtime'), old = join(dir,'earlier.sqlite');
  seed(old,files.length-1);
  // Copy the required files from paths included in the final runtime image.
  for (const name of ['server/schema.mjs','server/private-path.mjs','server/distribution-files.json','scripts/upgrade-preflight.mjs','drizzle','package.json'])
    await cp(join(root,name),join(install,name),{recursive:true});
  assert.equal(cli(old,[],install).exit,2);
  const checked = async () => {
    const before=await digest(old), r=spawnSync(process.execPath,['scripts/upgrade-preflight.mjs',old],{cwd:install,encoding:'utf8'});
    assert.equal(r.status,1); const data=JSON.parse(r.stdout);
    assert.equal(data.status,'rejected');assert.equal(data.reason,'target_unavailable');assert.equal(data.target,null);
    assert.equal(data.compatible,false);assert.equal(data.ready,false); assert.equal(data.source,null);
    assert.deepEqual(data.pendingMigrations,[]);assert.equal(await digest(old),before);
  };
  for (const name of [files.at(-1),files[3]]) {
    const path=join(install,'drizzle',name);await rm(path);await checked();await cp(join(root,'drizzle',name),path);
  }
  for (const name of ['9999_unrecognized.sql','unnumbered.sql']) {
    const path=join(install,'drizzle',name);await writeFile(path,'SELECT 1;');await checked();await rm(path);
  }
  const last=join(install,'drizzle',files.at(-1));await writeFile(last,'');await checked();await cp(join(root,'drizzle',files.at(-1)),last);
  const manifest=join(install,'server','distribution-files.json'), original=await readFile(manifest,'utf8'), names=JSON.parse(original);
  await rm(manifest);await checked();await writeFile(manifest,'{broken');await checked();
  await writeFile(manifest,JSON.stringify([...names,'drizzle/'+files.at(-1)]));await checked();
  await writeFile(manifest,JSON.stringify(names.filter(name=>name!=='drizzle/'+files[3])));await checked();
  await writeFile(manifest,original);assert.equal(cli(old,[],install).exit,2);
});

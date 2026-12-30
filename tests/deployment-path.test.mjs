import test from "node:test";
import assert from "node:assert/strict";
import { cp,mkdir,mkdtemp,rm,lstat,writeFile,readFile,symlink,link } from "node:fs/promises";
import { spawn,spawnSync } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname,join } from "node:path";
import { openDatabase } from "../server/database.mjs";
import pkg from "../package.json" with {type:"json"};
import {sourceFiles} from "../server/distribution.mjs";

async function installation(t,{full=false}={}){
  const dir=await mkdtemp(join(tmpdir(),"rendeloom-private-install-")),root=join(dir,"release");
  t.after(()=>rm(dir,{recursive:true,force:true}));
  // Independent installation and synthetic data only; the actual startup entry
  // must reject unsafe paths before creating a directory, database or sidecar.
  if(full){
    for(const file of sourceFiles){
      await mkdir(dirname(join(root,file)),{recursive:true});
      await cp(new URL("../"+file,import.meta.url),join(root,file));
    }
  }else{
    for(const file of ["server","public","src","drizzle","package.json","scripts/backup.mjs","scripts/maintenance.mjs"])
      await cp(new URL("../"+file,import.meta.url),join(root,file),{recursive:true});
  }
  // Run against an empty generated-download directory even when the source
  // workspace already has published archives. Do not touch the source files.
  await rm(join(root,"public","downloads"),{recursive:true,force:true});
  const env=database=>{
    const vars={...process.env,HOST:"127.0.0.1",PORT:"0",PUBLIC_ORIGIN:"",DATABASE_PATH:database,RENDELOOM_BUILD_DIR:join(root,"dist")};
    for(const k of Object.keys(vars))if(k.startsWith("RENDELOOM_LEGACY_")||k==="HOSTING_METADATA_DIRECTORY")delete vars[k];
    return vars;
  };
  const run=(database,script="server/start.mjs",args=[])=>spawnSync(process.execPath,[script,...args],{
    cwd:root,env:env(database),encoding:"utf8",timeout:15000,
  });
  const clean=async path=>{
    for(const suffix of ["","-wal","-shm","-journal"])await assert.rejects(lstat(path+suffix),{code:"ENOENT"});
  };
  return {dir,root,env,run,clean};
}
test("startup refuses public or build-output database paths and aliases before creating files",async t=>{
  const {dir,root,run,clean}=await installation(t);
  const published=join(root,"public","downloads","rendeloom-"+pkg.version+".zip");
  const build=join(root,"dist","future","example.sqlite");
  for(const path of [published,build]){
    const r=run(path);
    assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/private database file outside public\/ and dist\//);
    assert.ok(!r.stdout.includes("RendeLoom listening"));
    await clean(path);
  }
  // A future nested directory must not be created even if it is absent.
  await assert.rejects(lstat(join(root,"dist")),{code:"ENOENT"});
  const alias=join(dir,"web-alias");
  await symlink(join(root,"public"),alias,process.platform==="win32"?"junction":"dir");
  const indirect=join(alias,"new","data.sqlite");
  const r=run(indirect);assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/private database file/);
  await clean(join(root,"public","new","data.sqlite"));
  await assert.rejects(lstat(join(root,"public","new")),{code:"ENOENT"});

  // An existing public file must not be read or rewritten as SQLite.
  const placeholder=join(root,"public","guide.html"),original=await readFile(placeholder);
  const verification=run(placeholder,"scripts/backup.mjs",["verify",placeholder]);
  assert.equal(verification.status,1);assert.match(verification.stderr,/private backup file/);
  const maintenance=run(placeholder,"scripts/maintenance.mjs",["--apply"]);
  assert.equal(maintenance.status,1);assert.match(maintenance.stderr,/private database file/);
  assert.deepEqual(await readFile(placeholder),original);
});
test("live SQLite and journals cannot alias a public file",async t=>{
  const {dir,root,run}=await installation(t);
  const path=join(dir,"private.sqlite");openDatabase(path).close();
  const exposed=join(root,"public","downloads","rendeloom-"+pkg.version+".zip");
  await mkdir(join(root,"public","downloads"),{recursive:true});
  await link(path,exposed);
  const hard=run(path);
  assert.equal(hard.status,1,hard.stderr);assert.match(hard.stderr,/without hard-link aliases/);
  await rm(exposed);
  if(process.platform!=="win32"){
    // File symlinks are unavailable on some Windows installations; directory
    // aliases and actual hard links above exercise that platform's guard.
    const placeholder=join(root,"public","downloads","SHA256SUMS.txt"),fixture=Buffer.from("Test publication marker.");
    await writeFile(placeholder,fixture);
    const alias=join(dir,"database-alias.sqlite");await symlink(placeholder,alias);
    const dbAlias=run(alias);
    assert.equal(dbAlias.status,1);assert.match(dbAlias.stderr,/private database file/);
    await rm(alias);
    for(const suffix of ["-wal","-shm","-journal"]){
      await symlink(placeholder,path+suffix);
      const journal=run(path);
      assert.equal(journal.status,1);assert.match(journal.stderr,/private database file|journal paths/);
      assert.deepEqual(await readFile(placeholder),fixture);
      await rm(path+suffix);
    }
  }
});
test("normal private directories and safe private directory aliases remain usable",async t=>{
  const {dir,root,env,run}=await installation(t);
  const folder=join(dir,"private data"),alias=join(dir,"data-volume");
  await mkdir(folder);
  await symlink(folder,alias,process.platform==="win32"?"junction":"dir");
  const target=join(alias,"nested","main.sqlite"),actual=join(folder,"nested","main.sqlite");
  const child=spawn(process.execPath,["server/start.mjs"],{cwd:root,env:env(target),stdio:["ignore","pipe","pipe"]});
  const stop=async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill("SIGTERM");await once(child,"exit");}};
  t.after(stop);
  let log="";child.stderr.on("data",x=>log+=x);
  const port=await Promise.race([
    once(child.stdout,"data").then(([x])=>Number(String(x).match(/:(\d+)\s*$/)?.[1])),
    once(child,"exit").then(()=>{throw Error("Private startup failed: "+log);}),
  ]);
  assert.ok(port);
  const origin="http://127.0.0.1:"+port;
  assert.equal((await fetch(origin+"/healthz")).status,200);
  const registration=await fetch(origin+"/api/auth/register",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({email:"fixture@example.invalid",name:"Private installation",password:"Private synthetic installation 4817!"})});
  assert.equal(registration.status,201);
  // The real public distribution route must never contain these account bytes.
  const archive=await fetch(origin+"/downloads/rendeloom-"+pkg.version+".zip");
  assert.equal(archive.status,404);
  // An administrator can replace assets after startup. A changed fingerprint
  // must trigger the same safety check without reading the file body.
  const style="/guide.css",initialStyle=await fetch(origin+style),etag=initialStyle.headers.get("etag");
  assert.equal(initialStyle.status,200);assert.ok(etag);await initialStyle.text();
  const fixture=join(dir,"asset-check.sqlite");
  openDatabase(fixture).close();
  const fixtureBytes=await readFile(fixture);
  const installedStyle=join(root,"public","guide.css");
  await writeFile(installedStyle,fixtureBytes);
  const changed=await fetch(origin+style,{headers:{"If-None-Match":etag}});
  assert.notEqual(changed.status,304);assert.notEqual(changed.status,200);
  assert.ok(!(await changed.text()).includes("SQLite format 3"));
  assert.deepEqual(await readFile(installedStyle),fixtureBytes);
  await stop();
  assert.ok((await lstat(actual)).isFile());
  // Reopen the database so Windows termination and persisted WAL records are
  // exercised just as crash recovery would be, without assuming checkpoint timing.
  const persisted=openDatabase(actual);
  try{
    assert.equal(await persisted.prepare("SELECT email FROM users").first("email"),"fixture@example.invalid");
  }finally{persisted.close();}
  const data=await readFile(actual);assert.equal(data.subarray(0,15).toString(),"SQLite format 3");
  const backup=join(dir,"snapshot.sqlite"),copied=run(actual,"scripts/backup.mjs",["create",backup]);
  assert.equal(copied.status,0,copied.stderr);
  assert.equal(run(actual,"scripts/backup.mjs",["verify",backup]).status,0);
});

test("older SQLite files in published output or source archives are never served or overwritten",async t=>{
  const {dir,root,run,clean}=await installation(t,{full:true});
  const download=join(root,"public","downloads","rendeloom-"+pkg.version+".zip");
  const privatePath=join(dir,"new-private.sqlite");
  await mkdir(dirname(download),{recursive:true});
  // Emulate the bytes a previous erroneous deployment left behind.
  const former=openDatabase(download);
  await former.prepare("INSERT INTO users(id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .bind("fixture","old-fixture@example.invalid","Synthetic old installation","salt","hash",1,"recovery",1).run();
  former.close();
  const old=await readFile(download);
  assert.equal(old.subarray(0,15).toString(),"SQLite format 3");
  assert.ok(old.includes("old-fixture@example.invalid"));
  const cases=[
    // The first case is the old configured path; the others represent an old
    // misplaced file left behind after an operator changed their configuration.
    [download,"scripts/prepare-download.mjs",/private database file/],
    [privatePath,"server/start.mjs",/Move SQLite data out of the published files/],
    [privatePath,"scripts/prepare-download.mjs",/Move SQLite data out of the published files/],
    [privatePath,"scripts/release.mjs",/Move SQLite data out of the published files/],
    [privatePath,"scripts/build.mjs",/Move SQLite data out of the published files/],
  ];
  for(const [path,script,message] of cases){
    const result=run(path,script);
    assert.equal(result.status,1,result.stderr);assert.match(result.stderr,message);
    assert.deepEqual(await readFile(download),old);
    await clean(privatePath);
    assert.ok(!result.stdout.includes("RendeLoom listening"));
  }
  await rm(download);
  // Publication of source files has the same protection, even for a
  // source-manifest file outside public/ that has accidentally become SQLite.
  const misfiled=join(root,"docs","DEPLOYMENT.md");
  await writeFile(misfiled,old);
  const source=run(privatePath,"scripts/release.mjs");
  assert.equal(source.status,1);assert.match(source.stderr,/Move SQLite data out of the published files/);
  assert.deepEqual(await readFile(misfiled),old);
  await clean(download);
  // No writable alias can direct the archive writer into a private file.
  if(process.platform!=="win32"){
    await cp(new URL("../docs/DEPLOYMENT.md",import.meta.url),misfiled);
    const other=join(dir,"other-private.sqlite");
    await writeFile(other,old);
    await symlink(other,download);
    const alias=run(privatePath,"scripts/release.mjs");
    assert.equal(alias.status,1);assert.match(alias.stderr,/regular distribution file without writable aliases/);
    assert.deepEqual(await readFile(other),old);
    await rm(download);
  }
  // Even when the main filename is not a database, known journal siblings
  // warn that the installation may contain uncheckpointed SQLite data.
  const marker=Buffer.from("Ordinary distribution marker");
  await writeFile(download,marker);await writeFile(download+"-wal","Synthetic journal marker");
  for(const script of ["server/start.mjs","scripts/build.mjs","scripts/release.mjs"]){
    const result=run(privatePath,script);
    assert.equal(result.status,1);assert.match(result.stderr,/Move SQLite data out of the published files/);
    assert.deepEqual(await readFile(download),marker);
    await clean(privatePath);
  }
});

test("lazy public assets refuse database bytes swapped in after response creation",async t=>{
  const {dir,root}=await installation(t);
  const {diskAssets}=await import("../server/assets.mjs");
  const file=join(root,"public","guide.css"),assets=await diskAssets(join(root,"public"));
  const response=await assets("/guide.css");
  const fixture=join(dir,"lazy-fixture.sqlite");openDatabase(fixture).close();
  const bytes=await readFile(fixture);
  // The Response exists and its cache validator was already selected. No
  // stream has requested its payload yet, so replacement is deterministic.
  await writeFile(file,bytes);
  await assert.rejects(response.arrayBuffer(),/Move SQLite data out of the published files/);
  assert.deepEqual(await readFile(file),bytes);
});

test("Worker build refuses older databases and aliases at every generated output",async t=>{
  const {dir,root,run,env,clean}=await installation(t,{full:true});
  const destination=join(root,"dist"),index=join(destination,"server","index.js");
  const migration=sourceFiles.find(x=>x.startsWith("drizzle/"));
  for(const target of [index,join(destination,migration),join(destination,"server",migration)]){
    // An old misconfigured database occupying a planned generated file must
    // remain byte-exact. Preflight all outputs before writing the Worker.
    openDatabase(target).close();
    const original=await readFile(target),attempt=run(":memory:","scripts/build.mjs");
    assert.equal(attempt.status,1,attempt.stderr);assert.match(attempt.stderr,/Move SQLite data out of the published files/);
    assert.deepEqual(await readFile(target),original);
    if(target!==index)await clean(index);
    await rm(destination,{recursive:true,force:true});
  }
  const target=join(destination,"server","index.js");
  await mkdir(dirname(target),{recursive:true});
  await writeFile(target+"-wal","Synthetic journal fixture");
  const journal=run(":memory:","scripts/build.mjs");
  assert.equal(journal.status,1);assert.match(journal.stderr,/Move SQLite data out of the published files/);
  await assert.rejects(lstat(target),{code:"ENOENT"});
  await rm(destination,{recursive:true,force:true});
  const unrelated=join(dir,"unrelated-private");
  await mkdir(unrelated);await mkdir(destination);
  await symlink(unrelated,join(destination,"server"),process.platform==="win32"?"junction":"dir");
  const alias=run(":memory:","scripts/build.mjs");
  assert.equal(alias.status,1);assert.match(alias.stderr,/regular build output directory without aliases/);
  await assert.rejects(lstat(join(unrelated,"index.js")),{code:"ENOENT"});
  await rm(destination,{recursive:true,force:true});

  // A custom output path has the same rule, even before it exists.
  const custom=join(dir,"custom-output"),unsafe=join(custom,"data.sqlite");
  const check=spawnSync(process.execPath,["scripts/build.mjs"],{cwd:root,env:{...env(unsafe),RENDELOOM_BUILD_DIR:custom},encoding:"utf8",timeout:15000});
  assert.equal(check.status,1);assert.match(check.stderr,/private database file/);
  await clean(unsafe);
  // Only reviewed migrations are copied to either hosting layout.
  const extra=join(root,"drizzle","unreviewed.sqlite");openDatabase(extra).close();
  const build=run(":memory:","scripts/build.mjs");assert.equal(build.status,0,build.stderr);
  assert.ok((await lstat(index)).isFile());
  await clean(join(destination,"drizzle","unreviewed.sqlite"));
  await clean(join(destination,"server","drizzle","unreviewed.sqlite"));
});

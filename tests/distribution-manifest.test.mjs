import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceFiles } from '../server/distribution.mjs';
import { diskAssets } from '../server/assets.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));

test('the distribution list is unique, sorted, and complete in a clean repository checkout', () => {
  assert.deepEqual(sourceFiles,[...new Set(sourceFiles)].sort());
  const git = spawnSync('git',['ls-files','-z','--full-name'],{cwd:root,encoding:'utf8'});
  if (git.status === 0 && git.stdout.split('\0').includes('server/distribution-files.json'))
    assert.deepEqual(git.stdout.split('\0').filter(Boolean).sort(),sourceFiles);
});

test('standalone distribution and public routes use only the reviewed files', async t => {
  const dir = await mkdtemp(join(tmpdir(),'rendeloom-dist-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for (const name of sourceFiles) {
    await mkdir(dirname(join(dir,name)),{recursive:true});
    await cp(join(root,name),join(dir,name));
  }
  function generate() {
    const result=spawnSync(process.execPath,['scripts/release.mjs'],{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  }
  const {version}=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
  const archive=join(dir,'public/downloads','rendeloom-'+version+'.zip');
  // Direct dev startup and npm run dev share the same public entry.
  const child=spawn(process.execPath,['scripts/dev.mjs','--host','127.0.0.1','--port','0'],{
    cwd:dir,env:{...process.env,DATABASE_PATH:':memory:'},stdio:['ignore','pipe','pipe']
  });
  try {
    const port=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Development server did not start')),20000);
      let output='';
      child.stdout.on('data',data=>{
        output+=data;const match=output.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/);
        if(match){clearTimeout(timer);resolve(match[1]);}
      });
      child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited: '+code));});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
    });
    const origin='http://127.0.0.1:'+port;
    const html=await (await fetch(origin+'/opensource')).text();
    for (const name of ['rendeloom-'+version+'.zip','SHA256SUMS-'+version+'.txt']){
      const href='/downloads/'+name;assert.ok(html.includes(href));
      const res=await fetch(origin+href);assert.equal(res.status,200);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()),await readFile(join(dir,'public/downloads',name)));
    }
  } finally {
    if(child.exitCode===null){
      const exited=new Promise(resolve=>child.once('exit',resolve));
      child.kill();await exited;
    }
  }
  const original=await readFile(archive);
  await writeFile(join(dir,'docs','spare.md'),'unpublished example');
  await writeFile(join(dir,'public','sample.txt'),'unpublished example');
  generate();assert.deepEqual(await readFile(archive),original);
  const assets=await diskAssets(join(dir,'public'));
  assert.equal(await assets('/sample.txt'),null);
  assert.equal((await assets('/mark.svg')).status,200);
});

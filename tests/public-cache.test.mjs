import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdtemp, mkdir, rm, truncate, utimes, readdir, readlink, cp } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import { diskAssets } from '../server/assets.mjs';
import { assetReader,assetTable } from '../scripts/worker-assets.mjs';
import { createWorker } from '../src/worker.mjs';

test('public assets revalidate without resending bytes on either host', async t => {
  const dir=await mkdtemp(join(tmpdir(),'rendeloom-cache-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path='/app.js', body=Buffer.from('export const greeting = "hello";');
  await writeFile(join(dir,'app.js'),body);
  const bundle=assetTable(); bundle.add(path,'text/javascript',body);
  for (const reader of [await diskAssets(dir),assetReader(bundle.files,bundle.segments)]) {
    const app=createWorker(reader);
    const request=(method,cond)=>app.fetch(new Request('https://example.test'+path,{method,
      headers:cond?{'if-none-match':cond}:{}}),{},{});
    const first=await request('GET'); const tag=first.headers.get('etag');
    assert.ok(tag);assert.deepEqual(Buffer.from(await first.arrayBuffer()),body);
    for (const method of ['GET','HEAD']) {
      for (const match of [tag, 'W/'+tag.replace(/^W\//,''), '"other", '+tag, '*']) {
        const next=await request(method,match);assert.equal(next.status,304);
        assert.equal(next.body,null);assert.equal(next.headers.get('etag'),tag);
        assert.equal(next.headers.get('content-length'),null);
      }
    }
    assert.equal((await request('GET','"old"')).status,200);
  }
});

test('editing a public asset invalidates its older response',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rendeloom-asset-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const name=join(dir,'app.js');
  await writeFile(name,'version one');
  const app=createWorker(await diskAssets(dir));
  const get=tag=>app.fetch(new Request('https://example.test/app.js',{headers:tag?{'if-none-match':tag}:{}}),{},{});
  const old=await get();const tag=old.headers.get('etag');assert.equal(await old.text(),'version one');
  await writeFile(name,'version two, with an update');
  const updated=await get(tag);assert.equal(updated.status,200);
  assert.notEqual(updated.headers.get('etag'),tag);assert.equal(await updated.text(),'version two, with an update');
});

test('disk downloads allocate one bounded chunk per reader and reproduce every byte',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rendeloom-chunks-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'downloads'));
  const path='/downloads/rendeloom-1.6.0.zip', file=join(dir,path);
  const expected=Buffer.alloc(3*65536+19);
  for (let i=0;i<expected.length;i++) expected[i]=(i*31)%251;
  await writeFile(file,expected);
  const assets=await diskAssets(dir), app=createWorker(assets);
  const get=(method='GET',headers={})=>app.fetch(new Request('https://example.test'+path,{method,headers}),{},{});
  const streams=await Promise.all(Array.from({length:8},async()=>{
    const res=await get();
    assert.equal(res.status,200);
    assert.equal(res.headers.get('content-length'),String(expected.length));
    assert.equal(res.headers.get('content-type'),'application/zip');
    return res.body.getReader();
  }));
  const first=await Promise.all(streams.map(reader=>reader.read()));
  for(const part of first){
    assert.ok(part.value.byteLength>0 && part.value.byteLength<=65536);
    assert.deepEqual(Buffer.from(part.value),expected.subarray(0,part.value.length));
  }
  const [keep,...rest]=streams;
  await Promise.all(rest.map(reader=>reader.cancel()));
  const parts=[first[0].value];
  for(;;){
    const {done,value}=await keep.read();
    if(done)break;
    assert.ok(value.byteLength>0 && value.byteLength<=65536);
    parts.push(value);
  }
  assert.deepEqual(Buffer.concat(parts),expected);
  const head=await get('HEAD');
  assert.equal(head.status,200);
  assert.equal(head.body,null);
  assert.equal(head.headers.get('content-length'),String(expected.length));
  assert.ok(head.headers.get('etag'));
  assert.equal((await get('GET',{'if-none-match':head.headers.get('etag')})).status,304);
  assert.equal((await get('POST')).status,405);
  assert.equal(await assets('/downloads/not-in-manifest.zip'),null);
});

test('a disk response cannot serve a different revision under stale headers',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rendeloom-revision-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'app.js');
  await writeFile(path,Buffer.alloc(260000,65));
  const assets=await diskAssets(dir);
  const stale=await assets('/app.js');
  await writeFile(path,'replacement content');
  await assert.rejects(stale.arrayBuffer(),/changed/);
  assert.equal(await (await assets('/app.js')).text(),'replacement content');
  await writeFile(path,Buffer.alloc(260000,66));
  const partial=(await assets('/app.js')).body.getReader();
  assert.equal((await partial.read()).value.length,65536);
  await truncate(path,65536);
  await assert.rejects(partial.read(),/ended|changed/);
  await writeFile(path,Buffer.alloc(260000,67));
  const edited=(await assets('/app.js')).body.getReader();
  assert.equal((await edited.read()).value.length,65536);
  await writeFile(path,Buffer.alloc(260000,68));
  await utimes(path,new Date(2020,0,1),new Date(2020,0,1));
  // A same-length edit must fail before sending any new intermediate bytes.
  await assert.rejects(edited.read(),/changed/);
  await writeFile(path,'');
  assert.equal((await (await assets('/app.js')).arrayBuffer()).byteLength,0);
});

test('disconnecting a slow download closes its file and leaves the server available',
  {skip:process.platform!=='linux',timeout:20000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'rendeloom-socket-'));
    const pub=join(dir,'public'), name='rendeloom-1.6.0.zip', file=join(pub,'downloads',name);
    let child,socket;
    t.after(async()=>{
      socket?.destroy();
      if(child && child.exitCode===null && child.signalCode===null){
        const closed=once(child,'exit'); child.kill('SIGTERM'); await closed;
      }
      await rm(dir,{recursive:true,force:true});
    });
    await mkdir(join(pub,'downloads'),{recursive:true});
    for(const p of ['src','server','drizzle','package.json','public/iana-clock.js','public/appointment-creation-key.js'])
      await cp(new URL('../'+p,import.meta.url),join(dir,p),{recursive:true});
    await writeFile(file,''); await truncate(file,64*1024*1024);
    child=spawn(process.execPath,['server/start.mjs'],{cwd:dir,
      env:{...process.env,HOST:'127.0.0.1',PORT:'0',PUBLIC_ORIGIN:'',DATABASE_PATH:':memory:'},
      stdio:['ignore','pipe','pipe']});
    const origin=await new Promise((resolve,reject)=>{
      let out='',err='';
      child.stderr.on('data',data=>{err=(err+data).slice(-1024)});
      child.stdout.on('data',data=>{out+=data;const m=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(m)resolve(m[0]);});
      child.once('error',reject);
      child.once('exit',()=>reject(Error('HTTP service stopped: '+err)));
    });
    const count=async()=>{
      const prefix='/proc/'+child.pid+'/fd/';
      const fds=await readdir(prefix);
      return (await Promise.all(fds.map(fd=>readlink(prefix+fd).catch(()=>null)))).filter(f=>f===file).length;
    };
    const url=origin+'/downloads/'+name;
    const h=await fetch(url,{method:'HEAD'});assert.equal(h.status,200);assert.equal(await count(),0);
    assert.equal((await fetch(url,{headers:{'if-none-match':h.headers.get('etag')}})).status,304);
    assert.equal(await count(),0);
    socket=httpGet(url,{agent:false});
    const [response]=await once(socket,'response');
    response.pause();
    assert.equal(response.statusCode,200);
    assert.equal(await count(),1);
    const closed=once(response,'close'); response.destroy();await closed;
    for(let i=0;i<100 && await count();i++) await new Promise(r=>setTimeout(r,10));
    assert.equal(await count(),0);
    assert.equal((await fetch(origin+'/healthz')).status,200);
  });

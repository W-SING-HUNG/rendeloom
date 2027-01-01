import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, mkdtemp, mkdir, rm, truncate, utimes, readdir, readlink, cp } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get as httpGet, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { diskAssets, sharedRuntimeFiles, publicTextCoding, varyByEncoding } from '../server/assets.mjs';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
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
    for(const p of ['src','server','drizzle','package.json',...sharedRuntimeFiles])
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

test("public text coding honors explicit refusal, weights, wildcard and Vary",()=>{
  for(const [header,expected] of [
    [null,"identity"],["","identity"],["GZIP, BR","br"],["x-gzip, identity;q=0","gzip"],
    ["gzip;q=0.8, br;q=0.2","gzip"],
    ["gzip;q=0, *;q=1","br"],
    ["identity;q=1, br;q=0.5","identity"],
    ["gzip;q=0, gzip;q=1","identity"],
    ["br;q=1.001, gzip;q=abc","identity"],
    ["identity;q=0, *;q=0",null],
    ["*;q=0, identity;q=1","identity"],
    ["identity;q=0, gzip","gzip"],
    ["deflate, identity;q=0",null],
  ]) assert.equal(publicTextCoding("/app.js",header,10000),expected,header);
  assert.equal(publicTextCoding("/reader-language.js","br",219),"identity");
  assert.equal(publicTextCoding("/reader-language.js","br, identity;q=0",219),"br");
  assert.equal(publicTextCoding("/api/account/export","br",10000),undefined);
  assert.equal(publicTextCoding("/downloads/rendeloom-1.6.0.zip","br",10000),undefined);
  assert.equal(publicTextCoding("/unknown.js","br",10000),undefined);
  assert.equal(varyByEncoding("Origin, accept-encoding"),"Origin, accept-encoding");
  assert.equal(varyByEncoding("Origin"),"Origin, Accept-Encoding");
  assert.equal(varyByEncoding("*"),"*");
});

test("actual Node HTTP static compression preserves bytes, variants, metadata and privacy", {timeout:25000}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),"rendeloom-text-wire-"));
  const pub=join(dir,"public");
  let child;
  t.after(async()=>{
    if(child && child.exitCode===null && child.signalCode===null){
      const exited=once(child,"exit");child.kill("SIGTERM");await exited;
    }
    await rm(dir,{recursive:true,force:true});
  });
  await mkdir(join(pub,"downloads"),{recursive:true});
  for(const p of ["src","server","drizzle","package.json",...sharedRuntimeFiles,
    "public/app.js","public/styles.css","public/index.html","public/mark.svg","public/reader-language.js"])
    await cp(new URL("../"+p,import.meta.url),join(dir,p),{recursive:true});
  const zip=Buffer.from("PK\x03\x04 synthetic archive fixture"),zipName="/downloads/rendeloom-1.6.0.zip";
  await writeFile(join(pub,zipName),zip);
  child=spawn(process.execPath,["server/start.mjs"],{cwd:dir,
    env:{...process.env,HOST:"127.0.0.1",PORT:"0",PUBLIC_ORIGIN:"",DATABASE_PATH:":memory:"},
    stdio:["ignore","pipe","pipe"]});
  const origin=await new Promise((resolve,reject)=>{
    let out="",err="";
    child.stderr.on("data",data=>{err=(err+data).slice(-1024)});
    child.stdout.on("data",data=>{out+=data;const m=out.match(/http:\/\/127\.0\.0\.1:\d+/);if(m)resolve(m[0]);});
    child.once("error",reject);
    child.once("exit",()=>reject(Error("HTTP service stopped: "+err)));
  });
  function wire(path,method="GET",headers={}){
    return new Promise((resolve,reject)=>{
      const req=httpRequest(origin+path,{method,headers,agent:false},res=>{
        const pieces=[];res.on("data",chunk=>pieces.push(chunk));res.on("error",reject);
        res.on("end",()=>resolve({body:Buffer.concat(pieces),headers:res.headers,status:res.statusCode}));
      });req.on("error",reject);req.end();
    });
  }
  const decode = response => response.headers["content-encoding"] === "br" ? brotliDecompressSync(response.body)
    : response.headers["content-encoding"] === "gzip" ? gunzipSync(response.body) : response.body;
  for(const path of ["/app.js","/styles.css"]){
    const source=await readFile(join(pub,path)),identity=await wire(path);
    assert.equal(identity.status,200);assert.deepEqual(identity.body,source);
    assert.match(identity.headers.etag,/^W\/"/);
    for(const [accept,encoding] of [["identity",undefined],["gzip","gzip"],["br","br"],
      ["gzip, br","br"],["gzip;q=1, br;q=0.3","gzip"],["identity;q=0, gzip","gzip"]]){
      const headers={"accept-encoding":accept},get=await wire(path,"GET",headers),head=await wire(path,"HEAD",headers);
      assert.equal(get.status,200);assert.equal(head.status,200);assert.equal(head.body.length,0);
      assert.equal(get.headers["content-encoding"],encoding);assert.deepEqual(decode(get),source);
      assert.equal(get.headers.etag,identity.headers.etag);
      if(encoding)assert.ok(get.body.length < source.length * .55, path+" "+encoding);
      for(const meta of ["content-encoding","content-type","content-length","etag","vary","cache-control"])
        assert.equal(head.headers[meta],get.headers[meta],meta+" "+accept);
      assert.match(get.headers.vary,/accept-encoding/i);
      const revalidation={...headers,"if-none-match":identity.headers.etag};
      for(const method of ["GET","HEAD"]){
        const cached=await wire(path,method,revalidation);
        assert.equal(cached.status,304);assert.equal(cached.body.length,0);
        assert.equal(cached.headers["content-encoding"],undefined);
        assert.equal(cached.headers["content-length"],undefined);
        assert.equal(cached.headers.etag,get.headers.etag);
        assert.equal(cached.headers.vary,get.headers.vary);
        assert.equal(cached.headers["cache-control"],get.headers["cache-control"]);
      }
    }
    // This host deliberately ignores Range instead of serving a partial representation.
    const range=await wire(path,"GET",{"accept-encoding":"gzip",range:"bytes=0-20"});
    assert.equal(range.status,200);assert.equal(range.headers["content-range"],undefined);
    assert.deepEqual(decode(range),source);
    for(const method of ["GET","HEAD"]){
      const unacceptable=await wire(path,method,{"accept-encoding":"*;q=0, identity;q=0","if-none-match":identity.headers.etag});
      assert.equal(unacceptable.status,406);assert.equal(unacceptable.body.length,0);
      assert.equal(unacceptable.headers["cache-control"],"no-store");
      assert.match(unacceptable.headers.vary,/accept-encoding/i);
    }
  }
  const headers={"accept-encoding":"br, gzip"};
  const tiny=await wire("/reader-language.js","GET",headers);
  assert.equal(tiny.headers["content-encoding"],undefined);
  const tinyForced=await wire("/reader-language.js","GET",{"accept-encoding":"br, identity;q=0"});
  assert.equal(tinyForced.headers["content-encoding"],"br");
  assert.deepEqual(decode(tinyForced),tiny.body);
  for(const path of ["/","/login","/api/me","/healthz","/mark.svg",zipName]){
    const result=await wire(path,"GET",headers);
    assert.equal(result.status,200,path);
    assert.equal(result.headers["content-encoding"],undefined,path);
    assert.ok(!/accept-encoding/i.test(result.headers.vary || ""),path);
    if(path===zipName)assert.deepEqual(result.body,zip);
  }
  const all=await Promise.all(Array.from({length:12},(_,i)=>wire("/styles.css","GET",{"accept-encoding":i%2?"gzip":"br"})));
  const css=await readFile(join(pub,"styles.css"));
  for(const result of all)assert.deepEqual(decode(result),css);
  // A disconnected compressed reader cannot strand a file or prevent other clients.
  const file=join(pub,"app.js");
  await writeFile(file,randomBytes(6*1024*1024).toString("base64"));
  const sock=httpGet(origin+"/app.js",{agent:false,headers:{"accept-encoding":"br"}});
  const [response]=await once(sock,"response");response.pause();
  assert.equal(response.statusCode,200);assert.equal(response.headers["content-encoding"],"br");
  const closed=once(response,"close");response.destroy();await closed;
  if(process.platform==="linux"){
    async function count(){
      const prefix="/proc/"+child.pid+"/fd/";
      return (await Promise.all((await readdir(prefix)).map(fd=>readlink(prefix+fd).catch(()=>null)))).filter(f=>f===file).length;
    }
    for(let i=0;i<100 && await count();i++)await new Promise(r=>setTimeout(r,10));
    assert.equal(await count(),0);
  }
  assert.equal((await wire("/healthz")).status,200);
});

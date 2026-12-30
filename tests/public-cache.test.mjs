import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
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

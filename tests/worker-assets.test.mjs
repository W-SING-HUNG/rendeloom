import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { assetTable, assetReader, distributionParts } from '../scripts/worker-assets.mjs';

// Minimal ZIP32 fixture. CRC, compression and directory content match a real member.
function fixture(name, text) {
  const source = Buffer.from(text), filename = Buffer.from(name), packed = deflateRawSync(source);
  let crc = -1;
  for (const value of source) {
    crc ^= value;
    for(let i=0;i<8;i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  crc = (crc ^ -1) >>> 0;
  const local=Buffer.alloc(30), central=Buffer.alloc(46), end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20,4); local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc,14); local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(source.length,22); local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);local.copy(central,6,4,30);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+filename.length,12);end.writeUInt32LE(local.length+filename.length+packed.length,16);
  return Buffer.concat([local,filename,packed,central,filename,end]);
}

test('archive payloads are shared without re-encoding published downloads',async()=>{
  const table=assetTable(), names=['1.6.0','1.7.0'], payload='héllo '.repeat(1000);
  const paths=names.map(v=>'/downloads/rendeloom-'+v+'.zip');
  const archives=names.map(v=>fixture('rendeloom-'+v+'/README.md',payload));
  for(const [i,path] of paths.entries()) table.add(path,'application/zip',archives[i]);
  assert.equal(table.segments.length,5);
  assert.equal(table.files[paths[0]][2][1],table.files[paths[1]][2][1]);
  const get=assetReader(table.files,table.segments);
  for(const [i,path] of paths.entries()) {
    const response=await get(path);assert.equal(response.headers.get('content-length'),String(archives[i].length));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),archives[i]);
    assert.deepEqual(Buffer.from(await (await get(path)).arrayBuffer()),archives[i]);
  }
});
test('unrecognized and short binary files remain byte-exact and HTML lengths can be regenerated',async()=>{
  const table=assetTable(), good=fixture('a.txt','private garden');
  for (const length of [0,1,20,22,45]) {
    const bytes=good.subarray(0,length);assert.deepEqual(distributionParts(bytes),[bytes]);
  }
  const flagged=Buffer.from(good);flagged.writeUInt16LE(8,6);
  assert.deepEqual(distributionParts(flagged),[flagged]);
  const html=Buffer.from('<h1>日历</h1>'); table.add('/index.html','text/html; charset=utf-8',html);
  const fetchAsset=assetReader(table.files,table.segments);
  const response=await fetchAsset('/index.html');
  assert.equal(response.headers.get('content-length'),null);assert.equal(await response.text(),html.toString());
  assert.equal(await fetchAsset('/unknown'),null);assert.equal(await fetchAsset('__proto__'),null);
});

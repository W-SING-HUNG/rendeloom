import { createHash } from "node:crypto";
// A release keeps its original ZIP headers, member bytes and central directory.
// Sharing identical compressed members between releases does not change the downloads.
export function distributionParts(bytes) {
  const whole = () => [bytes], end = bytes.length - 22;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50 ||
      bytes.readUInt16LE(end+4) || bytes.readUInt16LE(end+6) || bytes.readUInt16LE(end+20)) return whole();
  const count = bytes.readUInt16LE(end+10), central = bytes.readUInt32LE(end+16);
  if (!count || count !== bytes.readUInt16LE(end+8) ||
      central + bytes.readUInt32LE(end+12) !== end || central+4 > end ||
      bytes.readUInt32LE(central) !== 0x02014b50) return whole();
  const parts = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 30 > central || bytes.readUInt32LE(at) !== 0x04034b50 ||
        (bytes.readUInt16LE(at+6) & ~0x800) ||
        ![0,8].includes(bytes.readUInt16LE(at+8))) return whole();
    const start = at + 30 + bytes.readUInt16LE(at+26) + bytes.readUInt16LE(at+28),
      next = start + bytes.readUInt32LE(at+18);
    if (next > central) return whole();
    parts.push(bytes.subarray(at, start));
    if (next > start) parts.push(bytes.subarray(start, next));
    at = next;
  }
  if (at !== central) return whole();
  parts.push(bytes.subarray(central));
  return parts;
}
export function assetTable() {
  const files = Object.create(null), segments = [], index = new Map();
  function add(path, type, bytes) {
    const parts = /^\/downloads\/rendeloom-\d+\.\d+\.\d+\.zip$/.test(path) ? distributionParts(bytes) : [bytes];
    const ids = parts.map(part => {
      const encoded = part.toString('base64');
      if (!index.has(encoded)) { index.set(encoded,segments.length); segments.push(encoded); }
      return index.get(encoded);
    });
    files[path] = [type, bytes.length, ids, /\.(?:css|js|svg|png|webp|woff2|json|zip)$/.test(path)
      ? '"' + createHash('sha256').update(bytes).digest('base64url') + '"' : null];
  }
  return {files, segments, add};
}
// This same function runs inside the bundled Worker, without Node dependencies.
export function assetReader(files, segments) {
  return async path => {
    if (!Object.hasOwn(files, path)) return null;
    const [type, size, ids, tag] = files[path];
    let i = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (i < ids.length) {
          const encoded = atob(segments[ids[i++]]);
          const result = new Uint8Array(encoded.length);
          for (let n=0; n<result.length; n++) result[n] = encoded.charCodeAt(n);
          controller.enqueue(result);
        }
        if (i === ids.length) controller.close();
      }
    }, {highWaterMark:0});
    const headers = {'Content-Type':type, 'Cache-Control':'no-cache'};
    if (tag) headers.ETag = tag;
    if (type === 'application/zip') headers['Content-Length'] = String(size);
    return new Response(stream, {headers});
  };
}

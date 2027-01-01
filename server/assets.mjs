import { constants } from "node:fs";
import { publicFiles } from "./distribution.mjs";
import { assertNotDatabaseAsset, assertNotDatabaseBytes } from "./private-path.mjs";
import { open, readFile, readdir, stat } from "node:fs/promises";
import { extname, resolve, join, relative, sep } from "node:path";
// The Worker and a standalone Node server share these browser-safe source modules.
export const sharedRuntimeFiles = Object.freeze([
  "public/iana-clock.js", "public/zone-data.js", "public/appointment-creation-key.js",
]);
export const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".zip": "application/zip",
};
export async function walkPublic(root, verified = () => {}) {
  const files = [];
  async function walk(dir) {
    for (const f of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (f.name.startsWith(".")) continue;
      const path = join(dir, f.name);
      if (f.isDirectory()) await walk(path);
      else if (f.isFile() && mime[extname(f.name)] && publicFiles.has("public/" + relative(root,path).split(sep).join("/"))) {
        verified(path,await assertNotDatabaseAsset(path));
        files.push(path);
      }
    }
  }
  await walk(resolve(root));
  return files;
}
const fileRevision=info=>[info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].map(v=>v.toString(36)).join("-");
const chunkSize = 64 * 1024;

// Open on the first body read, not when the headers are prepared. The async
// iterator is pulled on demand and its finally block also runs on cancellation.
async function* fileChunks(file, revision, size) {
  const flags = process.platform === "win32" ? constants.O_RDONLY :
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW;
  const handle = await open(file, flags);
  let last;
  try {
    const verifyRevision = async () => {
      const info = await handle.stat({bigint:true});
      if (!info.isFile() || fileRevision(info) !== revision) {
        // Keep the existing operator diagnosis for a misplaced database.
        await assertNotDatabaseAsset(file);
        throw Error("The public file changed during the request.");
      }
    };
    await verifyRevision();
    for (let position = 0; position < size;) {
      const chunk = Buffer.allocUnsafe(Math.min(chunkSize, size - position));
      for (let at = 0; at < chunk.length;) {
        const {bytesRead} = await handle.read(chunk, at, chunk.length - at, position + at);
        if (!bytesRead) throw Error("The public file ended before its advertised length.");
        at += bytesRead;
      }
      // Do not release even an intermediate chunk from a file edited in place.
      await verifyRevision();
      if (position === 0) assertNotDatabaseBytes(chunk, file);
      position += chunk.length;
      if (position === size) last = chunk;
      else yield chunk;
    }
  } finally {
    await handle.close();
  }
  // A reader may pause immediately after its last byte, without requesting EOF.
  if (last) yield last;
}
export async function diskAssets(root) {
  const base = resolve(root),checked=new Map(),
    allowed = new Map(
      (await walkPublic(base,(file,info)=>checked.set(file,fileRevision(info)))).map((p) => [
        "/" + relative(base, p).split(sep).join("/"),
        p,
      ]),
    );
  return async (path) => {
    if (!allowed.has(path)) return null;
    const file = allowed.get(path);
    const type = mime[extname(path)], headers = {
      "Content-Type": type, "Cache-Control": "no-cache"
    };
    let info=await stat(file,{bigint:true}),revision=fileRevision(info);
    if(checked.get(file)!==revision){
      // Recheck changed assets before serving; normal conditional reads reuse
      // the existing metadata fingerprint without opening the file again.
      info=await assertNotDatabaseAsset(file);
      revision=fileRevision(info);
      checked.set(file,revision);
    }
    if (!/\.(?:css|js|svg|png|webp|woff2|json|zip)$/.test(path)) {
      const payload=await readFile(file);
      assertNotDatabaseBytes(payload,file);
      return new Response(payload, {headers});
    }
    headers.ETag = 'W/"' + revision + '"';
    if (type === "application/zip") headers["Content-Length"] = String(info.size);
    // A HEAD or a cache hit never needs to read the file body.
    const body = ReadableStream.from(fileChunks(file, revision, Number(info.size)));
    return new Response(body, {headers});
  };
}

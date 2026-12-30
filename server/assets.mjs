import { publicFiles } from "./distribution.mjs";
import { readFile, readdir, stat } from "node:fs/promises";
import { extname, resolve, join, relative, sep } from "node:path";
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
export async function walkPublic(root) {
  const files = [];
  async function walk(dir) {
    for (const f of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (f.name.startsWith(".")) continue;
      const path = join(dir, f.name);
      if (f.isDirectory()) await walk(path);
      else if (f.isFile() && mime[extname(f.name)] && publicFiles.has("public/" + relative(root,path).split(sep).join("/"))) files.push(path);
    }
  }
  await walk(resolve(root));
  return files;
}
export async function diskAssets(root) {
  const base = resolve(root),
    allowed = new Map(
      (await walkPublic(base)).map((p) => [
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
    if (!/\.(?:css|js|svg|png|webp|woff2|json|zip)$/.test(path))
      return new Response(await readFile(file), {headers});
    const info = await stat(file,{bigint:true});
    headers.ETag = 'W/"' + [info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].map(v=>v.toString(36)).join("-") + '"';
    if (type === "application/zip") headers["Content-Length"] = String(info.size);
    // A HEAD or a cache hit never needs to read the file body.
    const body = new ReadableStream({
      async pull(controller) {
        controller.enqueue(await readFile(file));
        controller.close();
      }
    }, {highWaterMark:0});
    return new Response(body, {headers});
  };
}

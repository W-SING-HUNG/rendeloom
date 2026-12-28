import { readFile, readdir } from "node:fs/promises";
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
      else if (f.isFile() && mime[extname(f.name)]) files.push(path);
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
    const buf = await readFile(allowed.get(path));
    return new Response(buf, {
      headers: {
        "Content-Type": mime[extname(path)],
        "Cache-Control": "no-cache",
      },
    });
  };
}

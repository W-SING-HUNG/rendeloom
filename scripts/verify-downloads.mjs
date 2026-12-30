import { history as historical } from "../server/distribution.mjs";
// Check the distributable Worker through the same routes used by site visitors.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { version } = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const downloads = resolve(root, "public/downloads");
const output = resolve(process.env.RENDELOOM_BUILD_DIR || resolve(root, "dist"), "server/index.js");
const { default: app } = await import(pathToFileURL(output).href);
const origin = "https://rendeloom.example";
const get = (path, method = "GET") => app.fetch(new Request(origin + path, { method }), {}, {});
const names = (await readdir(downloads)).filter(name => /^rendeloom-\d+\.\d+\.\d+\.zip$/.test(name)).sort();
assert.ok(names.includes("rendeloom-" + version + ".zip"), "Run npm run release:source before building.");
for (const route of ["/opensource", "/en/opensource"]) {
  const page = await get(route);
  assert.equal(page.status, 200, route);
  const html = await page.text();
  for (const name of ["rendeloom-" + version + ".zip", "SHA256SUMS-" + version + ".txt"])
    assert.ok(html.includes('href="/downloads/' + name + '"'), route + ": missing " + name);
}
const digests = new Map();
if (process.argv.includes("--with-history"))
  for (const [tag] of historical)
    assert.ok(names.includes("rendeloom-" + tag + ".zip"), "Missing historical distribution " + tag);
for (const name of names) {
  const tag = name.slice("rendeloom-".length, -4), route = "/downloads/" + name;
  const bytes = await readFile(resolve(downloads, name));
  const digest = createHash("sha256").update(bytes).digest("hex");
  const published = historical.find(([release]) => release === tag);
  if (published) assert.equal(digest,published[2], "Historical archive changed: " + tag);
  const expected = digest + "  " + name + "\n";
  digests.set(tag, expected);
  const res = await get(route);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/zip");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes, name);
  const head = await get(route, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get("content-length"), String(bytes.length));
  const filename = "SHA256SUMS-" + tag + ".txt";
  assert.equal(await readFile(resolve(downloads, filename), "utf8"), expected);
  assert.equal(await (await get("/downloads/" + filename)).text(), expected);
  console.log(tag + ": " + bytes.length + " bytes · " + digest);
}
const unversioned = digests.get("1.6.0") || digests.get(version);
assert.equal(await readFile(resolve(downloads, "SHA256SUMS.txt"), "utf8"), unversioned);
assert.equal(await (await get("/downloads/SHA256SUMS.txt")).text(), unversioned);

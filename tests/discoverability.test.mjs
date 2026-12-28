import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createWorker } from "../src/worker.mjs";

const worker=createWorker(async path=>{
  try{return new Response(await readFile(new URL("../public"+path,import.meta.url)),{headers:{"Content-Type":path.endsWith(".html")?"text/html; charset=utf-8":"text/plain; charset=utf-8"}})}catch{return null}
});
const base="https://schedule.example.test";
const get=(path,method="GET")=>worker.fetch(new Request(base+path,{method}),{});
test("public-only bilingual sitemap, canonical language alternatives and robots controls",async()=>{
 const map=await get("/sitemap.xml"),xml=await map.text();
 assert.match(map.headers.get("Content-Type"),/application\/xml/);
 const locations=[...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(i=>i[1]);
 assert.equal(locations.length,10);
 assert.equal(new Set(locations).size,10);
 for(const location of locations) {
  assert.ok(location.startsWith(base+"/"));
  const r=await get(location.slice(base.length)),markup=await r.text();
  assert.equal(r.status,200);
  assert.ok(markup.includes('rel="canonical" href="'+location+'"'));
  assert.match(markup,/hreflang="en"/);
  assert.match(markup,/hreflang="zh-CN"/);
  assert.equal(r.headers.get("X-Robots-Tag"),null);
 }
 assert.doesNotMatch(xml,/\/(?:feed|booking|book|dashboard|account|api|p|s|join|login|register)\//);
 assert.equal(await (await get("/sitemap.xml","HEAD")).text(),"");
 const robots=await (await get("/robots.txt")).text();
 assert.ok(robots.includes("Sitemap: "+base+"/sitemap.xml"));
 assert.ok(robots.includes("Disallow: /feed/"));
 assert.ok(robots.includes("Disallow: /new"));
 for(const path of ["/p/private-example?lang=en","/s/private-example","/book/private-example","/booking/private-example","/join/private-example","/calendar","/new","/login","/register"]) {
   const res=await get(path),body=await res.text();
   assert.match(res.headers.get("X-Robots-Tag"),/noindex/);
   assert.doesNotMatch(body,/rel="canonical"/);
 }
});

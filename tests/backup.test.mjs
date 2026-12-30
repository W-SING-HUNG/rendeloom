import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

test("an online SQLite snapshot restores an independent, usable invitation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rendeloom-restore-"));
  const livePath = join(dir, "live.sqlite"), copyPath = join(dir, "restore.sqlite");
  const live = openDatabase(livePath);
  t.after(async () => { live.close(); await rm(dir, { recursive: true, force: true }); });
  const app = createWorker(async () => null);
  const origin = "https://qa.example.test";
  async function call(db, path, { method = "GET", data, cookie } = {}) {
    const headers = {origin, "Content-Type":"application/json"};
    if (cookie) headers.cookie = cookie;
    const req = new Request(origin + path, {method, headers, body: data ? JSON.stringify(data) : undefined});
    return app.fetch(req, {DB:db}, {waitUntil(){}});
  }
  const registered = await call(live, "/api/auth/register", {method:"POST",data:{name:"Kay",email:"kay@example.test",password:"Tandem-Blue-Light!74"}});
  assert.equal(registered.status, 201);
  const host = registered.headers.getSetCookie()[0].split(";")[0];
  const fixtureYear = new Date().getUTCFullYear()+1;
  const created = await call(live, "/api/polls",{method:"POST",cookie:host,data:{title:"Reading together",timezone:"Asia/Shanghai",duration:45,slots:[fixtureYear+"-07-14T11:15:00Z",fixtureYear+"-07-15T11:15:00Z"]}});
  assert.equal(created.status, 201);
  const {poll} = await created.json(), path = "/api/polls/"+poll.id;
  const voted = await call(live, path+"/ballot", {method:"PUT",data:{name:"River",responseId:null,choices:Object.fromEntries(poll.slots.map(s=>[s.id,"yes"]))}});
  assert.ok(voted.ok);
  const reader = new DatabaseSync(livePath, { readOnly:true });
  try { await backup(reader,copyPath); } finally { reader.close(); }
  const deleted = await call(live, path,{method:"DELETE",cookie:host,data:{}});
  assert.ok(deleted.ok);
  const verify = new DatabaseSync(copyPath,{readOnly:true});
  assert.equal(verify.prepare("PRAGMA integrity_check").get().integrity_check,"ok");verify.close();
  const restored = openDatabase(copyPath);
  try {
    const response = await call(restored,path,{cookie:host}); assert.ok(response.ok);
    const v=await response.json(); assert.equal(v.poll.title,"Reading together"); assert.equal(v.poll.responseCount,1); assert.equal(v.isOwner,true);
    assert.equal(v.people[0].name,"River");
    const action=await call(restored,path+"/finalize",{method:"POST",cookie:host,data:{slotId:poll.slots[0].id}}); assert.ok(action.ok);
    const cal=await call(restored,path+"/calendar.ics"); assert.equal(cal.status,200); assert.ok((await cal.text()).includes("DTSTART:"+fixtureYear+"0714T111500Z"));
    assert.equal((await call(live,path)).status,404);
  } finally { restored.close(); }
});

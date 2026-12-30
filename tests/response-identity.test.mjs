import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

const origin = "https://response.example.invalid";
function harness(t, kind) {
  const db = openDatabase(), app = createWorker(async () => null);
  t.after(() => db.close());
  const root = kind === "poll" ? "/api/polls" : "/api/series";
  let serial = 0;
  function client() {
    const cookies = new Map(), network = "192.0.2." + ++serial;
    return async (path, method = "GET", body, expected = 200, DB = db) => {
      const request = new Request(origin + path, {
        method, headers: { origin, "content-type": "application/json", "X-RL-Language": "en", cookie: [...cookies].map(([k,v]) => k + "=" + v).join("; ") },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const result = await app.fetch(request, { DB, CLIENT_IP:network });
      for (const header of result.headers.getSetCookie()) {
        const pair = header.split(";")[0], equal = pair.indexOf("=");
        cookies.set(pair.slice(0,equal),pair.slice(equal+1));
      }
      const data = await result.json();
      assert.equal(result.status, expected, method + " " + path + ": " + JSON.stringify(data));
      return data;
    };
  }
  const host = client();
  const create = async () => {
    const account = "owner" + ++serial;
    await host("/api/auth/register","POST", {email:account+"@example.invalid",name:account,password:"Local Fixture Copper Boats 83"},201);
    const slots = Array.from({length:5},(_,i)=>new Date(Date.now()+(i+7)*86400000).toISOString());
    const saved = await host(root,"POST", {title:"Response identity fixture",timezone:"UTC",duration:30,slots,...(kind === "series" ? {sessionCount:2} : {})},201);
    const path = root + "/" + (kind === "poll" ? saved.poll.id : saved.id);
    const event = (await host(path))[kind];
    const payload = (responseId, choice = "yes") => ({ responseId, candidateRevision:event.candidateRevision,name:"Fixture participant",choices:Object.fromEntries(event.slots.map(s=>[s.id,choice])) });
    return { path, payload, host };
  };
  return { db, client, create };
}
function interpose(db, pattern, perform) {
  // Insert an actual request at the precise boundary before a prepared write.
  let pending = true;
  function wrap(sql, s) {
    return {...s,bind:(...args)=>wrap(sql,s.bind(...args)),run:async()=>{
      if (pending && pattern.test(sql)) { pending = false; await perform(); }
      return s.run();
    }};
  }
  return {...db,prepare:sql=>wrap(sql,db.prepare(sql))};
}
for (const kind of ["poll","series"]) {
  const table = kind === "poll" ? "ballots" : "series_ballots";
  test(`${kind}: current response identity distinguishes creation from editing and withdrawal`, async t=>{
    const {client,create}=harness(t,kind), guest=client();
    const {path,payload,host}=await create();
    await guest(path);
    await guest(path+"/ballot","PUT",payload(null));
    const first=(await guest(path)).mine;
    // An explicitly first-time form cannot overwrite an existing response, including after lost acknowledgement.
    assert.equal((await guest(path+"/ballot","PUT",payload(null,"no"),409)).code,"response_changed");
    assert.equal((await guest(path+"/ballot","PUT",payload("x"),400)).code,"invalid_response_id");
    assert.deepEqual((await guest(path)).mine,first);
    await guest(path+"/ballot","PUT",payload(first.id,"maybe"));
    assert.equal((await guest(path)).mine.id,first.id);
    assert.equal((await guest(path+"/ballot","DELETE",{responseId:"a".repeat(32)},409)).code,"response_changed");
    assert.equal((await host(path))[kind].responseCount,1);
    await guest(path+"/ballot","DELETE",{responseId:first.id});
    assert.equal((await host(path))[kind].responseCount,0);
    // A stale editor form must not re-create a response that was deleted.
    assert.equal((await guest(path+"/ballot","PUT",payload(first.id),409)).code,"response_changed");
    assert.equal((await host(path))[kind].responseCount,0);
  });
  test(`${kind}: moving a response during an old editor write or withdrawal cannot duplicate or erase it`, async t=>{
    const {db,client,create}=harness(t,kind), source=client(), target=client();
    const {path,payload,host}=await create();
    await source(path);await target(path);
    await source(path+"/ballot","PUT",payload(null));
    const first=(await source(path)).mine;
    let issued=await source(path+"/response-transfer","POST",{});
    const move=()=>target(path+"/response-claim","POST",{code:issued.code});
    const raced=interpose(db,new RegExp("UPDATE "+table+" SET name="),move);
    assert.equal((await source(path+"/ballot","PUT",payload(first.id,"no"),409,raced)).code,"response_changed");
    assert.deepEqual((await target(path)).mine,first);
    assert.equal((await source(path)).mine,null);
    assert.equal((await host(path))[kind].responseCount,1);
    // Return the response to the original browser, then cross a withdrawal.
    const back=await target(path+"/response-transfer","POST",{});
    await source(path+"/response-claim","POST",{code:back.code});
    issued=await source(path+"/response-transfer","POST",{});
    const withdraw=interpose(db,new RegExp("DELETE FROM "+table+" WHERE "),move);
    assert.equal((await source(path+"/ballot","DELETE",{responseId:first.id},409,withdraw)).code,"response_changed");
    assert.deepEqual((await target(path)).mine,first);
    assert.equal((await host(path))[kind].responseCount,1);
  });
  test(`${kind}: an empty form cannot overwrite a response concurrently moved into its browser`,async t=>{
    const {db,client,create}=harness(t,kind), source=client(), target=client();
    const {path,payload,host}=await create();
    await source(path);await target(path);
    await source(path+"/ballot","PUT",payload(null));
    const first=(await source(path)).mine, issued=await source(path+"/response-transfer","POST",{});
    const raced=interpose(db,new RegExp("INSERT INTO "+table+"\\(id,"),()=>target(path+"/response-claim","POST",{code:issued.code}));
    assert.equal((await target(path+"/ballot","PUT",payload(null,"no"),409,raced)).code,"response_changed");
    assert.deepEqual((await target(path)).mine,first);
    assert.equal((await host(path))[kind].responseCount,1);
  });
}

for(const kind of ["poll","series"]){
  test(`${kind}: cached 1.8 clients cannot create, duplicate, overwrite or erase a moved response without an identity`,async t=>{
    const {db,client,create}=harness(t,kind),source=client(),target=client(),unbound=client();
    const {path,payload,host}=await create();
    await source(path);await target(path);await unbound(path);
    // Exactly the old browser payload: current candidate revision and choices
    // but no responseId. Keep this stale target form across the transfer.
    const {responseId:ignored,...legacy}=payload(null,"no");
    legacy.name="Stale 1.8 draft";
    assert.equal((await unbound(path+"/ballot","PUT",legacy,409)).code,"response_client_outdated");
    assert.equal((await unbound(path+"/ballot","DELETE",undefined,409)).code,"response_client_outdated");
    assert.equal((await host(path))[kind].responseCount,0);
    await source(path+"/ballot","PUT",payload(null));
    const original=(await source(path)).mine;
    const table=kind==="poll"?"ballots":"series_ballots";
    const stored=()=>db.prepare("SELECT * FROM "+table+" WHERE id=?").bind(original.id).first();
    const before=await stored();
    // A previously bound legacy editor must refresh even before any transfer.
    assert.equal((await source(path+"/ballot","PUT",legacy,409)).code,"response_client_outdated");
    assert.equal((await source(path+"/ballot","DELETE",{},409)).code,"response_client_outdated");
    assert.deepEqual(await stored(),before);
    const code=(await source(path+"/response-transfer","POST",{responseId:original.id})).code;
    await target(path+"/response-claim","POST",{code,responseId:original.id});
    const moved=await stored();
    assert.notEqual(moved.editor_key,before.editor_key);
    // Old source would otherwise insert a duplicate. Old target would
    // otherwise overwrite the imported ballot with its previous empty draft.
    for(const browser of [source,target]){
      assert.equal((await browser(path+"/ballot","PUT",legacy,409)).code,"response_client_outdated");
      assert.equal((await browser(path+"/ballot","DELETE",{},409)).code,"response_client_outdated");
      assert.equal((await browser(path+"/ballot","DELETE",undefined,409)).code,"response_client_outdated");
    }
    assert.deepEqual(await stored(),moved);
    assert.deepEqual((await target(path)).mine,original);
    assert.equal((await source(path)).mine,null);
    assert.equal((await host(path))[kind].responseCount,1);
    // After loading the modern form, a deliberate edit of the correct
    // transferred response remains possible and does not create another vote.
    await target(path+"/ballot","PUT",payload(original.id,"maybe"));
    const after=(await target(path)).mine;
    assert.equal(after.id,original.id);
    assert.ok(Object.values(after.choices).every(value=>value==="maybe"));
    assert.equal((await host(path))[kind].responseCount,1);
  });
}

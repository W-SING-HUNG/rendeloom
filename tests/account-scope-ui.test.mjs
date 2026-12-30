import test from "node:test";
import assert from "node:assert/strict";
import { api, accountApi, visitorApi, accountDownload, visitorDownload, observeInvitation,
  setAuthenticatedUser, state } from "../public/ui.js";

const A={id:"a".repeat(32),name:"Alex"}, B={id:"b".repeat(32),name:"Bailey"};
const base="https://example.test", poll="/api/polls/"+"c".repeat(32);
const ok=(tag,payload={ok:true})=>Response.json(payload,{headers:tag===null?{}:{"X-RL-Account":tag}});
function fixture(fn) {
  return async()=>{
    const location=globalThis.location,fetch=globalThis.fetch;
    Object.assign(globalThis,{location:{href:base+"/calendar",origin:base}});
    setAuthenticatedUser(A,{announce:false});state.authReady=Promise.resolve();
    try {await fn();} finally {globalThis.location=location;globalThis.fetch=fetch;setAuthenticatedUser(null,{announce:false});}
  };
}
test("unscoped private and cross-origin requests never leave the page",fixture(async()=>{
  let calls=0;globalThis.fetch=async()=>{calls++;return ok(A.id);};
  await assert.rejects(api("/api/calendar"),{code:"account_context_required"});
  await assert.rejects(accountApi(()=>true,A.id)("https://other.test/api/calendar"));
  await assert.rejects(accountApi(()=>true,null)("/api/calendar"),{code:"account_context_required"});
  await assert.rejects(accountApi(()=>false,A.id)("/api/calendar"),{code:"stale_context"});
  assert.equal(calls,0);
}));
test("identity, bound read, observe and visitor requests use distinct scopes",fixture(async()=>{
  const sent=[];globalThis.fetch=async(url,opt)=>{
    sent.push({url,...opt});const mode=opt.headers["X-RL-Expected-Account"];
    if(new URL(url).pathname==="/api/me")return ok(null,{user:A});
    return mode==="observe"?ok(A.id,{isOwner:true}):ok(mode==="visitor"?"none":mode||null);
  };
  await api("/api/me");await api("/api/auth/login","POST",{});
  await accountApi(()=>true,A.id)("/api/calendar");
  assert.deepEqual(await observeInvitation(poll),{data:{isOwner:true},account:A.id});
  await visitorApi()(poll+"/ballot","DELETE",{responseId:null});
  assert.deepEqual(sent.map(x=>x.headers["X-RL-Expected-Account"]),[undefined,undefined,A.id,undefined,"observe","visitor"]);
  assert(sent.every(x=>x.headers["X-RL-Context"]==="1" && x.credentials==="same-origin"));
  assert.deepEqual(JSON.parse(sent.at(-1).body),{responseId:null});
}));
test("a mismatched or missing response scope cannot expose data; malformed responses fail",fixture(async()=>{
  const own=accountApi();globalThis.fetch=async()=>ok(B.id,{secret:"not this account"});
  await assert.rejects(own("/api/calendar"));
  setAuthenticatedUser(A,{announce:false});
  globalThis.fetch=async()=>ok(null,{secret:"untagged"});
  await assert.rejects(own("/api/calendar"));
  setAuthenticatedUser(A,{announce:false});
  globalThis.fetch=async()=>new Response("<not-json>",{headers:{"X-RL-Account":A.id}});
  await assert.rejects(own("/api/calendar"));
}));
test("navigation and account epoch guard before and after a real asynchronous result",fixture(async()=>{
  let finish, active=true,calls=0;
  globalThis.fetch=async(url)=>{if(new URL(url).pathname==="/api/me")return ok(null,{user:A});calls++;return new Promise(resolve=>finish=resolve);};
  const own=accountApi(()=>active,A.id),save=accountApi(()=>active,A.id,{lateWrites:true});
  const oldRead=own("/api/calendar");active=false;finish(ok(A.id));
  await assert.rejects(oldRead,{code:"stale_context"});
  await assert.rejects(own("/api/calendar"),{code:"stale_context"});assert.equal(calls,1);
  active=true;const late=save("/api/polls","POST",{});active=false;finish(ok(A.id,{id:"saved"}));
  assert.deepEqual(await late,{id:"saved"});
  active=true;const stale=save("/api/polls","POST",{});
  setAuthenticatedUser(B,{announce:false});setAuthenticatedUser(A,{announce:false});finish(ok(A.id));
  await assert.rejects(stale,{code:"account_context_changed"});
  await assert.rejects(save("/api/polls","POST",{}),{code:"account_context_changed"});assert.equal(calls,3);
}));
test("same account check retains in-flight scoped result; unknown or changed identity cannot expose it",fixture(async()=>{
  let reply,checked;
  globalThis.fetch=async(url)=>new URL(url).pathname==="/api/me"?ok(null,{user:state.user}):new Promise(resolve=>reply=resolve);
  const own=accountApi(),pending=own("/api/calendar");
  state.identityKnown=false;state.authReady=new Promise(resolve=>checked=resolve);
  reply(ok(A.id,{saved:1}));setAuthenticatedUser(A,{announce:false});checked();
  assert.deepEqual(await pending,{saved:1});
  const next=own("/api/calendar");state.identityKnown=false;state.authReady=new Promise(resolve=>checked=resolve);
  reply(ok(A.id,{saved:2}));setAuthenticatedUser(B,{announce:false});checked();
  await assert.rejects(next,{code:"account_context_changed"});
}));
test("an independent visitor capability survives account changes with no bound identity",fixture(async()=>{
  let reply;globalThis.fetch=async(url,opt)=>{
    assert.equal(opt.headers["X-RL-Expected-Account"],"visitor");return new Promise(resolve=>reply=resolve);
  };
  const visitor=visitorApi(),pending=visitor(poll+"/ballot","PUT",{});
  setAuthenticatedUser(B,{announce:false});reply(ok("none",{saved:true}));
  assert.deepEqual(await pending,{saved:true});
  const second=visitor(poll);reply(ok("none",{mine:{id:"saved"}}));assert.deepEqual(await second,{mine:{id:"saved"}});
}));
test("private file delivery rechecks real account after receiving bytes; guest calendar remains independent",fixture(async()=>{
  let current=A.id,calls=[];
  globalThis.fetch=async(url,opt)=>{
    const path=new URL(url).pathname;calls.push([path,opt.headers["X-RL-Expected-Account"]]);
    if(path==="/api/me")return ok(null,{user:{id:current}});
    return new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR",{
      headers:{"X-RL-Account":opt.headers["X-RL-Expected-Account"]==="visitor"?"none":A.id,"Content-Type":"text/calendar; charset=utf-8"}});
  };
  const download=accountDownload(()=>true,A.id);
  assert.match(await (await download("/api/calendar.ics")).text(),/BEGIN:VCALENDAR/);
  current=B.id;await assert.rejects(download("/api/calendar.ics"),{code:"account_context_changed"});
  const guest=visitorDownload();assert.match(await (await guest(poll+"/calendar.ics")).text(),/BEGIN:VCALENDAR/);
  assert.deepEqual(calls.map(x=>x[1]),[A.id,undefined,A.id,undefined,"visitor"]);
}));

test("every normal account response rechecks the actual account before delivery; auth exception is narrow",fixture(async()=>{
  let current=A.id, calls=[];
  globalThis.fetch=async(url,opt)=>{
    const path=new URL(url).pathname;calls.push(path);
    if(path==="/api/me")return ok(null,{user:{id:current}});
    return ok(A.id,{secret:"only Alex"});
  };
  const own=accountApi(),session=accountApi(()=>true,A.id,{sessionMutation:true});
  assert.deepEqual(await own("/api/calendar"),{secret:"only Alex"});
  current=B.id;
  await assert.rejects(own("/api/calendar"),{code:"account_context_changed"});
  await assert.rejects(session("/api/calendar"),{code:"account_context_required"});
  await session("/api/auth/logout","POST",{});
  assert.deepEqual(calls,["/api/calendar","/api/me","/api/calendar","/api/me","/api/auth/logout"]);
}));

test("one-time recovery credential may reach only the guarded receipt; no other request can defer verification",fixture(async()=>{
  let calls=[],next;
  globalThis.fetch=async(url)=>{
    const path=new URL(url).pathname;calls.push(path);
    if(path==="/api/me")throw TypeError("offline");
    if(next)return new Promise(resolve=>next=resolve);
    return ok(A.id,{recoveryCode:"single-generated-credential"});
  };
  const receipt=accountApi(()=>true,A.id,{lateWrites:true,deferCredentialDelivery:true});
  await assert.rejects(receipt("/api/calendar"),{code:"account_context_required"});
  await assert.rejects(receipt("/api/auth/recovery-code","GET"),{code:"account_context_required"});
  const payload=await receipt("/api/auth/recovery-code","POST",{});
  assert.equal(payload.recoveryCode,"single-generated-credential");
  await assert.rejects(receipt.verify(),{code:"account_context_required"});
  assert.deepEqual(calls,["/api/auth/recovery-code","/api/me"]);
  next=true;const pending=receipt("/api/auth/recovery-code","POST",{});
  setAuthenticatedUser(B,{announce:false});next(ok(A.id,payload));
  await assert.rejects(pending,{code:"account_context_changed"});
}));

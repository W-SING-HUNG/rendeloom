import test from "node:test";
import assert from "node:assert/strict";
import {openDatabase} from "../server/database.mjs";
import {createWorker} from "../src/worker.mjs";

const origin="https://session-race.example.invalid",password="Synthetic Session Order 530!";
function harness(t){
 const db=openDatabase(),app=createWorker(async()=>null);t.after(()=>db.close());
 let serial=0;
 const client=()=>{
  const jar=new Map(),ip="192.0.2."+ ++serial;
  function request(path,method="GET",body,scope,modern=true){
   return new Request(origin+path,{method,headers:{origin,"content-type":"application/json",
    cookie:[...jar].map(([a,b])=>a+"="+b).join("; "),
    ...(modern?{"X-RL-Context":"1"}:{}),...(scope?{"X-RL-Expected-Account":scope}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
  }
  async function dispatch(req,status=200){
   const r=await app.fetch(req,{DB:db,CLIENT_IP:ip});
   for(const h of r.headers.getSetCookie()){
    const pair=h.split(";")[0],at=pair.indexOf("=");jar.set(pair.slice(0,at),pair.slice(at+1));
   }
   const result=await r.json();assert.equal(r.status,status,req.method+" "+new URL(req.url).pathname);
   return {body:result,headers:r.headers};
  }
  const send=(...args)=>dispatch(request(...args),args[1]==="POST"&&args[0]==="/api/auth/register"?201:200);
  return {request,dispatch,send};
 };
 const register=async(c,name,modern=true)=>(await c.send("/api/auth/register","POST",{email:name+"@example.invalid",name,password},undefined,modern)).body.user;
 const login=async(c,user,modern=true)=>(await c.send("/api/auth/login","POST",{email:user.email,password},undefined,modern)).body.user;
 const me=async(c,modern=true)=>(await c.send("/api/me","GET",undefined,undefined,modern)).body.user;
 const revokeCurrent=async(c,user,modern=true)=>{
  const response=await c.send("/api/account/sessions","GET",undefined,modern?user.id:undefined,modern);
  const current=response.body.sessions.find(s=>s.current);
  assert.ok(current,"A real current session must be returned");
  return "/api/account/sessions/"+current.id;
 };
 return {db,client,register,login,me,revokeCurrent};
}

test("delayed modern logout, account deletion and current-session revocation preserve a browser's subsequent different valid session",async t=>{
 const {db,client,register,login,me,revokeCurrent}=harness(t),shared=client(),other=client();
 const b=await register(other,"later-browser-account");
 for(const op of ["logout","delete","revoke"]){
  const a=await register(shared,"original-"+op);
  const oldLookup=shared.request("/api/me");
  const action=op==="logout"?shared.request("/api/auth/logout","POST",{},a.id):
    op==="delete"?shared.request("/api/auth/account","DELETE",{password},a.id):
    shared.request(await revokeCurrent(shared,a),"DELETE",{},a.id);
  // The request carries A's valid cookie captured before the browser signs
  // in to B. Its eventual successful response must not clear B's newer cookie.
  await login(shared,b);assert.equal((await me(shared)).id,b.id);
  const result=await shared.dispatch(action);
  assert.equal(result.body.ok,true);assert.equal(result.headers.get("x-rl-account"),a.id);
  assert.deepEqual(result.headers.getSetCookie(),[]);
  assert.equal((await shared.dispatch(oldLookup)).body.user,null,"The original request's token must be revoked");
  assert.equal((await me(shared)).id,b.id,"The newly active cookie must remain usable");
  assert.equal((await me(other)).id,b.id);
  if(op==="delete")assert.equal(await db.prepare("SELECT count(*) AS n FROM users WHERE id=?").bind(a.id).first("n"),0);
 }
});
test("a modern current-session revocation cannot clear a new session of the very same account",async t=>{
 const {client,register,login,me,revokeCurrent}=harness(t),shared=client();
 const a=await register(shared,"same-account");
 const oldLookup=shared.request("/api/me"),oldRevoke=shared.request(await revokeCurrent(shared,a),"DELETE",{},a.id);
 await login(shared,a);assert.equal((await me(shared)).id,a.id);
 const result=await shared.dispatch(oldRevoke);assert.deepEqual(result.headers.getSetCookie(),[]);
 assert.equal((await shared.dispatch(oldLookup)).body.user,null);
 assert.equal((await me(shared)).id,a.id);
});
test("ordinary modern session ending is still an actual sign-out; legacy callers retain cookie-clearing headers",async t=>{
 const {client,register,me,revokeCurrent}=harness(t);
 for(const modern of [true,false])for(const op of ["logout","delete","revoke"]){
  const c=client(),a=await register(c,"end-"+modern+"-"+op,modern),scope=modern?a.id:undefined;
  const result=op==="logout"?await c.send("/api/auth/logout","POST",{},scope,modern):
    op==="delete"?await c.send("/api/auth/account","DELETE",{password},scope,modern):
    await c.send(await revokeCurrent(c,a,modern),"DELETE",{},scope,modern);
  assert.equal(result.body.ok,true);
  const cookies=result.headers.getSetCookie();
  if(modern)assert.deepEqual(cookies,[]);
  else assert.ok(cookies.some(x=>/Max-Age=0(?:;|$)/.test(x)),"Legacy browser cookie clearing remains intact");
  assert.equal(await me(c,modern),null);
 }
});

import test from "node:test";
import assert from "node:assert/strict";
import {openDatabase} from "../server/database.mjs";
import {createWorker} from "../src/worker.mjs";
import {requestAccountPolicy} from "../src/account-context.mjs";

const origin="https://context.example.invalid",password="Synthetic Account Scope 240!",DAY=86400000,MIN=60000;
const id="a".repeat(32),capability="b".repeat(64);
const date=ms=>new Date(ms).toISOString().slice(0,10),iso=ms=>new Date(ms).toISOString();
const day=()=>Math.floor((Date.now()+8*DAY)/DAY)*DAY;
const stamp=(base,h,m=0)=>iso(base+(h*60+m)*MIN);
function harness(t){
  const db=openDatabase(),worker=createWorker(async()=>null);t.after(()=>db.close());
  let seq=0;
  const client=()=>{
    const jar=new Map(),ip="192.0.2."+ ++seq;
    function request(path,method="GET",body,scope,options={}){
      const {modern=true,headers={}}=options;
      return new Request(origin+path,{method,headers:{origin,"content-type":"application/json",
        cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),
        ...(modern?{"X-RL-Context":"1"}:{}),
        ...(scope===undefined?{}:{"X-RL-Expected-Account":scope}),...headers},
        ...(body===undefined?{}:{body:JSON.stringify(body)})});
    }
    async function dispatch(req,status=200){
      const r=await worker.fetch(req,{DB:db,CLIENT_IP:ip});
      for(const h of r.headers.getSetCookie()){
        const v=h.split(";")[0],i=v.indexOf("=");jar.set(v.slice(0,i),v.slice(i+1));
      }
      const body=r.headers.get("content-type")?.includes("json")?await r.json():await r.text();
      assert.equal(r.status,status,req.method+" "+new URL(req.url).pathname+": "+JSON.stringify(body).slice(0,1000));
      return {body,headers:r.headers,status:r.status};
    }
    const send=(path,method="GET",body,scope,status=200,options)=>dispatch(request(path,method,body,scope,options),status);
    return {send,request,dispatch};
  };
  const register=async(c,name)=>(await c.send("/api/auth/register","POST",{name,email:name+"@example.invalid",password},undefined,201)).body.user;
  const login=(c,name)=>c.send("/api/auth/login","POST",{email:name+"@example.invalid",password});
  const me=async c=>(await c.send("/api/me")).body.user;
  return {db,client,register,login,me};
}
const bindingError=(r,code="account_context_changed")=>{
  assert.equal(r.body.code,code);assert.equal(r.headers.get("x-rl-account"),null);
  assert.equal(r.headers.get("cache-control"),"no-store");
};
const tag=(r,account)=>assert.equal(r.headers.get("x-rl-account"),account);
const planBody=base=>({title:"Synthetic plan",timezone:"UTC",duration:30,slots:[stamp(base,9),stamp(base,11),stamp(base,13)]});
const busyBody=(base,title)=>({title,timezone:"UTC",start:stamp(base,10),end:stamp(base,10,30),repeatWeeks:1,repeatCount:1});
const typeBody={title:"Synthetic appointment",description:"",location:"",duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true};

const policyRoutes={
    identity:[["GET","/api/me"],...["login","register","recover"].map(x=>["POST","/api/auth/"+x])],
    invitation:[["GET","/api/polls/"+id],["GET","/api/series/"+id]],
    visitor:[
      ...["polls","series"].flatMap(k=>[
        ["GET","/api/"+k+"/"+id+"/calendar.ics"],
        ["PUT","/api/"+k+"/"+id+"/ballot"],["DELETE","/api/"+k+"/"+id+"/ballot"],
        ["POST","/api/"+k+"/"+id+"/response-transfer"],["POST","/api/"+k+"/"+id+"/response-claim"]
      ]),
      ["GET","/api/book/"+id],["POST","/api/book/"+id],["POST","/api/book/"+id+"/receipt"],
      ["GET","/api/workspaces/invitation/"+capability]
    ],
    "booking-dual":["access","cancel","calendar.ics","options","reschedule"].map(x=>["POST","/api/bookings/"+id+"/"+x]),
    account:[
      ["POST","/api/auth/logout"],["POST","/api/auth/password"],["POST","/api/auth/recovery-code"],["DELETE","/api/auth/account"],
      ["GET","/api/account/profile"],["PUT","/api/account/profile"],["GET","/api/account/sessions"],["DELETE","/api/account/sessions/others"],["DELETE","/api/account/sessions/"+id],["POST","/api/account/export"],
      ["GET","/api/workspaces"],["POST","/api/workspaces"],["POST","/api/workspaces/accept"],["GET","/api/workspaces/"+id],
      ["PUT","/api/workspaces/"+id],["DELETE","/api/workspaces/"+id],["POST","/api/workspaces/"+id+"/invites"],
      ["DELETE","/api/workspaces/"+id+"/invites/"+id],["PUT","/api/workspaces/"+id+"/members/"+id],["DELETE","/api/workspaces/"+id+"/members/"+id],
      ...["polls","series"].flatMap(k=>[
        ["GET","/api/"+k],["POST","/api/"+k],["DELETE","/api/"+k+"/"+id],
        ...["details","lifecycle","candidates","workspace"].map(op=>["PUT","/api/"+k+"/"+id+"/"+op]),
        ["PUT","/api/"+k+"/"+id+"/people/"+id],
        ...["duplicate","finalize","reopen"].map(op=>["POST","/api/"+k+"/"+id+"/"+op])
      ]),
      ["GET","/api/availability"],["PUT","/api/availability"],["GET","/api/appointment-types"],["POST","/api/appointment-types"],
      ["GET","/api/appointment-types/"+id],["PUT","/api/appointment-types/"+id],["DELETE","/api/appointment-types/"+id],
      ["GET","/api/busy-blocks"],["POST","/api/busy-blocks"],["GET","/api/busy-blocks/"+id],["PUT","/api/busy-blocks/"+id],["DELETE","/api/busy-blocks/"+id],
      ["GET","/api/bookings"],["GET","/api/bookings/"+id],["GET","/api/bookings/"+id+"/calendar.ics"],["DELETE","/api/bookings/"+id+"/guest"],
      ["GET","/api/inbox"],["PUT","/api/inbox/read-all"],["PUT","/api/inbox/42/read"],
      ["GET","/api/calendar"],["GET","/api/calendar.ics"],["POST","/api/calendar/conflicts"],
      ...["polls","series"].map(k=>["GET","/api/calendar/invitations/"+k+"/"+id]),
      ...["GET","POST","PUT","DELETE"].map(m=>[m,"/api/calendar/subscription"]),
      // Prefix lookalikes and unsupported verbs must not inherit a guest policy.
      ["DELETE","/api/workspaces/invitation/"+capability],["POST","/api/polls/"+id+"/calendar.ics"],
      ["GET","/api/bookings/"+id+"/access"],["GET","/api/polls/"+id+"/future-private-extension"],
      ["GET","/api/book/"+id+"/private-extension"],["GET","/api/unknown"]
    ]
};
test("all account-sensitive, public, mixed, and independent capability routes have exact method-aware policies",()=>{
  for(const [policy,routes] of Object.entries(policyRoutes))for(const [method,path] of routes)
    assert.equal(requestAccountPolicy(method,path),policy,method+" "+path);
});
test("each modern route refuses an omitted or inappropriate account mode before reading request data or selecting an account",async t=>{
  const {db,client}=harness(t),c=client();
  for(const [policy,routes] of Object.entries(policyRoutes))for(const [method,path] of routes){
    if(policy==="identity"){
      bindingError(await c.send(path,method,undefined,id,403),"account_context_required");
      continue;
    }
    bindingError(await c.send(path,method,undefined,undefined,403),"account_context_required");
    if(policy==="account"){
      bindingError(await c.send(path,method,undefined,"visitor",403),"account_context_required");
      bindingError(await c.send(path,method,undefined,"observe",403),"account_context_required");
    } else if(policy==="visitor"){
      bindingError(await c.send(path,method,undefined,id,403),"account_context_required");
      bindingError(await c.send(path,method,undefined,"observe",403),"account_context_required");
    } else if(policy==="booking-dual"){
      bindingError(await c.send(path,method,undefined,"observe",403),"account_context_required");
    }
  }
  assert.equal(await db.prepare("SELECT count(*) AS n FROM users").first("n"),0);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM auth_limits").first("n"),0);
});

test("modern identity discovery is explicit; omitted/malformed/foreign contexts never fall back to signed-in account",async t=>{
  const {db,client,register,me}=harness(t),a=client(),b=client(),guest=client(),owner=await register(a,"context-a"),other=await register(b,"context-b");
  assert.equal((await me(a)).id,owner.id);assert.equal(await me(guest),null);
  const good=await a.send("/api/account/profile","GET",undefined,owner.id);tag(good,owner.id);assert.equal(good.body.user.id,owner.id);
  bindingError(await a.send("/api/account/profile","GET",undefined,undefined,403),"account_context_required");
  bindingError(await a.send("/api/account/profile","GET",undefined,"visitor",403),"account_context_required");
  bindingError(await a.send("/api/account/profile","GET",undefined,"observe",403),"account_context_required");
  bindingError(await a.send("/api/account/profile","GET",undefined,"malformed",400),"invalid_expected_account");
  bindingError(await a.send("/api/account/profile","GET",undefined,other.id,409));
  bindingError(await guest.send("/api/account/profile","GET",undefined,owner.id,409));
  bindingError(await a.send("/api/me","GET",undefined,owner.id,403),"account_context_required");
  bindingError(await a.send("/api/account/profile","GET",undefined,owner.id,400,{headers:{"X-RL-Context":"99"}}),"invalid_account_context_version");
  bindingError(await a.send("/api/account/profile","GET",undefined,owner.id,403,{headers:{origin:"https://foreign.example.invalid"}}),"invalid_origin");
  bindingError(await a.send("/api/account/profile","PUT",{name:"Wrong"},owner.id,403,{headers:{"Sec-Fetch-Site":"cross-site"}}),"invalid_origin");
  assert.equal(await db.prepare("SELECT name FROM users WHERE id=?").bind(owner.id).first("name"),"context-a");
  const old=await a.send("/api/account/profile","GET",undefined,undefined,200,{modern:false});
  assert.equal(old.body.user.id,owner.id);assert.equal(old.headers.get("x-rl-account"),null);
  const optIn=await a.send("/api/account/profile","GET",undefined,owner.id,200,{modern:false});tag(optIn,owner.id);
  bindingError(await a.send("/api/account/profile","GET",undefined,other.id,409,{modern:false}));
  bindingError(await a.send("/api/book/"+id,"GET",undefined,owner.id,403),"account_context_required");
  bindingError(await a.send("/api/polls/"+id+"/response-transfer","POST",{},undefined,403),"account_context_required");
});

test("intentional modern recovery sets a new session for the same account without needing a stale account header",async t=>{
  const {client,me}=harness(t),c=client();
  const result=await c.send("/api/auth/register","POST",{name:"Recovery fixture",email:"restore-context@example.invalid",password},undefined,201);
  const original=result.body.user;
  assert.ok(result.body.recoveryCode);
  const recovered=await c.send("/api/auth/recover","POST",{
    email:"restore-context@example.invalid",password:"New Synthetic Recovery 731!",recoveryCode:result.body.recoveryCode
  });
  assert.equal(recovered.body.user.id,original.id);assert.equal((await me(c)).id,original.id);
  tag(await c.send("/api/account/profile","GET",undefined,original.id),original.id);
});

test("a stale tab after cookie switch cannot download or mutate B, mint its feed, consume an invitation, export or log B out",async t=>{
  const {db,client,register,login,me}=harness(t),shared=client(),b=client(),host=client(),guest=client();
  const aID=(await register(shared,"old-a")).id,bID=(await register(b,"current-b")).id,hID=(await register(host,"invite-host")).id,base=day();
  await shared.send("/api/busy-blocks","POST",busyBody(base,"Private A label"),aID,201);
  await b.send("/api/busy-blocks","POST",busyBody(base,"Private B label"),bID,201);
  const group=(await b.send("/api/polls","POST",planBody(base),bID,201)).body.poll,bPoll="/api/polls/"+group.id;
  await guest.send(bPoll,"GET",undefined,"visitor");
  await guest.send(bPoll+"/ballot","PUT",{name:"Fixture respondent",responseId:null,candidateRevision:1,
    choices:Object.fromEntries(group.slots.map(s=>[s.id,"yes"]))},"visitor");
  const unread=(await b.send("/api/inbox","GET",undefined,bID)).body.unreadCount;assert.ok(unread>0);
  const team=(await host.send("/api/workspaces","POST",{name:"Fixture team"},hID,201)).body.workspace;
  const invitation=(await host.send("/api/workspaces/"+team.id+"/invites","POST",{role:"editor"},hID,201)).body;
  await shared.send("/api/workspaces/invitation/"+invitation.token,"GET",undefined,"visitor");
  const download="/api/calendar.ics?from="+date(base)+"&to="+date(base+DAY)+"&timezone=UTC";
  const original=await shared.send(download,"GET",undefined,aID);tag(original,aID);
  assert.ok(original.body.includes("Private A label")&&!original.body.includes("Private B label"));
  // A different tab changes the shared browser's cookie; the old view still
  // supplies A's captured account ID, not the account active at send time.
  await login(shared,"current-b");
  const oldTime=Math.floor(Date.now()/1000)-1800;
  await db.prepare("UPDATE auth_sessions SET last_seen_at=? WHERE user_id=?").bind(oldTime,bID).run();
  for(const [path,method,body] of [
    [download,"GET",undefined],
    ["/api/calendar","GET",undefined],
    ["/api/busy-blocks","POST",busyBody(base,"A unsent private note")],
    ["/api/account/profile","PUT",{name:"Stale A name"}],
    ["/api/calendar/subscription","POST",{mode:"details",horizonDays:30,locale:"en"}],
    ["/api/workspaces/accept","POST",{token:invitation.token}],
    ["/api/auth/logout","POST",{}],
    ["/api/availability","PUT",{timezone:"UTC",version:0,weekly:Array.from({length:7},()=>[]),exceptions:[]}],
    ["/api/appointment-types","POST",typeBody],
    ["/api/polls","POST",planBody(base)],
    ["/api/series","POST",{...planBody(base),sessionCount:2}],
    ["/api/inbox/read-all","PUT",{}],
    ["/api/account/export","POST",{password}],
    [bPoll+"/details","PUT",{title:"Stale A head",description:"",location:""}]
  ])bindingError(await shared.send(path,method,body,aID,409));
  assert.equal(await db.prepare("SELECT count(*) AS n FROM auth_sessions WHERE user_id=? AND last_seen_at<>?").bind(bID,oldTime).first("n"),0);
  const ownB=await shared.send("/api/account/profile","GET",undefined,bID);tag(ownB,bID);assert.equal(ownB.body.user.name,"current-b");
  assert.ok(await db.prepare("SELECT count(*) AS n FROM auth_sessions WHERE user_id=? AND last_seen_at>?").bind(bID,oldTime).first("n"));
  assert.equal(await db.prepare("SELECT count(*) AS n FROM busy_blocks WHERE owner_id=?").bind(bID).first("n"),1);
  assert.equal((await shared.send("/api/calendar/subscription","GET",undefined,bID)).body.subscription,null);
  assert.equal((await shared.send("/api/workspaces","GET",undefined,bID)).body.workspaces.length,0);
  assert.equal((await shared.send("/api/appointment-types","GET",undefined,bID)).body.types.length,0);
  assert.equal((await shared.send("/api/inbox","GET",undefined,bID)).body.unreadCount,unread);
  const verified=await shared.send(download,"GET",undefined,bID);tag(verified,bID);
  assert.ok(verified.body.includes("Private B label")&&!verified.body.includes("Private A label"));
  assert.equal((await shared.send(bPoll,"GET",undefined,bID)).body.poll.title,"Synthetic plan");
  await host.send("/api/workspaces/invitation/"+invitation.token,"GET",undefined,"visitor");
  const join=await shared.send("/api/workspaces/accept","POST",{token:invitation.token},bID,201);tag(join,bID);
  assert.equal(join.body.workspace.id,team.id);
  const feed=await shared.send("/api/calendar/subscription","POST",{mode:"details",horizonDays:30,locale:"en"},bID,201);tag(feed,bID);
  // Bare bearer subscription clients stay independent of browser account.
  const content=await guest.send(feed.body.path,"GET",undefined,undefined,200,{modern:false});
  assert.ok(content.body.includes("DTSTART:"+stamp(base,10).replace(/[-:]/g,"").replace(".000Z","Z")));
  await login(shared,"current-b"); // fresh cookie for the very same user
  tag(await shared.send("/api/account/profile","GET",undefined,bID),bID);
  await shared.send("/api/auth/logout","POST",{},bID);
  assert.equal(await me(shared),null);
  assert.equal((await me(b)).id,bID);
});

test("requests already dispatched with A cookie remain A's authorized operations, never B's; revoked old sessions cannot start new work",async t=>{
  const {db,client,register,login}=harness(t),shared=client(),other=client(),aID=(await register(shared,"dispatch-a")).id,bID=(await register(other,"dispatch-b")).id,base=day();
  const inFlight=shared.request("/api/busy-blocks","POST",busyBody(base,"Previously authorized A action"),aID);
  const forged=shared.request("/api/busy-blocks","POST",busyBody(base,"Other account action"),bID);
  await login(shared,"dispatch-b");
  const committed=await shared.dispatch(inFlight,201);tag(committed,aID);
  bindingError(await shared.dispatch(forged,409));
  assert.equal(await db.prepare("SELECT count(*) AS n FROM busy_blocks WHERE owner_id=?").bind(aID).first("n"),1);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM busy_blocks WHERE owner_id=?").bind(bID).first("n"),0);
  await login(shared,"dispatch-a");
  const old=shared.request("/api/busy-blocks","POST",{...busyBody(base,"Revoked session"),start:stamp(base,11),end:stamp(base,11,30)},aID);
  await shared.send("/api/auth/logout","POST",{},aID);
  await login(shared,"dispatch-b");
  bindingError(await shared.dispatch(old,409));
  assert.equal(await db.prepare("SELECT count(*) AS n FROM busy_blocks WHERE owner_id=?").bind(aID).first("n"),1);
});

test("observe tags the actual request's account; visitor invitation reads and anonymous ballots/transfers survive independent sign-in changes",async t=>{
  const {client,register,login,me}=harness(t),host=client(),source=client(),target=client(),hID=(await register(host,"group-host")).id,aID=(await register(source,"respondent-a")).id,bID=(await register(target,"respondent-b")).id;
  const base=day();
  for(const [table,kind,extra] of [["polls","poll",{}],["series","series",{sessionCount:2}]]){
    const root="/api/"+table,created=(await host.send(root,"POST",{...planBody(base+(kind==="series"?DAY:0)),...extra},hID,201)).body;
    const eventID=kind==="poll"?created.poll.id:created.id,path=root+"/"+eventID;
    const first=await source.send(path,"GET",undefined,"observe");tag(first,aID);
    assert.equal(first.body.isOwner,false);assert.equal((await me(source)).id,aID);
    const event=first.body[kind],choices=Object.fromEntries(event.slots.map(s=>[s.id,"yes"]));
    const draft={name:"Anonymous participant",choices,candidateRevision:1,responseId:null};
    bindingError(await source.send(path+"/ballot","PUT",draft,aID,403),"account_context_required");
    await source.send(path+"/ballot","PUT",draft,"visitor");
    const saved=(await source.send(path,"GET",undefined,"visitor")).body.mine;
    assert.ok(saved?.id);
    const taggedBefore=await source.send(path,"GET",undefined,"observe");tag(taggedBefore,aID);
    await login(source,"group-host"); // account changes; independent guest cookie is untouched
    const observed=await source.send(path,"GET",undefined,"observe");tag(observed,hID);assert.equal(observed.body.isOwner,true);
    assert.ok(observed.body.people.length===1);
    bindingError(await source.send(path,"GET",undefined,aID,409));
    const visit=await source.send(path,"GET",undefined,"visitor");tag(visit,"none");
    assert.equal(visit.body.isOwner,false);assert.ok(!Object.hasOwn(visit.body,"people"));assert.ok(!Object.hasOwn(visit.body,"blockedSlots"));assert.deepEqual(visit.body.mine,saved);
    if(kind==="series")assert.ok(!visit.body.result?.coverage);
    const legacy=await source.send(path,"GET",undefined,undefined,200,{modern:false});assert.equal(legacy.body.isOwner,true);assert.equal(legacy.headers.get("x-rl-account"),null);
    await target.send(path,"GET",undefined,"visitor");
    const ticket=(await source.send(path+"/response-transfer","POST",{responseId:saved.id},"visitor")).body;
    await target.send(path+"/response-claim","POST",{code:ticket.code,responseId:saved.id},"visitor");
    assert.equal((await source.send(path,"GET",undefined,"visitor")).body.mine,null);
    assert.deepEqual((await target.send(path,"GET",undefined,"visitor")).body.mine,saved);
    const main=(await host.send(path,"GET",undefined,hID)).body[kind];assert.equal(main.responseCount,1);
    if(kind==="poll")await host.send(path+"/finalize","POST",{slotId:main.slots[0].id,candidateRevision:1},hID);
    else await host.send(path+"/finalize","POST",{slotIds:main.slots.slice(0,2).map(s=>s.id),candidateRevision:1,revision:main.revision},hID);
    const calendar=await target.send(path+"/calendar.ics","GET",undefined,"visitor");tag(calendar,"none");assert.ok(calendar.body.includes("BEGIN:VCALENDAR"));
    await login(source,"respondent-a");
    assert.equal((await me(target)).id,bID);
  }
});

test("booking guest capabilities stay guest-scoped even in the host's browser; legacy wrong keys cannot bypass verification",async t=>{
  const {client,register}=harness(t),host=client(),guest=client(),hID=(await register(host,"booking-host")).id,base=day();
  await host.send("/api/availability","PUT",{timezone:"UTC",version:0,
    weekly:Array.from({length:7},()=>[["08:00","20:00"]]),exceptions:[]},hID);
  const type=(await host.send("/api/appointment-types","POST",typeBody,hID,201)).body.type;
  const publicPath="/api/book/"+type.id,key="9".repeat(64),wrong="8".repeat(64);
  bindingError(await host.send(publicPath,"GET",undefined,hID,403),"account_context_required");
  tag(await host.send(publicPath,"GET",undefined,"visitor"),"none");
  const reserved=await guest.send(publicPath,"POST",{start:stamp(base,12),name:"Synthetic guest",contact:"guest@example.invalid",note:"Fixture",key},"visitor",201);
  tag(reserved,"none");
  const b=reserved.body.booking,path="/api/bookings/"+b.id;
  tag(await host.send(publicPath+"/receipt","POST",{key},"visitor"),"none");
  await guest.send(path+"/access","POST",{key:wrong},"visitor",404);
  await host.send(path+"/access","POST",{key:wrong},"visitor",404);
  await host.send(path+"/access","POST",{key:wrong},undefined,404,{modern:false});
  tag(await host.send(path+"/access","POST",{key},"visitor"),"none");
  assert.equal((await host.send(path+"/access","POST",{key},undefined,200,{modern:false})).body.booking.id,b.id);
  bindingError(await host.send(path+"/access","POST",{key},hID,403),"account_context_required");
  bindingError(await host.send(path+"/access","POST",{},"visitor",403),"account_context_required");
  tag(await host.send(path+"/access","POST",{},hID),hID);
  assert.equal((await host.send(path+"/access","POST",{},undefined,200,{modern:false})).body.booking.id,b.id);
  tag(await host.send(path+"/calendar.ics","GET",undefined,hID),hID);
  tag(await host.send(path+"/calendar.ics","POST",{key},"visitor"),"none");
  bindingError(await host.send(path+"/calendar.ics","GET",undefined,"visitor",403),"account_context_required");
  await host.send(path+"/cancel","POST",{key},"visitor");
  await host.send(path+"/guest","DELETE",{},hID);
  await host.send(path+"/access","POST",{key},"visitor",410);
  await host.send(path+"/access","POST",{key},undefined,410,{modern:false});
  tag(await host.send(path,"GET",undefined,hID),hID);
});

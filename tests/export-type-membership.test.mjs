import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,createHash} from "node:crypto";
import {createServer,request as httpRequest} from "node:http";
import {Readable,pipeline} from "node:stream";
import {once} from "node:events";
import {openDatabase} from "../server/database.mjs";
import {createWorker} from "../src/worker.mjs";
import {createTypeExportIndex} from "../src/account.mjs";

const origin="https://export.example.invalid",password="Sample Export Scheduling Phrase 8301!";
const day=new Date(Date.now()+4*86400000);day.setUTCHours(9,0,0,0);
const start=h=>new Date(day.getTime()+h*3600000).toISOString();
const hex=n=>n.toString(16).padStart(32,"0");
const history="2025-06-01T00:00:00Z",historyStart=Date.parse(history);
function fixture(t){
  const db=openDatabase(),app=createWorker(async()=>null);
  t.after(()=>db.close());
  let network=1;
  function client(){
    const jar=new Map(),ip="192.0.2."+network++;
    let account=null;
    const headers=(bodyOrigin=origin)=>({origin:bodyOrigin,"content-type":"application/json",cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),
      ...(account?{"X-RL-Context":"1","X-RL-Expected-Account":account}:{})});
    return {
      headers,setAccount:id=>{account=id;},
      async response(path,method="GET",body,expected=200,database=db){
        const response=await app.fetch(new Request(origin+path,{method,headers:headers(),...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:database,CLIENT_IP:ip});
        if(response.status!==expected)assert.fail(method+" "+path+" "+response.status+" "+await response.text());
        for(const value of response.headers.getSetCookie()){
          const pair=value.split(";")[0],i=pair.indexOf("=");jar.set(pair.slice(0,i),pair.slice(i+1));
        }
        return response;
      },
      async json(...args){return (await this.response(...args)).json();},
    };
  }
  async function register(c,label){
    const {user}=await c.json("/api/auth/register","POST",{name:label,email:label+"@example.invalid",password},201);
    c.setAccount(user.id);
    const schedule=(await c.json("/api/availability")).schedule;
    await c.json("/api/availability","PUT",{...schedule,timezone:"UTC",weekly:Array.from({length:7},()=>[["08:00","18:00"]]),exceptions:[]});
    return user;
  }
  return {db,app,client,register};
}
const type=async(c,title)=>(await c.json("/api/appointment-types","POST",{title,description:"",duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true},201)).type;
async function book(c,id,h,key=randomBytes(32).toString("hex")){
  const {booking}=await c.json("/api/book/"+id,"POST",{key,start:start(h),name:"Private guest",contact:"private-guest@example.invalid",note:"Private note"},201);
  return {booking,key};
}
function typeInsert(db,id,owner){
  return db.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at,active,archived) VALUES(?,?,?,30,30,0,0,0,30,0,?,0,1)")
    .bind(id,owner,"Past consultation",history);
}
function bookingInsert(db,id,kind,owner,key,start=historyStart){
  return db.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,guest_note,created_at) VALUES(?,?,?,?,'Past visit','UTC',?,?,?,?,'Private seeded guest','seeded@example.invalid','Private seeded note',?)")
    .bind(id,kind,owner,key,start,start+1800000,start,start+1800000,history);
}
async function insertGroups(db,rows){
  for(let i=0;i<rows.length;i+=50)await db.batch(rows.slice(i,i+50));
}
function readerState(response){
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let text="";
  return {
    reader,get text(){return text;},
    async part(){const c=await reader.read();assert.equal(c.done,false);const next=decoder.decode(c.value,{stream:true});text+=next;return next;},
    async finish(){
      for(;;){const c=await reader.read();if(c.done)break;text+=decoder.decode(c.value,{stream:true});}
      text+=decoder.decode();return JSON.parse(text);
    },
  };
}
function verifyExport(response,expectedTypes,expectedBookings){
  assert.deepEqual(Object.keys(response).slice(-2),["appointmentTypes","appointments"]);
  const types=response.appointmentTypes.map(x=>x.id),bookings=response.appointments.map(x=>x.id);
  assert.deepEqual(types,expectedTypes.slice().sort());
  assert.deepEqual(new Set(bookings),new Set(expectedBookings));
  assert.equal(bookings.length,expectedBookings.length);
  assert.ok(response.appointments.every(x=>types.includes(x.type_id)),"every booking references an emitted type");
  const raw=JSON.stringify(response);
  for(const secret of ["key_hash","Private guest","private-guest@example.invalid","Private note","Private seeded guest","seeded@example.invalid","Private seeded note"])
    assert.ok(!raw.includes(secret),secret);
}
const typeRead=sql=>/SELECT id,title,description,location,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,active,archived,created_at FROM appointment_types WHERE owner_id=\? AND id>\?/.test(sql);
const bookingRead=sql=>/FROM bookings WHERE type_id=\? AND owner_id=\?/.test(sql);
function observe(db,{onType,onBookingBatch}={}){
  const meta=new WeakMap(),types=[],rescans=[],bookings=[];
  function wrap(sql,s,args=[]){
    const w={...s,
      bind(...values){return wrap(sql,s.bind(...values),values);},
      async all(){
        const rows=await s.all();
        if(typeRead(sql)){types.push({args,count:rows.results.length});if(onType)await onType(types.length);}
        if(/SELECT id FROM appointment_types WHERE owner_id=\? AND id>\?/.test(sql))rescans.push(args);
        return rows;
      },
    };
    meta.set(w,{sql,args});
    return w;
  }
  const database={...db,prepare(sql){return wrap(sql,db.prepare(sql));},
    async batch(statements){
      const queries=statements.map(s=>meta.get(s));
      if(queries.some(q=>q&&bookingRead(q.sql))){
        assert.ok(queries.every(q=>bookingRead(q.sql)));
        assert.ok(queries.length<=8);
        bookings.push(queries);
        if(onBookingBatch)await onBookingBatch(bookings.length);
      }
      return db.batch(statements);
    },
  };
  return {database,types,rescans,bookings};
}

test("a new type created after the type list was streamed cannot introduce an orphan booking", async t=>{
  const {db,client,register}=fixture(t),owner=client(),guest=client(),other=client();
  const user=await register(owner,"Mina"),outside=await register(other,"Other");
  const a=await type(owner,"Morning meeting"),first=await book(guest,a.id,0);
  const x=await type(other,"Outside consultation"),foreign=await book(guest,x.id,1);
  const watch=observe(db);
  const response=await owner.response("/api/account/export","POST",{password},200,watch.database);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  const stream=readerState(response);await stream.part();await stream.part();
  assert.ok(stream.text.includes(a.id)&&!stream.text.includes('],"appointments":['));
  const b=await type(owner,"Afternoon meeting"),second=await book(guest,b.id,2);
  const newForEmittedType=await book(guest,a.id,4);
  const data=await stream.finish();
  verifyExport(data,[a.id],[first.booking.id,newForEmittedType.booking.id]);
  assert.equal(watch.types.length,1);assert.deepEqual(watch.rescans,[]);
  assert.ok(watch.bookings.flat().every(q=>q.args[0]===a.id&&q.args[1]===user.id&&q.args.at(-1)===128));
  assert.ok(!JSON.stringify(data).includes(foreign.booking.id));assert.ok(!JSON.stringify(data).includes(outside.id));
  verifyExport(await owner.json("/api/account/export","POST",{password}),[a.id,b.id],[first.booking.id,second.booking.id,newForEmittedType.booking.id]);
});

test("multiple emitted type pages, archived links and dense reservation batches retain their precise membership and stable cursors",async t=>{
  const {db,client,register}=fixture(t),owner=client(),guest=client(),other=client();
  const user=await register(owner,"Lina"),outside=await register(other,"Separate");
  const a=await type(owner,"Original appointment"),original=await book(guest,a.id,0);
  const foreignType=await type(other,"Other booking"),foreign=await book(guest,foreignType.id,0);
  const archived=Array.from({length:260},(_,i)=>hex(i+1)),legacy="旧链接/\u0000|é";
  await insertGroups(db,[...archived,legacy].map(id=>typeInsert(db,id,user.id)));
  const seeded=[];let n=10000;const rows=[];
  // Nine types each need two pages; the first group uses all eight slots.
  for(const id of archived.slice(0,9)){
    for(let i=0;i<130;i++){
      const bookingId=hex(n++);seeded.push(bookingId);
      rows.push(bookingInsert(db,bookingId,id,user.id,hex(i),historyStart+i*3600000));
    }
  }
  const legacyBooking=hex(n++),lastArchivedBooking=hex(n++);
  seeded.push(legacyBooking,lastArchivedBooking);
  rows.push(bookingInsert(db,legacyBooking,legacy,user.id,"legacy-private-key"),bookingInsert(db,lastArchivedBooking,archived.at(-1),user.id,"last-private-key"));
  // A malformed imported owner/type combination must still obey owner scope.
  const mismatch=hex(n++);rows.push(bookingInsert(db,mismatch,archived[0],outside.id,"foreign-key"));
  await insertGroups(db,rows);

  const watch=observe(db);
  const stream=readerState(await owner.response("/api/account/export","POST",{password},200,watch.database));
  await stream.part();await stream.part();
  // New type still eligible for a later first-phase page may be included.
  const c=await type(owner,"New type while reading"),during=await book(guest,c.id,2);
  assert.ok(c.id>archived[127]);
  await stream.part();await stream.part();
  assert.ok(!stream.text.includes('],"appointments":['));
  assert.ok(stream.text.includes(a.id)&&stream.text.includes(c.id));
  // This new type was not emitted by any type page.
  const b=await type(owner,"New type after type list"),later=await book(guest,b.id,3);
  await owner.json("/api/appointment-types/"+a.id,"DELETE",{});
  await guest.json("/api/bookings/"+original.booking.id+"/cancel","POST",{key:original.key});
  // Consume the appointments prefix and one real bookings page before a
  // subsequent actual guest reschedule; its identity and keyset remain stable.
  assert.equal(await stream.part(),'],"appointments":[');
  await stream.part();
  const changed=await guest.json("/api/bookings/"+during.booking.id+"/reschedule","POST",{key:during.key,start:start(5),sequence:0});
  assert.equal(changed.booking.sequence,1);
  const data=await stream.finish();
  verifyExport(data,[...archived,legacy,a.id,c.id],[...seeded,original.booking.id,during.booking.id]);
  assert.equal(data.appointmentTypes.find(x=>x.id===a.id).archived,0,"metadata already emitted stays as read");
  assert.equal(data.appointments.find(x=>x.id===original.booking.id).status,"cancelled");
  assert.equal(data.appointments.find(x=>x.id===during.booking.id).sequence,1);
  assert.equal(data.appointments.find(x=>x.id===during.booking.id).start_ms,Date.parse(start(5)));
  assert.ok(!data.appointments.some(x=>x.id===mismatch||x.id===foreign.booking.id||x.id===later.booking.id));
  assert.deepEqual(watch.types.map(x=>x.count),[128,128,7]);
  assert.deepEqual(watch.rescans,[]);
  const queries=watch.bookings.flat();
  assert.ok(watch.bookings.some(batch=>batch.length===8&&batch.every(q=>q.args.length===4)),"eight real continuation pages");
  assert.ok(queries.every(q=>q.args[1]===user.id&&q.args.at(-1)===128&&data.appointmentTypes.some(x=>x.id===q.args[0])));
  assert.ok(queries.some(q=>q.args[0]===legacy));

  const fresh=await owner.json("/api/account/export","POST",{password});
  verifyExport(fresh,[...archived,legacy,a.id,b.id,c.id],[...seeded,original.booking.id,during.booking.id,later.booking.id]);
  assert.equal(fresh.appointmentTypes.find(x=>x.id===a.id).archived,1);
});

test("real reservations added while a keyset page is pending retain the existing cursor semantics",async t=>{
  const {db,client,register}=fixture(t),owner=client(),guest=client();
  const user=await register(owner,"Cursor");
  const typ=await type(owner,"Consultation");
  const seeded=Array.from({length:130},(_,i)=>hex(8000+i));
  const historyKeys=Array.from({length:130},(_,i)=>"8"+i.toString(16).padStart(63,"0"));
  await insertGroups(db,seeded.map((id,i)=>bookingInsert(db,id,typ.id,user.id,historyKeys[i],historyStart+i*3600000)));
  function keyInRange(predicate){
    for(let i=1;i<=256;i++){
      const key=i.toString(16).padStart(64,"0"),
        digest=createHash("sha256").update("rendeloom:booking-key:v1:"+key).digest("hex");
      if(predicate(digest))return key;
    }
    throw Error("No fixture receipt key in the requested range");
  }
  const beforeKey=keyInRange(x=>x<historyKeys[127]),afterKey=keyInRange(x=>x>historyKeys[129]);
  let release,arrive;
  const gate=new Promise(resolve=>release=resolve),entered=new Promise(resolve=>arrive=resolve);
  const watch=observe(db,{onBookingBatch:async n=>{if(n===2){arrive();await gate;}}});
  const stream=readerState(await owner.response("/api/account/export","POST",{password},200,watch.database));
  await stream.part();await stream.part();assert.equal(await stream.part(),'],"appointments":[');
  await stream.part();await entered;
  const before=await book(guest,typ.id,0,beforeKey),after=await book(guest,typ.id,2,afterKey);
  release();
  const data=await stream.finish();
  verifyExport(data,[typ.id],[...seeded,after.booking.id]);
  assert.deepEqual(watch.bookings[1][0].args,[typ.id,user.id,historyKeys[127],128]);
  verifyExport(await owner.json("/api/account/export","POST",{password}),[typ.id],[...seeded,before.booking.id,after.booking.id]);
});

test("deleting an account while its export is paused does not leak another account or invent orphan records",async t=>{
  const {db,client,register}=fixture(t),owner=client(),guest=client(),other=client();
  const mine=await register(owner,"Deletable");await register(other,"Remaining");
  const a=await type(owner,"Old appointment"),first=await book(guest,a.id,0);
  const o=await type(other,"Other appointment"),otherBooking=await book(guest,o.id,0);
  const stream=readerState(await owner.response("/api/account/export","POST",{password}));
  await stream.part();await stream.part();assert.ok(!stream.text.includes('],"appointments":['));
  await owner.json("/api/auth/account","DELETE",{password});
  const data=await stream.finish();verifyExport(data,[a.id],[]);
  // The previously read header may legitimately retain this account's own
  // booking notification. Its appointment rows have been deleted; another
  // account's booking must never appear anywhere in the document.
  assert.ok(!data.appointments.some(x=>x.id===first.booking.id));
  assert.ok(!JSON.stringify(data).includes(otherBooking.booking.id));
  assert.equal((await owner.json("/api/account/export","POST",{password},409)).code,"account_context_changed");
  owner.setAccount(null);
  await owner.response("/api/account/export","POST",{password},401);
  verifyExport(await other.json("/api/account/export","POST",{password}),[o.id],[otherBooking.booking.id]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM appointment_types WHERE owner_id=?").bind(mine.id).first("n"),0);
});

test("type identity index preserves all bytes and fails explicitly at its bounded storage limit",()=>{
  const first=[hex(1),hex(2)],fallback=["旧/é","\u0000|\uD800",hex(3)];
  const index=createTypeExportIndex(384+2*16+384+new TextEncoder().encode(JSON.stringify(fallback)).length);
  index.append(first);index.append(fallback);
  assert.throws(()=>index.append([hex(1)]),/capacity/);
  assert.deepEqual([...index.takePages()],[first,fallback]);
  assert.throws(()=>createTypeExportIndex(384+16-1).append([hex(1)]),/capacity/);
  assert.throws(()=>createTypeExportIndex(384+6).append(["界界"]),/capacity/);
  assert.throws(()=>index.append([null]),/identity/);
  // Draining releases retained index budget.
  index.append(first);assert.deepEqual([...index.takePages()],[first]);
  index.clear();

  const long=createTypeExportIndex();
  const pages=Math.floor(8*1024*1024/(384+128*16)),count=pages*128;
  for(let i=0;i<pages;i++)long.append(Array.from({length:128},(_,j)=>hex(i*128+j)));
  assert.throws(()=>long.append(Array.from({length:128},(_,i)=>hex(count+i))),/capacity/);
  const tail=Math.floor((8*1024*1024-pages*(384+128*16)-384)/16);
  long.append(Array.from({length:tail},(_,i)=>hex(count+i)));
  assert.throws(()=>long.append([hex(count+tail)]),/capacity/);
  let seen=0;
  for(const ids of long.takePages())for(const id of ids)assert.equal(id,hex(seen++));
  assert.equal(seen,count+tail);
});

test("the actual export stream rejects an index overflow and a failed booking page instead of producing partial JSON",async t=>{
  const {db,client,register}=fixture(t),owner=client(),guest=client();
  const user=await register(owner,"Overflow");
  // Imported TEXT identities are not normally generated by the application.
  // These five large rows exercise the real index budget via SQLite, rather
  // than lowering the production budget for the test.
  await insertGroups(db,Array.from({length:128},(_,i)=>typeInsert(db,hex(i+1),user.id)));
  for(let i=0;i<5;i++)await typeInsert(db,"legacy-"+i+"x".repeat(1800000),user.id).run();
  const over=readerState(await owner.response("/api/account/export","POST",{password}));
  await over.part();await over.part();
  assert.ok(over.text.includes(hex(128))&&!over.text.includes('],"appointments":['));
  await assert.rejects(over.finish(),/export index capacity/);
  await db.prepare("DELETE FROM appointment_types WHERE owner_id=?").bind(user.id).run();
  const a=await type(owner,"Normal appointment"),first=await book(guest,a.id,0);
  const watch=observe(db,{onBookingBatch(){throw Error("Simulated booking storage failure");}});
  const broken=await owner.response("/api/account/export","POST",{password},200,watch.database);
  await assert.rejects(broken.json(),/booking storage failure/);assert.equal(watch.bookings.length,1);
  verifyExport(await owner.json("/api/account/export","POST",{password}),[a.id],[first.booking.id]);
});

test("cancelling a consumer while a real type page is held ends the export without further booking reads",async t=>{
  const {db,client,register}=fixture(t),owner=client();
  const user=await register(owner,"Aborted");
  await insertGroups(db,Array.from({length:129},(_,i)=>typeInsert(db,hex(i+1),user.id)));
  let release,arrive;
  const entered=new Promise(resolve=>arrive=resolve),gate=new Promise(resolve=>release=resolve);
  const watch=observe(db,{onType:async n=>{if(n===2){arrive();await gate;}}});
  const stream=readerState(await owner.response("/api/account/export","POST",{password},200,watch.database));
  await stream.part();await stream.part();await entered;
  const cancelled=stream.reader.cancel();
  release();await cancelled;await new Promise(resolve=>setImmediate(resolve));
  assert.equal(watch.types.length,2);assert.equal(watch.bookings.length,0);
  assert.equal((await owner.json("/api/account/export","POST",{password})).appointmentTypes.length,129);
});

test("disconnecting a real HTTP response socket cancels the in-flight export stream", {timeout:15000}, async t=>{
  const {db,app}=fixture(t);
  let release,arrive,pipelineDone,socketClosed;
  const gate=new Promise(resolve=>release=resolve),entered=new Promise(resolve=>arrive=resolve),completed=new Promise(resolve=>pipelineDone=resolve),
    serverClosed=new Promise(resolve=>socketClosed=resolve);
  const watch=observe(db,{onType:async n=>{if(n===1){arrive();await gate;}}});
  // Use the same Node Web-stream pipeline as the self-hosted service, actual
  // Worker responses and SQLite reads, with a controlled delayed page.
  const server=createServer(async (request,response)=>{
    if(request.url==="/api/account/export")response.once("close",socketClosed);
    const base="http://127.0.0.1:"+server.address().port;
    try {
      const headers=new Headers(request.headers),opts={method:request.method,headers};
      if(request.method!=="GET"){opts.body=Readable.toWeb(request);opts.duplex="half";}
      const result=await app.fetch(new Request(base+request.url,opts),{DB:watch.database,CLIENT_IP:"192.0.2.77"});
      for(const [key,value] of result.headers)response.setHeader(key,value);
      response.statusCode=result.status;
      if(result.body)pipeline(Readable.fromWeb(result.body),response,error=>{
        if(request.url==="/api/account/export")pipelineDone(error);
      });
      else response.end();
    } catch(error){response.destroy(error);if(request.url==="/api/account/export")pipelineDone(error);}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  t.after(async()=>{release();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const base="http://127.0.0.1:"+server.address().port;
  const registration=await fetch(base+"/api/auth/register",{method:"POST",headers:{origin:base,"content-type":"application/json"},
    body:JSON.stringify({name:"Socket example",email:"socket@example.invalid",password})});
  assert.equal(registration.status,201);
  const {user}=await registration.json();
  const cookie=registration.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ");
  assert.match(cookie,/^rl_session=/,"HTTP service has its actual local session");
  await insertGroups(db,Array.from({length:129},(_,i)=>typeInsert(db,hex(i+1),user.id)));
  const headers={origin:base,"content-type":"application/json",cookie,"X-RL-Context":"1","X-RL-Expected-Account":user.id};
  const body=JSON.stringify({password});
  let clientResponse,received,failed;
  const firstChunk=new Promise((resolve,reject)=>{received=resolve;failed=reject;});
  const req=httpRequest(base+"/api/account/export",{method:"POST",headers:{...headers,"content-length":Buffer.byteLength(body)}},res=>{
    clientResponse=res;
    if(res.statusCode!==200){failed(new Error("Unexpected export response "+res.statusCode));res.resume();return;}
    res.on("error",()=>{});
    res.once("data",chunk=>received(chunk));
  });
  req.on("error",error=>failed(error));req.end(body);
  // A real client receives bytes and the database has a real held type page.
  const [chunk]=await Promise.all([firstChunk,entered]);
  assert.match(chunk.toString(),/"appointmentTypes":\[/);
  const closed=new Promise(resolve=>clientResponse.once("close",resolve));
  clientResponse.destroy();await closed;
  // The client-side close may precede TCP close delivery to the server.
  // Keep the database page held until the server observes the disconnect.
  await serverClosed;
  release();assert.ok(await completed,"pipeline observed a premature close");
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(watch.types.length,1);assert.equal(watch.bookings.length,0);
  const retry=await fetch(base+"/api/account/export",{method:"POST",headers,body});
  assert.equal(retry.status,200);assert.equal((await retry.json()).appointmentTypes.length,129);
});

import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { openDatabase } from "../server/database.mjs";
import { createWorker } from "../src/worker.mjs";

const origin="https://schedule.test", key=()=>randomBytes(32).toString("hex");
const day=()=>new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const utc=(date,hour)=>date+"T"+String(hour).padStart(2,"0")+":00:00.000Z";
function setup(t){
  const db=openDatabase(":memory:"),worker=createWorker(async()=>null);
  t.after(()=>db.close());
  let ip=41;
  function client(){
    const addr="198.51.100."+ip++,jar=new Map();
    return async function request(path,method="GET",body,expected=undefined,allowed=[200,201]){
      const r=await worker.fetch(new Request(origin+path,{
        method,headers:{origin,"content-type":"application/json",
          cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),
          ...(expected===undefined?{}:{"X-RL-Context":"1","X-RL-Expected-Account":expected})},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),
      }),{DB:db,CLIENT_IP:addr},{});
      for(const c of r.headers.getSetCookie()){
        const pair=c.split(";")[0],i=pair.indexOf("=");jar.set(pair.slice(0,i),pair.slice(i+1));
      }
      const data=await r.json();
      assert.ok(allowed.includes(r.status),[path,method,r.status,JSON.stringify(data).slice(0,180)].join(" "));
      assert.equal(r.headers.get("cache-control"),"no-store");
      return {status:r.status,data,header:r.headers.get("X-RL-Account")};
    };
  }
  return {db,client};
}
async function hostType(host,n){
  const user=(await host("/api/auth/register","POST",{name:"Schedule keeper",email:"keeper"+n+"@example.test",password:"Garden dates 42! Reader"})).data.user;
  const schedule=(await host("/api/availability")).data.schedule;
  await host("/api/availability","PUT",{timezone:"UTC",weekly:Array.from({length:7},()=>[["08:00","18:00"]]),exceptions:[],version:schedule.version},user.id);
  const type=(await host("/api/appointment-types","POST",{title:"Reading appointment",duration:30,step:30,bufferBefore:0,bufferAfter:0,minNotice:0,horizonDays:30,dailyLimit:0,active:true},user.id)).data.type;
  return {id:user.id,type:type.id};
}
async function reserve(guest,type,date,hour,name,contact,note=""){
  const credential=key();
  const result=await guest("/api/book/"+type,"POST",{start:utc(date,hour),name,contact,note,key:credential},"visitor",[201]);
  return {booking:result.data.booking,credential};
}
async function matches(host,owner,search,query="view=all"){
  const body={guestSearch:search};
  const list=await host("/api/bookings?"+query,"POST",body,owner);
  const report=await host("/api/bookings/report?"+query,"POST",body,owner);
  assert.equal(list.header,owner);assert.equal(report.header,owner);
  assert.equal(list.data.bookings.length,report.data.totals.total);
  assert.equal(report.data.groups.reduce((n,g)=>n+g.total,0),report.data.totals.total);
  return {ids:list.data.bookings.map(b=>b.id).sort(),report:report.data};
}

test("guest-name and contact searches match canonically equivalent input while preserving literal and account-scoped results",async t=>{
  const {client}=setup(t),owner=client(),other=client(),guest=client(),anonymous=client();
  const a=await hostType(owner,1),b=await hostType(other,2),date=day();
  const name="E\u0301lodie A\u030Asa Straße I\u0307pek Σοφία 한글 José";
  const contact="contact+55%_desk*?[]'🙂@example.invalid";
  const first=await reserve(guest,a.type,date,9,name,contact,"Private-note-only");
  const second=await reserve(guest,a.type,date,10,"Ipek σς ordinary 访客 ẞ","contact+550deskXY@example.invalid");
  assert.equal(first.booking.name,name.normalize("NFC"));
  assert.equal(first.booking.contact,contact);
  const one=first.booking.id,two=second.booking.id;
  const cases=[
    // Canonical decomposition from keyboards, imported contacts and pasted text.
    ["E\u0301lodie",one],["A\u030Asa",one],["I\u0307pek",one],
    ["Σοφι\u0301α",one],["한글".normalize("NFD"),one],["Jose\u0301",one],
    ["E\u0301lodie　55%_desk",one],
    // Existing literal substring and SQLite lower() semantics.
    ["Élodie",one],["ÉLODIE",one],["Åsa",one],["Straße",one],
    ["ẞ",two],["ß",one],["İpek",one],["ipek",two],["Ipek",two],
    ["Σοφία",one],["σ",two],["ς",two],["한글",one],["José",one],
    ["55%_desk",one],["%",one],["_",one],["*?[]'",one],["🙂",one],["访客",two],
    ["Élodie　55%_desk",one],
    ["élodie",null],["åsa",null],["STRASSE",null],["STRAẞE",null],["SS",null],
    ["ıpek",null],["σοφία",null],["Jose",null],["55%_missing",null],
    ["Élodie  missing",null],["Private-note-only",null],
  ];
  const actual=[];
  for(const [search,id] of cases){
    const result=await matches(owner,a.id,search);
    assert.ok(!JSON.stringify(result.report).includes(first.booking.name));
    for(const privateValue of [contact,second.booking.name,"Private-note-only"])
      assert.ok(!JSON.stringify(result.report).includes(privateValue));
    actual.push([search,result.ids]);
  }
  assert.deepEqual(actual,cases.map(([search,id])=>[search,id?[id]:[]]));
  // The same normalized word in different accounts never crosses scope.
  assert.deepEqual((await matches(other,b.id,"E\u0301lodie")).ids,[]);
  const otherBooking=await reserve(guest,b.type,date,9,"Élodie","other-only@example.invalid");
  assert.deepEqual((await matches(other,b.id,"E\u0301lodie")).ids,[otherBooking.booking.id]);
  assert.deepEqual((await matches(owner,a.id,"E\u0301lodie")).ids,[one]);
  assert.deepEqual((await matches(owner,a.id,"E\u0301lodie","view=all&typeId="+b.type)).ids,[]);
  const search="E\u0301lodie　Élodie\t55%_desk";
  assert.deepEqual((await matches(owner,a.id,search,"view=all&typeId="+a.type)).ids,[one]);
  for(const path of ["/api/bookings?view=all","/api/bookings/report?view=all"]){
    await anonymous(path,"POST",{guestSearch:search},undefined,[401]);
    await owner(path,"POST",{guestSearch:search},b.id,[409]);
    await owner(path,"POST",{guestSearch:search},"visitor",[403]);
    await owner(path,"POST",{guestSearch:search,extra:true},a.id,[400]);
  }
  // Cancelled history remains searchable until the owner erases guest details.
  await guest("/api/bookings/"+one+"/cancel","POST",{key:first.credential},"visitor");
  assert.deepEqual((await matches(owner,a.id,"E\u0301lodie","view=cancelled")).ids,[one]);
  await owner("/api/bookings/"+one+"/guest","DELETE",undefined,a.id);
  assert.deepEqual((await matches(owner,a.id,"E\u0301lodie","view=all")).ids,[]);
});

test("guest search preserves raw request validation across NFC growth and compression",async t=>{
  const {client}=setup(t),owner=client(),guest=client(),a=await hostType(owner,3),date=day();
  const expanding="\u0344".repeat(60),compressing="e\u0301".repeat(64);
  assert.equal(expanding.normalize("NFC").length,120);
  assert.equal(compressing.length,128);assert.equal(compressing.normalize("NFC").length,64);
  const x=await reserve(guest,a.type,date,9,"Canonical boundary",expanding);
  const y=await reserve(guest,a.type,date,10,"Composed boundary",compressing.normalize("NFC"));
  assert.equal(x.booking.contact,expanding.normalize("NFC"));
  for(const term of [expanding,expanding.normalize("NFC")])
    assert.deepEqual((await matches(owner,a.id,term)).ids,[x.booking.id]);
  for(const term of [compressing,compressing.normalize("NFC")])
    assert.deepEqual((await matches(owner,a.id,term)).ids,[y.booking.id]);
  const expandedAtLimit="\u0344".repeat(128);
  assert.equal(expandedAtLimit.normalize("NFC").length,256);
  assert.deepEqual((await matches(owner,a.id,expandedAtLimit)).ids,[]);
  assert.deepEqual((await matches(owner,a.id,"x".repeat(128))).ids,[]);
  for(const term of [""," 　 ","x".repeat(129),"e\u0301".repeat(65),"\u0344".repeat(129),7]){
    for(const path of ["/api/bookings?view=all","/api/bookings/report?view=all"])
      await owner(path,"POST",{guestSearch:term},a.id,[400]);
  }
});

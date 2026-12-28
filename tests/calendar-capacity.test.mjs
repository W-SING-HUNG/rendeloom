import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {auth} from '../src/auth.mjs';
import {personalCalendar} from '../src/personal-calendar.mjs';

test('a full 5,000-item calendar returns every event; 5,001 fails explicitly for JSON and ICS',async t=>{
 const DB=openDatabase(':memory:'),env={DB},origin='https://calendar-capacity.example.invalid';
 t.after(()=>DB.close());
 const request=(path,method='GET',data)=>new Request(origin+path,{method,headers:{origin,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
 const registration=await auth(request('/api/auth/register','POST',{name:'Calendar test',email:'capacity@example.invalid',password:'Calendar capacity fixture 2030!'}),env,{user:null});
 const user=(await registration.json()).user;
 await DB.prepare("INSERT INTO appointment_types(id,owner_id,title,duration,step,buffer_before,buffer_after,min_notice,horizon_days,daily_limit,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind('capacity-type',user.id,'预约',5,5,0,0,0,180,0,'2030-01-01T00:00:00.000Z').run();
 const first=Date.parse('2030-03-01T08:00:00Z');
 const make=i=>{
   const start=first+i*300000;
   return DB.prepare("INSERT INTO bookings(id,type_id,owner_id,key_hash,title,timezone,start_ms,end_ms,busy_start,busy_end,guest_name,guest_contact,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind('record-'+i,'capacity-type',user.id,'fixture-'+i,'确认日程 '+i+'：'+'中文长标题'.repeat(9),'America/New_York',start,start+300000,start,start+300000,'Synthetic','guest@example.invalid','2030-01-01T00:00:00.000Z');
 };
 // Large synthetic dataset is loaded only into this isolated test database.
 for(let i=0;i<5000;i+=50)await DB.batch(Array.from({length:50},(_,j)=>make(i+j)));
 const path='/api/calendar?from=2030-03-01&to=2030-05-02&timezone=America%2FNew_York',
       icsPath=path.replace('/api/calendar?','/api/calendar.ics?');
 const r=await personalCalendar(request(path),env,{user});assert.equal(r.status,200);
 const result=await r.json();assert.equal(result.events.length,5000);assert.equal(new Set(result.events.map(x=>x.id)).size,5000);
 assert.ok(!JSON.stringify(result).includes('guest@example.invalid'));
 const file=await personalCalendar(request(icsPath),env,{user});assert.equal(file.status,200);
 const text=await file.text();assert.equal((text.match(/BEGIN:VEVENT/g)||[]).length,5000);assert.equal((text.match(/END:VEVENT/g)||[]).length,5000);
 assert.ok(text.split('\r\n').every(x=>Buffer.byteLength(x,'utf8')<=75));
 const ids=text.replace(/\r\n[ \t]/g,'').match(/^UID:.+$/gm);assert.equal(new Set(ids).size,5000);
 await make(5000).run();
 for(const url of [path,icsPath]){
   await assert.rejects(()=>personalCalendar(request(url),env,{user}),e=>e.status===413&&e.code==='range_capacity');
 }
});

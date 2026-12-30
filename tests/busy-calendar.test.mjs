import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCalendar} from '../public/busy-calendar.js';
const cal=(...v)=>['BEGIN:VCALENDAR','VERSION:2.0',...v,'END:VCALENDAR'].join('\r\n');
const evt=(...v)=>['BEGIN:VEVENT',...v,'END:VEVENT'].join('\r\n');
const compare=(data,times,tz='UTC',duration=30)=>compareCalendar(data,{slots:times.map((start,id)=>({id,start})),duration,timezone:tz});
const values=(...args)=>compare(...args).slots.map(s=>s.status);
test('一次事件、透明事件、端点相邻与敏感标题',()=>{
 const calendar=cal(evt('UID:a','SUMMARY:private detail','DTSTART:20270310T100000Z','DTEND:20270310T103000Z'),evt('UID:b','TRANSP:TRANSPARENT','DTSTART:20270310T103000Z','DTEND:20270310T140000Z'));
 assert.deepEqual(values(calendar,['2027-03-10T09:30Z','2027-03-10T09:45Z','2027-03-10T10:30Z']),['clear','busy','clear']);
 assert.ok(!JSON.stringify(compare(calendar,['2027-03-10T10:00Z'])).includes('private detail'));
});
test('全日安排使用非整点时区，DTEND 是独占的日期边界',()=>{
 const c=cal(evt('DTSTART;VALUE=DATE:20270310','DTEND;VALUE=DATE:20270311'));
 assert.deepEqual(values(c,['2027-03-09T18:15Z','2027-03-09T17:45Z','2027-03-10T18:15Z'],'Asia/Kathmandu'),['busy','clear','clear']);
});
test('欧洲夏令时后的每周重复、倒数与例外',()=>{
 const c=cal(evt('UID:a','DTSTART;TZID=Europe/Berlin:20270322T090000','DTEND;TZID=Europe/Berlin:20270322T100000','RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO,WE','EXDATE;TZID=Europe/Berlin:20270324T090000'));
 assert.deepEqual(values(c,['2027-03-22T08:00Z','2027-03-24T08:00Z','2027-03-29T07:00Z','2027-03-29T08:00Z','2027-03-31T07:00Z','2027-04-05T07:00Z']),['busy','clear','busy','clear','busy','clear']);
});
test('按日带间隔与 BYDAY COUNT，跨度按实际候选计算',()=>{
 const c=cal(evt('DTSTART:20270301T090000Z','DURATION:PT1H','RRULE:FREQ=DAILY;COUNT=3;INTERVAL=2;BYDAY=MO,WE,FR'));
 assert.deepEqual(values(c,['2027-03-01T09:00Z','2027-03-03T09:00Z','2027-03-05T09:00Z','2027-03-15T09:00Z','2080-03-16T09:00Z']),['busy','busy','busy','clear','clear']);
});
test('每两周、星期日为一周起点、UTC 截止、改期与取消',()=>{
 const c=cal(evt('UID:x','DTSTART:20270303T090000Z','DURATION:PT1H','RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO,WE;UNTIL=20270318T090000Z'),
 evt('UID:x','RECURRENCE-ID:20270315T090000Z','DTSTART:20270315T120000Z','DURATION:PT1H'),
 evt('UID:x','RECURRENCE-ID:20270317T090000Z','STATUS:CANCELLED'));
 assert.deepEqual(values(c,['2027-03-03T09:00Z','2027-03-08T09:00Z','2027-03-15T09:00Z','2027-03-15T12:00Z','2027-03-17T09:00Z','2027-03-29T09:00Z']),['busy','clear','clear','busy','clear','clear']);
});
test('忙闲导出和自定义 RDATE、折行与日历时区',()=>{
 const c=cal('X-WR-TIMEZONE:Asia/Shanghai',evt('UID:x','DTSTART:20270301T090000','DURATION:PT30M','RDATE:20270302T090000,',' 20270303T090000'),
 ['BEGIN:VFREEBUSY','FREEBUSY;FBTYPE=FREE:20270304T010000Z/20270304T020000Z','FREEBUSY:20270305T010000Z/PT30M','END:VFREEBUSY'].join('\r\n'));
 assert.deepEqual(values(c,['2027-03-01T01:00Z','2027-03-03T01:00Z','2027-03-04T01:00Z','2027-03-05T01:00Z']),['busy','busy','clear','busy']);
});
test('不支持的循环、自定义时区和模糊本地时间不被当作可约',()=>{
 const c=cal(evt('DTSTART:20270301T090000Z','DURATION:PT1H','RRULE:FREQ=MONTHLY;BYWEEKNO=2'),evt('DTSTART;TZID=NonStandard/Paris:20270301T120000','DURATION:PT1H'));
 assert.deepEqual(values(c,['2027-03-01T09:00Z','2027-03-15T09:00Z']),['busy','unknown']);
 const d=cal(evt('DTSTART;TZID=Europe/Berlin:20271031T023000','DURATION:PT1H'));
 assert.deepEqual(values(d,['2027-10-31T01:00Z']),['unknown']);
});
test('无效容器和大文件拒绝，不执行日历内容',()=>{
 assert.throws(()=>compare('hello',[]));assert.throws(()=>compare('x'.repeat(1048577),[]));assert.throws(()=>compare('BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VCALENDAR',[]));
});
test('每周起点、投票窗口、抽样间隔与次数符合逐日展开结果',()=>{
 const DAY=864e5,week=['SU','MO','TU','WE','TH','FR','SA'];
 const iso=d=>new Date(d*DAY+9*3600000).toISOString(),compact=s=>s.replace(/[-:]/g,'').replace(/\.\d{3}/,'');
 for(const freq of ['DAILY','WEEKLY'])for(let wk=0;wk<7;wk++)for(let start=20995;start<21002;start++)for(const interval of [1,2])for(const count of [2,5,30]){
   const dow=new Date(start*DAY).getUTCDay(),allowed=[dow,(dow+2)%7,(dow+6)%7],rel=(dow-wk+7)%7;
   const rule='RRULE:FREQ='+freq+';COUNT='+count+';BYDAY='+allowed.map(d=>week[d]).join(',')+';INTERVAL='+interval+';WKST='+week[wk];
   const data=cal(evt('DTSTART:'+compact(iso(start)),'DURATION:PT30M',rule));
   let n=0;const want=Array.from({length:30},(_,i)=>{
     const match=(freq==='DAILY'?i%interval===0:Math.floor((i+rel)/7)%interval===0)&&allowed.includes((dow+i)%7)&&n<count;
     if(match)n++;return match?'busy':'clear';
   });
   assert.deepEqual(values(data,want.map((_,i)=>iso(start+i)),'UTC',5),want);
 }
});
test('每月倒数星期、每月 31 日、漏掉不存在日期及 COUNT',()=>{
 const c=cal(evt('DTSTART:20270129T090000Z','DURATION:PT1H','RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3'));
 assert.deepEqual(values(c,['2027-01-29T09:00Z','2027-02-26T09:00Z','2027-03-26T09:00Z','2027-04-30T09:00Z']),['busy','busy','busy','clear']);
 const d=cal(evt('DTSTART:20270131T090000Z','DURATION:PT1H','RRULE:FREQ=MONTHLY;COUNT=3'));
 assert.deepEqual(values(d,['2027-02-28T09:00Z','2027-03-31T09:00Z','2027-05-31T09:00Z','2027-07-31T09:00Z']),['clear','busy','busy','clear']);
});
test('最后一个工作日、首个星期二及每月倒数日',()=>{
 const c=cal(evt('DTSTART:20270129T090000Z','DURATION:PT1H','RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'),
 evt('DTSTART:20270105T090000Z','DURATION:PT1H','RRULE:FREQ=MONTHLY;BYDAY=1TU'),evt('DTSTART:20270131T090000Z','DURATION:PT1H','RRULE:FREQ=MONTHLY;BYMONTHDAY=-1'));
 assert.deepEqual(values(c,['2027-02-26T09:00Z','2027-02-28T09:00Z','2027-03-02T09:00Z','2027-03-31T09:00Z','2027-03-30T09:00Z']),['busy','busy','busy','busy','clear']);
});
test('每年全日生日跨闰年、指定月份的节日及年度截止',()=>{
 const c=cal(evt('DTSTART;VALUE=DATE:20240229','RRULE:FREQ=YEARLY;COUNT=2'),evt('DTSTART:20260510T090000Z','DURATION:PT1H','RRULE:FREQ=YEARLY;BYMONTH=5;BYDAY=2SU;UNTIL=20270510T100000Z'));
 assert.deepEqual(values(c,['2025-02-28T12:00Z','2028-02-29T12:00Z','2032-02-29T12:00Z','2027-05-09T09:00Z','2028-05-14T09:00Z']),['clear','busy','clear','busy','clear']);
});
test('跨春季跳时，COUNT 仅计算实际存在的本地日程',()=>{
 const c=cal(evt('UID:s','DTSTART;TZID=America/New_York:20270301T023000','DURATION:PT30M','RRULE:FREQ=DAILY;COUNT=30'));
 assert.deepEqual(values(c,['2027-03-14T06:30Z','2027-03-15T06:30Z','2027-03-31T06:30Z','2027-04-01T06:30Z']),['clear','busy','busy','clear']);
});
test('日历内的 VTIMEZONE 覆盖同名系统时区，并支持年度转换',()=>{
 const def=['BEGIN:VTIMEZONE','TZID:America/New_York',
 'BEGIN:STANDARD','DTSTART:19701101T020000','TZOFFSETFROM:-0700','TZOFFSETTO:-0800','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD',
 'BEGIN:DAYLIGHT','DTSTART:19700308T020000','TZOFFSETFROM:-0800','TZOFFSETTO:-0700','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','END:VTIMEZONE'].join('\r\n');
 const c=cal(def,evt('UID:winter','DTSTART;TZID=America/New_York:20270104T090000','DURATION:PT30M'),evt('UID:summer','DTSTART;TZID=America/New_York:20270704T090000','DURATION:PT30M'));
 assert.deepEqual(values(c,['2027-01-04T14:00Z','2027-01-04T17:00Z','2027-07-04T13:00Z','2027-07-04T16:00Z']),['clear','busy','clear','busy']);
});
test('固定自定义时区、不同历史偏移的一次转换和未解读规则',()=>{
 const fixed=cal('BEGIN:VTIMEZONE\r\nTZID:Custom/Zone\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0545\r\nTZOFFSETTO:+0545\r\nEND:STANDARD\r\nEND:VTIMEZONE',evt('DTSTART;TZID=Custom/Zone:20270301T090000','DURATION:PT30M'));
 assert.deepEqual(values(fixed,['2027-03-01T03:15Z','2027-03-01T04:15Z']),['busy','clear']);
 const unsupported=cal('BEGIN:VTIMEZONE\r\nTZID:Europe/Paris\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;BYWEEKNO=2\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE',evt('DTSTART;TZID=Europe/Paris:20270301T090000','DURATION:PT30M'));
 assert.deepEqual(values(unsupported,['2027-03-01T08:00Z']),['unknown']);
});
test('重复 DTSTART 或非规范 FREEBUSY 不会被误读作空闲',()=>{
 assert.deepEqual(values(cal(evt('DTSTART:20270315T090000Z','DTSTART:20270316T090000Z','DURATION:PT30M')),['2027-03-16T09:00Z']),['unknown']);
 assert.deepEqual(values(cal('BEGIN:VFREEBUSY\r\nFREEBUSY:20270305T090000Z/20270305T100000Z/extra\r\nEND:VFREEBUSY'),['2027-03-05T11:00Z']),['unknown']);
});
test('在安全工作预算内处理数千项目，未完成候选降级为需核对',()=>{
 const c=cal(...Array.from({length:5000},(_,i)=>evt('UID:fixture-'+i,'DTSTART:20270315T090000Z','DURATION:PT30M','RRULE:FREQ=DAILY;COUNT=2')));
 const r=compare(c,Array.from({length:32},(_,i)=>new Date(Date.UTC(2027,2,15)+i*3600000).toISOString()));
 assert.equal(r.partial,true);assert.equal(r.slots[9].status,'busy');assert.equal(r.slots[0].status,'unknown');
});
test('日历内的名称、网址、参与者信息不会出现在结果或联网/存储调用中',()=>{
 const canary='LOCAL-CALENDAR-CANARY-45802-private';
 const content=cal(evt('UID:'+canary,'SUMMARY:'+canary,'DESCRIPTION:'+canary,'ATTENDEE:mailto:localprivate@example.invalid','URL:https://invalid.example/'+canary,'ATTACH:https://invalid.example/'+canary,'DTSTART:20270315T090000Z','DURATION:PT30M'));
 const keys=['fetch','XMLHttpRequest','WebSocket','EventSource','indexedDB','localStorage','sessionStorage'];
 const properties=Object.fromEntries(keys.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 let external=0;
 try{
   for(const k of keys)Object.defineProperty(globalThis,k,{configurable:true,get:()=>{external++;throw Error('unexpected external access');}});
   const r=compare(content,['2027-03-15T09:00Z']);assert.equal(r.slots[0].status,'busy');
   assert.ok(!JSON.stringify(r).includes(canary));assert.ok(!JSON.stringify(r).includes('localprivate@example.invalid'));assert.equal(external,0);
 }finally{for(const k of keys){if(properties[k])Object.defineProperty(globalThis,k,properties[k]);else delete globalThis[k];}}
});

test('explicit free intervals are case-insensitive while tentative intervals remain busy',()=>{
 const c=cal('BEGIN:VFREEBUSY\r\nFREEBUSY;FBTYPE=free:20270503T100000Z/20270503T110000Z\r\nFREEBUSY;FBTYPE=Busy-Tentative:20270503T110000Z/PT1H\r\nEND:VFREEBUSY');
 assert.deepEqual(values(c,['2027-05-03T10:00Z','2027-05-03T11:00Z','2027-05-03T12:00Z']),['clear','busy','clear']);
});

test('explicit RDATE periods override recurring duration and respect exceptions and moved occurrences',()=>{
 const c=cal(evt('UID:periods','DTSTART:20270501T100000Z','DURATION:PT2H','RRULE:FREQ=DAILY;COUNT=5','RDATE;VALUE=period:20270501T100000Z/PT30M,20270502T100000Z/20270502T103000Z,20270503T100000Z/PT3H,20270504T100000Z/PT3H,20270505T100000Z/PT3H','EXDATE:20270504T100000Z'),
             evt('UID:periods','RECURRENCE-ID:20270505T100000Z','DTSTART:20270505T140000Z','DURATION:PT1H'));
 assert.deepEqual(values(c,['2027-05-01T10:00Z','2027-05-01T10:30Z','2027-05-02T10:30Z','2027-05-03T12:30Z','2027-05-03T13:00Z','2027-05-04T10:00Z','2027-05-05T10:00Z','2027-05-05T14:00Z']),['busy','clear','clear','busy','clear','clear','clear','busy']);
});

test('additional period duration can cross a clock change; invalid periods never imply free',()=>{
 const local=cal(evt('DTSTART;TZID=America/New_York:20270312T120000','DURATION:PT30M','RDATE;TZID=America/New_York;VALUE=PERIOD:20270313T120000/P1D'));
 assert.deepEqual(values(local,['2027-03-14T15:30Z','2027-03-14T16:00Z']),['busy','clear']);
 for(const invalid of ['20270503T100000Z/PT0S','20270503T100000Z/20270503T100000Z','20270503/PT1H','20270503T100000Z/20270504','20270503T100000Z/PT1H/extra','20270503T100000Z/PT1H,20270503T100000Z/PT3H']){
   assert.deepEqual(values(cal(evt('DTSTART:20270501T100000Z','DURATION:PT30M','RDATE;VALUE=PERIOD:'+invalid)),['2027-05-03T14:00Z']),['unknown']);
 }
});

test('32 candidate times retain a late conflict in an ordinary multi-year calendar',()=>{
 const count=1900, dates=Array.from({length:count},(_,i)=>{
  const instant=i===count-1?Date.UTC(2027,0,10,9):Date.UTC(2022,0,1,8)+i*12*3600000;
  const stamp=ms=>new Date(ms).toISOString().replace(/[-:]/g,'').replace('.000','');
  return evt('UID:'+i+'@example','DTSTAMP:20260101T000000Z','DTSTART:'+stamp(instant),'DURATION:PT30M');
 });
 const times=Array.from({length:32},(_,i)=>new Date(Date.UTC(2027,0,10,9)+i*3600000).toISOString());
 const out=compare(cal(...dates),times);
 assert.equal(out.checked,count); assert.equal(out.partial,false);
 assert.deepEqual(out.slots.map(s=>s.status),['busy',...Array(31).fill('clear')]);
});
test('free/busy periods use the same range lookup across long exports',()=>{
 const lines=Array.from({length:1900},(_,i)=>'FREEBUSY:'+(i===1899?'20270110T090000Z/PT30M':'20261201T090000Z/PT30M'));
 const times=Array.from({length:32},(_,i)=>new Date(Date.UTC(2027,0,10,9)+i*3600000).toISOString());
 const out=compare(cal('BEGIN:VFREEBUSY',...lines,'END:VFREEBUSY'),times);
 assert.equal(out.partial,false); assert.deepEqual(out.slots.map(s=>s.status),['busy',...Array(31).fill('clear')]);
});
test('slot order, duplicate times, boundaries and zero-length events match a direct overlap comparison',()=>{
 const base=Date.UTC(2027,0,10),stamp=m=>new Date(base+m*60000).toISOString().replace(/[-:]/g,'').replace('.000','');
 const intervals=[[15,30],[35,35],[45,47],[46,52],[75,90]];
 const starts=[90,0,33,30,45,75,52,30,74,14,60,15,47,89,31,29];
 const input=cal(...intervals.map(([a,b],i)=>evt('UID:p'+i,'DTSTART:'+stamp(a),'DTEND:'+stamp(b))));
 const expected=starts.map(a=>intervals.some(([s,e])=>s<e&&s<a+15&&a<e)?'busy':'clear');
 const out=compare(input,starts.map(m=>new Date(base+m*60000).toISOString()),'UTC',15);
 assert.equal(out.partial,false); assert.deepEqual(out.slots.map(s=>s.status),expected);
 assert.deepEqual(out.slots.map(s=>s.id),starts.map((_,i)=>i));
});

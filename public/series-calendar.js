// Filtering is deliberately local. The exported VEVENT blocks keep the
// original UID, sequence, UTC bounds and UTF-8 folding byte-for-byte.
const stamp=value=>new Date(value).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
const escapeText=value=>String(value??"").replace(/\\/g,"\\\\").replace(/\r\n?|\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
const failure=code=>Object.assign(new Error(code),{code});
export function finalizedSessions(event){
  if(event?.status!=="final"||!Array.isArray(event.finalSlots)||!Array.isArray(event.slots)||
     !Number.isInteger(event.sessionCount)||event.sessionCount<2||event.sessionCount>5||
     event.finalSlots.length!==event.sessionCount||new Set(event.finalSlots).size!==event.finalSlots.length||
     !Number.isInteger(event.duration)||event.duration<5||event.duration>1440)return [];
  const slots=event.finalSlots.map(id=>event.slots.find(s=>s.id===id));
  if(slots.some(s=>!s||typeof s.id!=="string"||!Number.isFinite(Date.parse(s.start))))return [];
  slots.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
  if(slots.some((s,i)=>i>0&&Date.parse(s.start)<Date.parse(slots[i-1].start)+event.duration*60000))return [];
  return slots;
}

/** Selected absolute intervals, not just their displayed local wall times.
 * Keep each original choice; callers can show conflicts before confirmation.
 * An end exactly equal to another start is allowed. */
export function selectedSeriesConflicts(slots,selected,duration){
  const ids=new Set(selected),ordered=slots.filter(s=>ids.has(s.id))
    .map(s=>({...s,ms:Date.parse(s.start)})).sort((a,b)=>a.ms-b.ms);
  const conflicts=new Map(),span=duration*60000;
  const append=(a,b)=>{if(!conflicts.has(a))conflicts.set(a,[]);conflicts.get(a).push(b);};
  for(let i=0;i<ordered.length;i++){
    for(let j=i+1;j<ordered.length&&ordered[j].ms<ordered[i].ms+span;j++){
      append(ordered[i].id,ordered[j].id);append(ordered[j].id,ordered[i].id);
    }
  }
  return conflicts;
}

function readCalendar(text){
  if(typeof text!=="string"||!text.endsWith("\r\n")||/[\r\n]/.test(text.replace(/\r\n/g,"")))
    throw failure("calendar_invalid");
  const lines=text.slice(0,-2).split("\r\n");
  if(lines[0]!=="BEGIN:VCALENDAR"||lines.at(-1)!=="END:VCALENDAR")throw failure("calendar_invalid");
  const header=[],blocks=[];let current=null,hadEvent=false;
  for(const line of lines.slice(0,-1)){
    if(line==="BEGIN:VEVENT"){
      if(current)throw failure("calendar_invalid");
      current=[line];hadEvent=true;
    }else if(line==="END:VEVENT"){
      if(!current)throw failure("calendar_invalid");
      current.push(line);blocks.push(current);current=null;
    }else if(current){
      if(/^(BEGIN|END):/.test(line))throw failure("calendar_invalid");
      current.push(line);
    }else{
      if(hadEvent)throw failure("calendar_invalid");
      header.push(line);
    }
  }
  if(current||!blocks.length||!header.includes("VERSION:2.0"))throw failure("calendar_invalid");
  const properties=block=>{
    const map=new Map();
    for(const line of block.slice(1,-1).join("\r\n").replace(/\r\n[ \t]/g,"").split("\r\n")){
      const separator=line.indexOf(":");
      if(separator<1)throw failure("calendar_invalid");
      const key=line.slice(0,separator),value=line.slice(separator+1);
      if(map.has(key))throw failure("calendar_invalid");
      map.set(key,value);
    }
    return map;
  };
  return {header,blocks:blocks.map(raw=>({raw,properties:properties(raw)}))};
}

export function filterSeriesCalendar(text,event,selection){
  const slots=finalizedSessions(event),selected=new Set(selection||[]);
  if(!slots.length||!selected.size||[...selected].some(id=>!slots.some(slot=>slot.id===id)))
    throw failure("calendar_selection");
  const {header,blocks}=readCalendar(text);
  // A newer confirmation may have different dates, a new location, or a
  // revised title. Never silently match selected ordinals to other sessions.
  if(blocks.length!==slots.length)throw failure("calendar_changed");
  const seen=new Set(),sequence=blocks[0].properties.get("SEQUENCE"), output=[];
  if(!/^\d+$/.test(sequence||""))throw failure("calendar_invalid");
  for(const [index,slot] of slots.entries()){
    const block=blocks[index],p=block.properties,uid=p.get("UID");
    if(!uid||seen.has(uid)||!/^\d{8}T\d{6}Z$/.test(p.get("DTSTAMP")||"")||p.get("SEQUENCE")!==sequence)
      throw failure("calendar_invalid");
    seen.add(uid);
    const expected={
      DTSTART:stamp(slot.start),DTEND:stamp(Date.parse(slot.start)+event.duration*60000),
      SUMMARY:escapeText(event.title+" · "+(index+1)+"/"+slots.length),
      LOCATION:event.location?escapeText(event.location):undefined,
      DESCRIPTION:event.description?escapeText(event.description):undefined,
      STATUS:"CONFIRMED",
    };
    if(Object.entries(expected).some(([name,value])=>p.get(name)!==value))
      throw failure("calendar_changed");
    if(selected.has(slot.id))output.push(...block.raw);
  }
  return [...header,...output,"END:VCALENDAR",""].join("\r\n");
}

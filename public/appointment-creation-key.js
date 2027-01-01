// A creation operation is bound to its validated appointment fields and
// original initial-zone request. The nonce is never used as a public ID.
const encoder=new TextEncoder();
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const digest=async text=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(text))));
const cleanText=value=>String(value??"").trim().replace(/\r\n?/g,"\n").normalize("NFC");
export function appointmentCreationValues(data){
  return [cleanText(data.title),cleanText(data.description),cleanText(data.location),
    data.duration,data.step,data.bufferBefore,data.bufferAfter,data.minNotice,data.horizonDays,data.dailyLimit,
    data.active===true||data.active===1];
}
const proof=async(nonce,data)=>digest(JSON.stringify(["rendeloom:appointment-create-proof:v1",nonce,
  appointmentCreationValues(data),data.timezone===undefined?null:data.timezone]));
export async function newAppointmentCreationKey(data){
  const nonce=hex(crypto.getRandomValues(new Uint8Array(32)));
  return nonce+await proof(nonce,data);
}
export async function matchesAppointmentCreationKey(key,data){
  return typeof key==="string"&&/^[0-9a-f]{128}$/.test(key)&&
    key.slice(64)===await proof(key.slice(0,64),data);
}
export async function appointmentCreationId(owner,key){
  return (await digest(JSON.stringify(["rendeloom:appointment-create-id:v1",owner,key]))).slice(0,32);
}

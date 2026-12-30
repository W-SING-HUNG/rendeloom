// Ordinary integration fixtures follow the modern browser flow: load the
// current reply identity before submitting. Tests for stale response identity
// pass their original snapshot explicitly; the helper never overwrites it.
export async function modernBallotBody(path,method,body,read){
  if(!["PUT","DELETE"].includes(method)||!/^\/api\/(polls|series)\/[\w-]+\/ballot$/.test(path))return body;
  if(body!==undefined&&(!body||typeof body!=="object"||Array.isArray(body)))return body;
  if(body&&Object.hasOwn(body,"responseId"))return body;
  const current=await read(path.slice(0,-"/ballot".length));
  return {...body,responseId:current?.mine?.id??null};
}

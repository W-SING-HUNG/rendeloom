// Original form values, including an empty number field and unchecked
// switch, are kept independently from a validated API payload.
export const appointmentTypeFields=["title","description","location","duration","step","bufferBefore","bufferAfter","minNotice","horizonDays","dailyLimit","active","timezone"];
export function captureAppointmentFields(form){
  return Object.fromEntries(appointmentTypeFields.filter(key=>form.elements[key]).map(key=>[
    key,key==="active"?form.elements[key].checked:form.elements[key].value,
  ]));
}
export function restoreAppointmentFields(form,fields){
  for(const key of appointmentTypeFields){
    const control=form.elements[key];
    if(!control||!Object.hasOwn(fields,key))continue;
    if(key==="active")control.checked=fields[key]===true;
    else control.value=fields[key];
  }
}
export function sameAppointmentFields(a,b){
  return appointmentTypeFields.every(key=>Object.hasOwn(a,key)===Object.hasOwn(b,key)&&a[key]===b[key]);
}
export function appointmentFieldsData(fields){
  const fd=new FormData();
  for(const key of appointmentTypeFields){
    if(!Object.hasOwn(fields,key))continue;
    if(key==="active"){if(fields[key])fd.set(key,"on");}
    else fd.set(key,fields[key]);
  }
  return fd;
}

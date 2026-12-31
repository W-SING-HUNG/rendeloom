import { t } from "./i18n.js";
import { esc,ic } from "./ui.js";
import { focusVisible } from "./mobile-flow.js";

export function createBookingDateJump(){
  return {open:false,value:"",notice:""};
}
export function resetBookingDateJump(model){
  Object.assign(model,createBookingDateJump());
}
export function dateInBookingRange(value,data){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value||""))return false;
  const [year,month,day]=value.split("-").map(Number);
  const days=[31,year%4===0&&(year%100!==0||year%400===0)?29:28,31,30,31,30,31,31,30,31,30,31];
  return year>=1000&&month>=1&&month<=12&&day>=1&&day<=days[month-1]&&value>=data.firstDate&&value<=data.lastDate;
}
export function bookingDateNeedsReview(previous,next,target){
  return previous.timezone!==next.timezone||previous.firstDate!==next.firstDate||
    previous.lastDate!==next.lastDate||!dateInBookingRange(target,next)||next.from!==target;
}
export function reviewBookingDateJump(model){
  Object.assign(model,{open:true,value:"",notice:t(
    "预约日期范围或时区已更新，请重新选择日期。",
    "The booking date range or time zone has changed. Choose a date again."
  )});
}
export function bookingDateToggle(prefix,data,dates,model){
  const range=dates.length===1?data.from:dates.length?data.from+t(" 至 "," to ")+dates.at(-1):t("选择日期","Choose a date");
  return '<strong><button type="button" class="booking-date-toggle" id="'+prefix+'-date-toggle" aria-expanded="'+model.open+
    '" aria-controls="'+prefix+'-date-jump" aria-label="'+esc(t("跳转到日期，当前显示：","Go to date, showing: ")+range)+'"><span>'+
    esc(range)+'</span>'+ic("chevronDown",16)+'</button></strong>';
}
export function bookingDateForm(prefix,data,model){
  return '<form class="booking-date-jump" id="'+prefix+'-date-jump"'+(model.open?"":" hidden")+'>'+
    '<label for="'+prefix+'-specific-date">'+t("跳转到日期","Go to date")+
    '<input required id="'+prefix+'-specific-date" type="date" min="'+esc(data.firstDate)+'" max="'+esc(data.lastDate)+
    '" value="'+esc(model.value)+'" aria-describedby="'+prefix+'-date-range"></label>'+
    '<button type="submit" class="btn primary">'+t("前往","Go")+'</button>'+
    '<p class="hint booking-date-range" id="'+prefix+'-date-range">'+t("可选日期：","Date range: ")+
    '<time datetime="'+esc(data.firstDate)+'">'+esc(data.firstDate)+'</time>'+
    (data.firstDate===data.lastDate?"":t(" 至 "," to ")+'<time datetime="'+esc(data.lastDate)+'">'+esc(data.lastDate)+'</time>')+'</p>'+
    '<p class="hint booking-date-message" role="status">'+esc(model.notice)+'</p></form>';
}
export function bindBookingDateJump(prefix,data,model,{selected,busy,navigate}){
  const toggle=document.getElementById(prefix+"-date-toggle"),form=document.getElementById(prefix+"-date-jump");
  if(!toggle||!form)return;
  const input=form.querySelector("input");
  function show(open){
    model.open=open;model.notice="";form.hidden=!open;toggle.setAttribute("aria-expanded",String(open));
    form.querySelector('[role="status"]').textContent="";
    if(open){model.value=dateInBookingRange(selected,data)?selected:data.firstDate;input.value=model.value;focusVisible(input);}
    else focusVisible(toggle);
  }
  toggle.onclick=()=>{if(!busy())show(!model.open);};
  form.addEventListener("input",e=>{e.stopPropagation();model.value=input.value;});
  form.addEventListener("change",e=>{e.stopPropagation();model.value=input.value;});
  form.addEventListener("keydown",e=>{if(e.key==="Escape"&&!busy()){e.preventDefault();e.stopPropagation();show(false);}});
  form.onsubmit=e=>{
    e.preventDefault();e.stopPropagation();
    if(busy()||!form.reportValidity()||!dateInBookingRange(input.value,data))return;
    model.value=input.value;
    form.querySelector('[role="status"]').textContent=t("正在加载日期…","Loading available dates…");
    void navigate(model.value);
  };
}

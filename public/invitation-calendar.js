import { accountApi, esc, ic, state } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";

// The public voting form stays visitor-scoped. Only the explicit private
// comparison uses the current account, and it never reads or changes a vote.
if(globalThis.customElements && !customElements.get("rl-personal-comparison")){
  customElements.define("rl-personal-comparison",class extends HTMLElement{
    disconnectedCallback(){this.dispose?.();}
  });
}
export function personalComparisonControl(){
  if(!state.identityKnown||!state.user?.id)return "";
  return '<rl-personal-comparison><div class="actions"><button type="button" class="btn quiet small" data-compare>'+
    ic("calendar",16)+" "+esc(t("核对站内日程","Check my RendeLoom calendar"))+'</button>'+
    '<button type="button" class="text-button" data-clear hidden>'+esc(t("隐藏结果","Hide results"))+'</button></div>'+
    '<p class="hint" role="status" aria-live="polite"></p>'+
    '<button type="button" class="btn quiet small" data-compare-earlier hidden>'+esc(t("查看已回应的冲突","Review earlier conflicts"))+' '+ic("right",16)+'</button></rl-personal-comparison>';
}
export function bindPersonalComparison(form,{kind,id,event,slots,valid}){
  const panel=form.querySelector("rl-personal-comparison");
  if(!panel)return;
  const owner=state.user?.id,epoch=state.accountEpoch,button=panel.querySelector("[data-compare]"),
        clear=panel.querySelector("[data-clear]"),review=panel.querySelector("[data-compare-earlier]"),status=panel.querySelector('[role="status"]'),
        current=()=>panel.isConnected && valid() && state.identityKnown && state.user?.id===owner && state.accountEpoch===epoch,
        api=accountApi(current,owner),listeners=new AbortController(),markers=[];
  const earlier=form.querySelector("#candidate-answered"),summary=earlier?.querySelector("summary");
  if(earlier)review.setAttribute("aria-controls",earlier.id);
  let sequence=0,timer=null,working=false,earlierBadge=null,firstEarlier=null,counts=null;
  function reset(){
    ++sequence;working=false;clearTimeout(timer);
    for(const [row,tag] of markers.splice(0)){
      const ids=(row.getAttribute("aria-describedby")||"").split(/\s+/).filter(i=>i&&i!==tag.id);
      if(ids.length)row.setAttribute("aria-describedby",ids.join(" "));else row.removeAttribute("aria-describedby");
      tag.remove();
    }
    earlierBadge?.remove();earlierBadge=null;firstEarlier=null;counts=null;
    if(document.activeElement===review||document.activeElement===clear)button.focus({preventScroll:true});
    status.textContent="";clear.hidden=true;review.hidden=true;
    button.removeAttribute("aria-disabled");
    button.removeAttribute("aria-busy");
  }
  function describe(){
    if(!counts)return;
    const {total,previous}=counts,hidden=previous&&!earlier?.open;
    status.textContent=(total
      ?t("有 "+total+" 个时段与你的 RendeLoom 日程重叠。",total+" "+(total===1?"time overlaps":"times overlap")+" with your RendeLoom calendar.")+
        (previous
          ?hidden
            ?t("其中 "+previous+" 个在折叠的已回应时段。"," "+previous+" "+(previous===1?"is":"are")+" in your collapsed earlier responses.")
            :t("其中 "+previous+" 个在已回应时段。"," "+previous+" "+(previous===1?"is":"are")+" among your earlier responses.")
          :"")
      :t("这些时段与你的 RendeLoom 日程没有重叠。","None of these times overlap with your RendeLoom calendar."))+
      t("请按实际情况回应。"," Choose what works for you.");
  }
  function invalidate(){reset();}
  const on=(target,name,handler)=>target.addEventListener(name,handler,{signal:listeners.signal});
  on(window,"rl:account-check-start",invalidate);
  on(window,"rl:account-updated",e=>{if(e.detail?.changed||e.detail?.renew||!current())invalidate();});
  on(document,"visibilitychange",()=>{if(document.hidden)invalidate();});
  on(window,"pagehide",invalidate);
  if(earlier)on(earlier,"toggle",describe);
  panel.dispose=()=>{reset();listeners.abort();};
  clear.onclick=()=>{button.focus({preventScroll:true});reset();};
  review.onclick=()=>{
    if(!current()||!firstEarlier?.isConnected||!earlier?.isConnected||form.dataset.busy)return;
    // Keep the respondent's disclosure preference until they explicitly
    // ask to review the earlier conflicts. The choice itself is untouched.
    const target=firstEarlier.querySelector('input:checked:not(:disabled)')||
      firstEarlier.querySelector('input[type="radio"]:not(:disabled)');
    if(!target)return;
    earlier.open=true;
    describe();
    focusVisible(target,{block:"center",blockMargin:8});
  };
  button.onclick=async()=>{
    if(working||!current())return;
    reset();const run=sequence,started=performance.now();working=true;
    button.setAttribute("aria-disabled","true");button.setAttribute("aria-busy","true");
    status.textContent=t("正在对照我的日历…","Checking your calendar…");
    try{
      const result=await api("/api/calendar/invitations/"+kind+"/"+encodeURIComponent(id)+"?revision="+event.candidateRevision,"GET",undefined,7000);
      if(run!==sequence||!current())return;
      const checked=Date.parse(result?.checkedAt),end=Math.min(...slots.map(s=>Date.parse(s.start)),event.replyDeadline?Date.parse(event.replyDeadline):Infinity);
      if(!Number.isFinite(checked)||result.revision!==event.candidateRevision||!Array.isArray(result.slots)||
        result.slots.length!==slots.length||slots.some((s,i)=>s.id!==result.slots[i]?.id||typeof result.slots[i]?.overlap!=="boolean")||checked+performance.now()-started>=end)
        throw Object.assign(Error(),{code:"candidates_changed"});
      const rows=new Map(Array.from(form.querySelectorAll('input[type="radio"]'),r=>[r.name,r.closest("fieldset")]));
      let count=0,previousCount=0;
      for(const item of result.slots){
        if(!item.overlap)continue;
        const name=kind==="polls"?"s:"+item.id:"choice-"+item.id;
        const row=rows.get(name);
        if(!row)throw Object.assign(Error(),{code:"candidates_changed"});
        const tag=document.createElement("span");
        tag.className="personal-overlap";tag.id="personal-overlap-"+item.id;
        tag.textContent=t("我的日历有冲突","Calendar overlap");
        row.append(tag);row.setAttribute("aria-describedby",[row.getAttribute("aria-describedby"),tag.id].filter(Boolean).join(" "));
        markers.push([row,tag]);count++;
        if(earlier?.contains(row)){
          previousCount++;
          firstEarlier ||= row;
        }
      }
      counts={total:count,previous:previousCount};describe();
      if(previousCount&&summary){
        earlierBadge=document.createElement("span");
        earlierBadge.className="personal-overlap-count";
        earlierBadge.textContent=t(previousCount+" 个日程冲突",previousCount+(previousCount===1?" calendar conflict":" calendar conflicts"));
        summary.append(earlierBadge);review.hidden=false;
      }
      clear.hidden=false;
      // A result is a dated snapshot. Drop it before any displayed slot or
      // response deadline elapses; long-open tabs do not retain busy details.
      const lifetime=Math.max(0,Math.min(end-checked-(performance.now()-started),5*60*1000));
      timer=setTimeout(()=>{
        if(run!==sequence)return;
        reset();if(current())status.textContent=t("可重新对照最新日程。","Check again for your latest calendar.");
      },lifetime);
    }catch(error){
      if(run!==sequence||!current())return;
      reset();
      status.textContent=error.code==="candidates_changed"||error.code==="replies_closed"||error.status===404
        ?t("邀约已变更。重新打开后可查看最新时段。","The invitation changed. Reopen it to see the latest times.")
        :t("暂时无法核对日程。你可以重试，也可以直接填写回应。","Your calendar could not be checked. Try again or continue with your response.");
    }finally{
      if(run===sequence){working=false;button.removeAttribute("aria-disabled");button.removeAttribute("aria-busy");}
    }
  };
}

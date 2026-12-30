import { $, esc, toast, dt, TZ, publicLink, canShareInvitation } from "./ui.js";
import { t } from "./i18n.js";
import { focusVisible } from "./mobile-flow.js";
import { repliesOpen } from "./lifecycle-ui.js";

const button=(id,label,klass="quiet")=>'<button type="button" id="'+id+'" class="btn '+klass+'">'+esc(label)+"</button>";
function dialog(title,html,{valid,trigger,onClose}){
  const d=document.createElement("dialog");
  d.className="response-transfer-dialog";
  d.setAttribute("aria-labelledby","response-transfer-title");
  d.innerHTML='<h2 id="response-transfer-title">'+esc(title)+"</h2>"+html;
  document.body.append(d);
  const leave=()=>{if(!valid()&&d.open)d.close();};
  window.addEventListener("popstate",leave);
  window.addEventListener("hashchange",leave);
  d.addEventListener("close",()=>{
    window.removeEventListener("popstate",leave);
    window.removeEventListener("hashchange",leave);
    d.remove();onClose?.();
    if(valid()&&trigger?.isConnected)focusVisible(trigger);
  });
  // Native modal semantics make the background inert. Keep keyboard traversal
  // inside the visible controls, including when mobile layout scrolls.
  d.addEventListener("keydown",e=>{
    if(e.key!=="Tab")return;
    const controls=[...d.querySelectorAll("button,input,select,textarea,a[href],[tabindex]")]
      .filter(control=>!control.disabled && control.tabIndex>=0 && control.getClientRects().length);
    if(!controls.length){e.preventDefault();d.tabIndex=-1;d.focus({preventScroll:true});return;}
    const first=controls[0],last=controls.at(-1),active=document.activeElement;
    if((e.shiftKey&&active===first)||(!e.shiftKey&&active===last)||!d.contains(active)){
      e.preventDefault();focusVisible(e.shiftKey?last:first);
    }
  });
  d.showModal();
  return d;
}
const codePattern=/^rl1_[0-9a-f]{64}$/;
const idPattern=/^[0-9a-f]{32}$/;
function message(d,text,error=false){
  const region=$("[data-transfer-status]",d);
  region.textContent=text;
  region.classList.toggle("form-error",error);
  region.hidden=!text;
  if(error){region.tabIndex=-1;focusVisible(region);}
}
const region='<p data-transfer-status class="hint" role="status" aria-live="polite" hidden></p>';
export function openIssue({base,route,mine,event,valid,trigger,refresh,onSourceChanged,request}){
  let generated=null, busy=false;
  const d=dialog(t("在其他设备继续","Continue on another device"),
    '<p>'+esc(t("创建一条仅供自己使用的转移链接。它只包含已保存的回应；成功接收后，原设备将不能再修改该回应。","Create a transfer link for yourself. Only saved responses transfer. After a successful transfer, this device can no longer edit that response."))+'</p>'+
    '<div class="notice transfer-note"><strong>'+esc(t("15 分钟 · 一次使用","15 minutes · one use"))+'</strong><p>'+
    esc(t("转移链接不是公开邀请。切勿把它发给其他参与者。","A transfer link is not a public invitation. Do not send it to other participants."))+'</p></div>'+
    region+'<div id="transfer-generated" hidden></div><div class="actions">'+
    button("transfer-close",t("关闭","Close"))+button("transfer-generate",t("创建转移链接","Create transfer link"),"primary")+"</div>",
    {valid,trigger,onClose:()=>{generated=null;}});
  const generate=$("#transfer-generate",d), close=$("#transfer-close",d);
  close.onclick=()=>d.close();
  generate.onclick=async()=>{
    if(busy)return;
    busy=true;generate.disabled=true;generate.setAttribute("aria-busy","true");
    generated=null;$("#transfer-generated",d).hidden=true;$("#transfer-generated",d).replaceChildren();
    message(d,t("正在创建转移链接…","Creating transfer link…"));
    try{
      const created=await request(base+"/response-transfer","POST",{responseId:mine.id});
      if(!d.isConnected||!valid())return;
      if(created.ballotId!==mine.id || !codePattern.test(created.code||"") || !Number.isFinite(Date.parse(created.expiresAt))) {
        await onSourceChanged?.();
        d.close();
        toast(t("回应已变更，请核对后重试。","The response changed. Review it before trying again."));
        return;
      }
      const url=new URL(publicLink(route));
      url.hash=new URLSearchParams({response:created.code,ballot:created.ballotId}).toString();
      generated={url:url.href,expiresAt:created.expiresAt};
      const title=t("继续我的回应","Continue my response");
      const info={title,text:t("在另一设备接收自己的已保存回应。","Move your saved response to another device."),url:generated.url};
      const panel=$("#transfer-generated",d);
      panel.hidden=false;
      panel.innerHTML='<p class="hint">'+esc(t("有效至 ","Valid until ")+dt(generated.expiresAt,TZ,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}))+
        '</p><div class="actions">'+button("transfer-copy",t("复制转移链接","Copy transfer link"),"primary")+
        (canShareInvitation(info)?button("transfer-share",t("分享转移链接","Share transfer link")):"")+'</div>'+
        '<label id="transfer-manual-label" hidden>'+esc(t("请复制此链接","Copy this link"))+
        '<input id="transfer-manual" readonly autocomplete="off" spellcheck="false"></label><p class="hint">'+
        esc(t("生成新链接会使旧链接失效。关闭此窗口不会撤销当前链接。","Creating a new link invalidates the previous one. Closing this window does not revoke this link."))+"</p>";
      generate.textContent=t("创建新链接","Create a new link");generate.className="btn quiet";
      message(d,t("转移链接已生成。","Transfer link created."));
      async function copyLink(){
        if(!generated)return;
        try{await navigator.clipboard.writeText(generated.url);message(d,t("已复制转移链接，请在另一设备打开。","Transfer link copied. Open it on the other device."));}
        catch{
          const input=$("#transfer-manual",d);
          $("#transfer-manual-label",d).hidden=false;input.value=generated.url;
          focusVisible(input);input.select();
        }
      }
      $("#transfer-copy",d).onclick=copyLink;
      if($("#transfer-share",d))$("#transfer-share",d).onclick=async()=>{
        try{await navigator.share(info);message(d,t("请在接收设备打开这条链接。","Open this link on the receiving device."));}
        catch(error){if(error?.name!=="AbortError")await copyLink();}
      };
      focusVisible($("#transfer-copy",d));
    }catch(error){
      if(!d.isConnected)return;
      if(error.code==="response_changed"||error.code==="transfer_not_available"){
        try{await onSourceChanged?.();}catch{}
        d.close();return;
      }
      message(d,error.message,true);
    }finally{busy=false;if(d.isConnected){generate.disabled=false;generate.removeAttribute("aria-busy");}}
  };
}
export function openClaim({base,event,pending,getMine,refresh,valid,onClaimed,consume,hasUnsavedDraft,request}){
  const existing=getMine();
  const invalid=!codePattern.test(pending.code||"")||!idPattern.test(pending.ballotId||"");
  const owns=existing&&existing.id===pending.ballotId;
  const occupied=existing&&!owns;
  let busy=false, acknowledged=false, blocked=invalid||!!existing, confirmedId=null;
  const detail=invalid
    ? t("转移链接格式不正确，请从原设备重新创建。","This transfer link is incomplete. Create a new one on the original device.")
    : owns
      ? t("这份回应已在当前设备中，无需再次转移。","This response is already on this device. No transfer is needed.")
      : occupied
        ? t("当前设备已有另一份回应。为保留两份回应，请在没有回应的设备打开转移链接。","This device already has another response. To preserve both responses, open the transfer link on a device without a response.")
        : t("确认后，此设备将接收原来的已保存回应，原设备将失去编辑权限。未保存的选择不会转移。","Confirm to move the previously saved response to this device. The original device will lose editing access. Unsaved choices are not transferred.");
  const d=dialog(t("接收回应","Receive response"),
    '<p>'+esc(detail)+'</p>'+
    (!blocked&&hasUnsavedDraft?.()?'<p class="notice" data-transfer-draft-warning>'+esc(t("此设备有尚未提交的回应。继续将替换这些内容；取消会保留。","This device has an unfinished response. Continuing replaces it; cancel to keep it."))+"</p>":"")+
    (!blocked&&!repliesOpen(event)?'<p class="notice">'+esc(t("当前活动未收集回应。转移后可查看已保存的选择，开放时才能修改。","Responses are currently closed. You can view the saved choices after transferring and edit them when collection reopens."))+"</p>":"")+
    region+'<div class="actions">'+button("transfer-cancel",blocked?t("关闭","Close"):t("取消","Cancel"))+
      (blocked?"":button("transfer-claim",t("在此设备继续","Continue on this device"),"primary"))+"</div>",
    {valid,trigger:$("#main h1"),onClose:consume});
  const cancel=$("#transfer-cancel",d), claim=$("#transfer-claim",d);
  cancel.onclick=()=>d.close();
  if(blocked)return;
  d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  function lock(value){busy=value;cancel.disabled=value;claim.disabled=value;claim.setAttribute("aria-busy",String(value));}
  async function readMine(){
    await refresh();
    return getMine();
  }
  function finish(mine){
    if(!valid()||!d.isConnected)return;
    if(mine?.id!==confirmedId)return false;
    consume();d.close();onClaimed?.();
    toast(t("回应已转移至此设备。","Response transferred to this device."));
    return true;
  }
  async function checkAfterWrite(){
    try{
      const mine=await readMine();
      if(!valid()||!d.isConnected)return true;
      if(confirmedId && finish(mine))return true;
      if(mine){
        blocked=true;cancel.textContent=t("关闭","Close");
        message(d,t("当前设备已有回应。已加载原有选择，请核对；不会覆盖已有回应。","This device has a response. Review the existing choices; they will not be overwritten."),true);
        claim.hidden=true;
        return true;
      }
    }catch(error){if(!d.isConnected||!valid())return true;}
    return false;
  }
  claim.onclick=async()=>{
    if(busy||blocked)return;
    lock(true);
    message(d,acknowledged?t("正在读取回应…","Loading response…"):t("正在接收回应…","Receiving response…"));
    try{
      if(!acknowledged){
        const response=await request(base+"/response-claim","POST",{code:pending.code,responseId:pending.ballotId});
        if(!d.isConnected||!valid())return;
        if(!response.ok||response.ballotId!==pending.ballotId)throw Error(t("转移结果与链接不一致，请重新打开邀请核对。","The transfer result did not match the link. Reopen the invitation and review the response."));
        confirmedId=response.ballotId;acknowledged=true;consume();
      }
      if(await checkAfterWrite())return;
      claim.textContent=t("重新读取回应","Reload response");
      message(d,t("转移已完成，暂时无法读取回应。请重试读取，或重新打开邀请。","The transfer is complete, but the response could not load. Try loading again or reopen the invitation."),true);
    }catch(error){
      if(!valid()||!d.isConnected)return;
      // A lost acknowledgment may still have committed the transfer.
      confirmedId=pending.ballotId;
      if(await checkAfterWrite())return;
      if(["transfer_not_available","transfer_target_occupied","transfer_same_device"].includes(error.code)){
        blocked=true;claim.hidden=true;cancel.textContent=t("关闭","Close");
      }
      message(d,error.message,true);
    }finally{if(d.isConnected)lock(false);}
  };
}

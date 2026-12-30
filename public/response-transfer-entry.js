import { $, state, esc, toast, viewDialogReady } from "./ui.js";
import { t } from "./i18n.js";

export function transferAction(mine) {
  return mine ? '<button type="button" class="btn quiet small response-transfer-link" data-response-transfer>' +
    esc(t("在其他设备继续", "Continue on another device")) + "</button>" : "";
}
let retry=0;
async function load() {
  try {
    return await (retry ? import("./response-transfer.js?retry="+retry) : import("./response-transfer.js"));
  } catch(error) { retry++; throw error; }
}
export function bindResponseTransfer(context) {
  const trigger=$("[data-response-transfer]");
  if(trigger) trigger.onclick=async()=>{
    trigger.disabled=true;
    trigger.setAttribute("aria-busy","true");
    try{
      const module=await load();
      if(context.valid()&&viewDialogReady(trigger))module.openIssue({...context,trigger});
    }catch{if(context.valid())toast(t("暂时无法打开转移，请重试。","Response transfer could not load. Try again."));}
    finally{if(trigger.isConnected){trigger.disabled=false;trigger.removeAttribute("aria-busy");}}
  };
  const pending=state.responseTransfer;
  if(!pending || pending.path!==context.route || pending.opening)return;
  const open=async()=>{
    if(pending.opening || !context.valid())return;
    pending.opening=true;
    try{
      const module=await load();
      if(!context.valid()||state.responseTransfer!==pending){pending.opening=false;return;}
      if(!viewDialogReady())throw Error();
      module.openClaim({...context,pending,consume:()=>{if(state.responseTransfer===pending)state.responseTransfer=null;}});
    }catch{
      pending.opening=false;
      if(!context.valid())return;
      const root=$("#main .wrap")||$("#main");
      if(!$("#response-transfer-retry")){
        const holder=document.createElement("div");
        holder.className="draft-restored";
        holder.innerHTML='<p role="status">'+esc(t("转移页面暂时未能打开。","Response transfer could not open."))+'</p><button type="button" id="response-transfer-retry" class="btn quiet small">'+esc(t("重试","Try again"))+"</button>";
        root.prepend(holder);
        $("#response-transfer-retry",holder).onclick=()=>{holder.remove();open();};
      }
    }
  };
  open();
}

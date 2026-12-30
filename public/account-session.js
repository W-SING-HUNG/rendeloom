import { t } from "./i18n.js";

const lockName="rendeloom-session-change";
let localTail=Promise.resolve();
const expired=()=>Object.assign(Error(t("此页面已离开，请重新打开后操作。","This page is no longer open. Open it again to continue.")),{code:"stale_context",status:409});
const waiting=()=>Object.assign(Error(t("另一窗口正在更改登录状态，请稍后重试。","Another window is changing the sign-in session. Try again shortly.")),{code:"session_change_busy",status:409});

// Serialize deliberate session-changing requests and their account confirmation
// across cooperating tabs. The authenticated request remains the authority;
// this lock only prevents overlapping Set-Cookie responses from those tabs.
export async function withSessionMutation(valid,action){
  const run=async()=>{
    if(!valid())throw expired();
    return action();
  };
  if(!valid())throw expired();
  const locks=globalThis.navigator?.locks;
  if(!locks?.request){
    // Keep independent actions in this document ordered in environments where
    // Web Locks are unavailable. No storage-based pseudo-global lock is used.
    const next=localTail.then(run,run);
    localTail=next.catch(()=>{});
    return next;
  }
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),30000);
  try{
    return await locks.request(lockName,{mode:"exclusive",signal:controller.signal},async()=>{
      clearTimeout(timer);
      return run();
    });
  }catch(error){
    if(controller.signal.aborted)throw waiting();
    throw error;
  }finally{clearTimeout(timer);}
}

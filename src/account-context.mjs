import { fail } from "./http.mjs";
import { getUser } from "./auth.mjs";

// This is a consistency precondition for the first-party interface, never
// an authentication credential. Legacy requests may omit both headers.
const accountId = /^[a-f0-9]{32}$/;
const group = /^\/api\/(?:polls|series)\/[\w-]{16,64}$/;
const groupCalendar = /^\/api\/(?:polls|series)\/[\w-]{16,64}\/calendar\.ics$/;
const groupBallot = /^\/api\/(?:polls|series)\/[\w-]{16,64}\/ballot$/;
const groupTransfer = /^\/api\/(?:polls|series)\/[\w-]{16,64}\/(?:response-transfer|response-claim)$/;
const bookingType = /^\/api\/book\/[a-f0-9]{32}$/;
const bookingReceipt = /^\/api\/book\/[a-f0-9]{32}\/receipt$/;
const bookingDual = /^\/api\/bookings\/[a-f0-9]{32}\/(?:access|cancel|calendar\.ics|options|reschedule)$/;
const invitePreview = /^\/api\/workspaces\/invitation\/[a-f0-9]{64}$/;
const newSession = /^\/api\/auth\/(?:login|register|recover)$/;

// Unknown API paths remain private-by-default in the modern protocol. In
// particular, new endpoints cannot accidentally inherit a public prefix.
export function requestAccountPolicy(method, path) {
  if ((method === "GET" && path === "/api/me") ||
      (method === "POST" && newSession.test(path))) return "identity";
  if (method === "GET" && group.test(path)) return "invitation";
  if ((method === "GET" && (groupCalendar.test(path) || invitePreview.test(path))) ||
      ((method === "PUT" || method === "DELETE") && groupBallot.test(path)) ||
      (method === "POST" && (groupTransfer.test(path) || bookingReceipt.test(path))) ||
      ((method === "GET" || method === "POST") && bookingType.test(path))) return "visitor";
  if (method === "POST" && bookingDual.test(path)) return "booking-dual";
  return "account";
}
export function accountContextRequired() {
  fail(403, "暂时无法确认操作身份，请重新打开页面后再试。", "account_context_required");
}
export async function resolveAccountContext(req, env) {
  const version = req.headers.get("X-RL-Context"),
    expected = req.headers.get("X-RL-Expected-Account"),
    modern = version !== null,
    policy = requestAccountPolicy(req.method, new URL(req.url).pathname);
  if (modern && version !== "1")
    fail(400, "当前页面版本不兼容，请刷新后重试。", "invalid_account_context_version");
  if(modern || expected!==null){
    const origin=req.headers.get("origin");
    if((origin!==null&&origin!==new URL(req.url).origin)||req.headers.get("sec-fetch-site")==="cross-site")
      fail(403,"请从本站重新操作。","invalid_origin");
  }
  if (expected !== null && expected !== "visitor" && expected !== "observe" && !accountId.test(expected))
    fail(400, "当前账号标识不正确。", "invalid_expected_account");
  if (modern && policy === "identity") {
    if (expected !== null) accountContextRequired();
    return {user:await getUser(req,env),mode:"identity",modern,tag:null};
  }
  if (modern && expected === null) accountContextRequired();
  if (expected === "observe" && policy !== "invitation") accountContextRequired();
  if (expected === "visitor" && !["invitation","visitor","booking-dual"].includes(policy))
    accountContextRequired();
  if (modern && policy === "visitor" && expected !== "visitor") accountContextRequired();
  // Explicit visitor mode never uses the signed-in account as a shortcut.
  // Guest cookies and private receipt keys are verified by their own handlers.
  if (expected === "visitor") return {user:null,mode:"visitor",modern,tag:"none"};
  const bound = expected===null||expected==="observe" ? null : expected;
  const user = await getUser(req,env,{expectedAccount:bound});
  if (bound!==null && user?.id!==bound)
    fail(409, "当前登录账号已改变，请刷新页面。", "account_context_changed");
  return {
    user,mode:bound!==null?"account":expected==="observe"?"observe":"legacy",modern,
    tag:expected===null?null:(user?.id||"none")
  };
}

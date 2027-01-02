import { t as rlText, publicLink } from "./i18n.js";
import { $, bindForm, confirmAction, copy, viewDialogReady } from "./ui.js";
import { focusVisible } from "./mobile-flow.js";

export const invitationLink = token => publicLink("/join/" + encodeURIComponent(token));

// Bound to one mounted team and one authenticated owner. No invitation secret
// is persisted, and accepting or revoking a link never makes it reusable.
export function bindTeamInvitations({
  id, base, api, invite, inScope, loseAccess, denied, getWorkspace, setInvites, redraw,
}) {
  const pane = $("#team-invites"), form = $("#team-invite-form");
  if (!pane || !form) return;
  const canAct = () => inScope() && getWorkspace().workspace.role === "owner" && pane.isConnected && viewDialogReady(pane);
  // The account guard also uses a local 403 for temporarily unknown identity.
  // Only an actual server denial means the owner has lost this workspace.
  const identityUncertain = e => ["account_context_required","account_context_changed","stale_context"].includes(e?.code);
  const accessDenied = e => denied(e) && !identityUncertain(e);
  const controls = () => pane.querySelectorAll("select,button[type=submit],[data-revoke],#team-copy,#team-check-invites");
  const lock = () => {
    for (const el of controls()) el.disabled = invite.busy || (Boolean(invite.unknown) && el.id !== "team-check-invites");
    pane.setAttribute("aria-busy", String(invite.busy));
  };
  lock();
  pane.querySelector("[data-team-jump]").onclick = () => {
    if (canAct()) focusVisible($("#team-activities h2"), {block:"start"});
  };
  const commitView = (selector, message) => {
    const restore = pane.contains(document.activeElement) || document.activeElement === document.body;
    invite.busy = false;
    invite.version++;
    if (!inScope()) return;
    invite.notice = message;
    redraw();
    const target = $(selector);
    if (restore && target && viewDialogReady(target)) focusVisible(target, {block:"nearest",blockMargin:8});
    else if (target && $("#account-check")) {
      const clear = () => {
        window.removeEventListener("popstate", clear);
        window.removeEventListener("rl:account-updated", resume);
      };
      const resume = () => {
        clear();
        queueMicrotask(() => {
          if (target.isConnected && inScope() && viewDialogReady(target) && document.activeElement === document.body)
            focusVisible(target, {block:"nearest",blockMargin:8});
        });
      };
      window.addEventListener("rl:account-updated", resume, {once:true});
      window.addEventListener("popstate", clear, {once:true});
    }
  };
  const start = () => {
    invite.busy = true;
    invite.version++;
    lock();
  };
  const defaultFocus = "#team-invite-form button[type=submit]";
  const couldNotRead = rlText("暂时无法读取邀请列表。请重试。", "The invitation list could not be loaded. Try again.");
  const readRoster = async () => {
    const fresh = await api(base);
    if (!inScope()) return null;
    if (fresh?.workspace?.id !== id || fresh.workspace.role !== "owner") {
      if (fresh?.workspace?.id === id && fresh.workspace.role !== "owner") loseAccess();
      throw Error(couldNotRead);
    }
    if (!Array.isArray(fresh.invites) || fresh.invites.some(row =>
        !row || !/^[a-f0-9]{32}$/.test(row.id) || !["editor","viewer"].includes(row.role) ||
        !Number.isFinite(Date.parse(row.createdAt)) || !Number.isFinite(Date.parse(row.expiresAt))))
      throw Error(couldNotRead);
    return fresh.invites;
  };
  const inactive = rlText("此邀请已不能使用。", "This invitation is no longer active.");
  const createdPending = rlText("邀请已创建。核对后即可复制链接。", "Invitation created. Check its status to copy the link.");
  const creationUnknown = rlText("未收到完整的邀请链接。", "No complete invitation link was received.");
  const requestError = (e, kind) => {
    if (!inScope()) return;
    if (accessDenied(e)) { invite.busy = false; loseAccess(); return; }
    if (!identityUncertain(e) && e.status >= 400 && e.status < 500 && e.status !== 408) {
      commitView(defaultFocus, e.message);
      return;
    }
    invite.unknown = kind;
    commitView("#team-check-invites", kind.action === "create" ? creationUnknown :
      rlText("尚未收到撤销结果。", "The revocation was not confirmed."));
  };
  bindForm(form, async (fd) => {
    if (!canAct() || invite.busy || invite.unknown) return;
    const requested = fd.get("role");
    invite.receipt = null;
    pane.querySelector("#team-invite-url")?.closest(".team-invite")?.remove();
    start();
    try {
      // accountApi verifies the current account after the POST. Its signed-in
      // creation receipt contains the only retrievable copy of the new link.
      const res = await api(base + "/invites", "POST", { role:requested });
      if (!inScope()) return;
      const inv = res?.invitation;
      if (!/^[a-f0-9]{64}$/.test(res?.token || "") || !/^[a-f0-9]{32}$/.test(inv?.id || "") ||
          inv.role !== requested || !Number.isFinite(Date.parse(inv.createdAt)) ||
          !(Date.parse(inv.expiresAt) > Date.parse(inv.createdAt))) throw Error(creationUnknown);
      setInvites([inv,...(getWorkspace().invites || []).filter(i => i.id !== inv.id)]);
      invite.receipt = res;
      // A second tab can revoke or consume the link before a delayed POST
      // response arrives. Keep the one-time receipt only in this closure
      // until an authenticated roster confirms it is still outstanding.
      invite.unknown = {action:"deliver",id:inv.id};
      try {
        const rows = await readRoster();
        if (!rows || !inScope()) return;
        setInvites(rows);
        invite.unknown = null;
        const active = rows.some(i => i.id === inv.id);
        commitView(active ? "#team-copy" : defaultFocus, active ? "" : inactive);
      } catch (e) {
        if (accessDenied(e)) { invite.busy=false;loseAccess(); }
        else commitView("#team-check-invites", createdPending);
      }
    } catch (e) { requestError(e, {action:"create"}); }
  }, { submitDisabled:() => invite.busy || Boolean(invite.unknown) });
  for (const b of pane.querySelectorAll("[data-revoke]")) b.onclick = async () => {
    if (!canAct() || invite.busy || invite.unknown) return;
    const target = b.dataset.revoke;
    const confirmed = await confirmAction(rlText("撤销此邀请？", "Revoke this invitation?"),
      rlText("撤销后，尚未加入的人不能再通过该链接加入。", "Anyone who has not joined will no longer be able to use this link."),
      rlText("撤销邀请", "Revoke invitation"));
    if (!confirmed || !canAct() || invite.busy || invite.unknown) return;
    start();
    try {
      const result = await api(base + "/invites/" + encodeURIComponent(target), "DELETE");
      if (!inScope()) return;
      if (result?.ok !== true) throw Error(couldNotRead);
      setInvites(getWorkspace().invites.filter(i => i.id !== target));
      if (invite.receipt?.invitation.id === target) invite.receipt = null;
      commitView(defaultFocus, rlText("邀请已撤销。", "Invitation revoked."));
    } catch (e) { requestError(e, {action:"revoke",id:target}); }
  };
  const check = $("#team-check-invites",pane);
  if (check) check.onclick = async () => {
    if (!canAct() || invite.busy || !invite.unknown) return;
    const attempted = invite.unknown;
    start();
    try {
      const rows = await readRoster();
      if (!rows || !inScope()) return;
      setInvites(rows);
      invite.unknown = null;
      const remaining = rows.some(i => i.id === attempted.id);
      if (attempted.action === "deliver") {
        const active = Boolean(remaining && invite.receipt?.invitation.id === attempted.id);
        commitView(active ? "#team-copy" : defaultFocus, active ? "" : inactive);
        return;
      }
      commitView(attempted.action === "revoke" && remaining ? '[data-revoke="'+attempted.id+'"]' : defaultFocus,
        attempted.action === "create"
          ? rows.length ? rlText("邀请列表已更新。如有未取得链接的邀请，可撤销后重新生成。", "Invitation list updated. Revoke any invitation without a link before creating a replacement.") :
             rlText("当前没有未使用的邀请。", "There are no outstanding invitations.")
          : remaining ? rlText("此邀请仍然有效。", "This invitation is still active.") :
            rlText("此邀请已不能使用。", "This invitation is no longer active."));
    } catch (e) {
      if (accessDenied(e)) { invite.busy=false;loseAccess(); }
      else commitView("#team-check-invites", couldNotRead);
    }
  };
  const copyButton = $("#team-copy",pane);
  if (copyButton) copyButton.onclick = async () => {
    if (!canAct() || invite.busy || invite.unknown || !invite.receipt) return;
    const wanted = invite.receipt;
    start();
    try {
      const rows = await readRoster();
      if (!rows || !canAct() || invite.receipt !== wanted) return;
      setInvites(rows);
      if (!rows.some(i => i.id === wanted.invitation.id)) {
        invite.receipt = null;
        commitView(defaultFocus, inactive);
      } else {
        await copy(invitationLink(wanted.token));
      }
    } catch (e) {
      if (accessDenied(e)) loseAccess();
      else if (inScope()) {
        invite.unknown = {action:"deliver",id:wanted.invitation.id};
        commitView("#team-check-invites", couldNotRead);
      }
    } finally {
      invite.busy=false;invite.version++;
      if (pane.isConnected) {
        lock();
        if (viewDialogReady(copyButton) && document.activeElement === document.body)
          focusVisible(copyButton, {block:"nearest",blockMargin:8});
      }
      else if (inScope() && $("#team-invites")?.getAttribute("aria-busy") === "true") redraw();
    }
  };
}

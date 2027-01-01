import { t as rlText, publicLink, localizedValues } from "./i18n.js";
import { activityCounts, activityMode, activityLabel } from "./activity-overview.js";
import { eventLabel } from "./lifecycle-ui.js";
import { focusVisible } from "./mobile-flow.js";
import {
  $,
  $$,
  put,
  ic,
  kicker,
  esc,
  accountApi,
  visitorApi,
  state,
  go,
  bindForm,
  errbox,
  toast,
  linkButton,
  dt,
  TZ,
  durationLabel,
  copy,
  confirmAction,
  viewDialogReady,
} from "./ui.js";

const labels = localizedValues(() => ({
  owner: rlText("所有者", "Owner"),
  editor: rlText("编辑者", "Editor"),
  viewer: rlText("查看者", "Viewer"),
}));
const roleName = (r) => labels()[r] || rlText("成员", "Member");
const tag = (r) =>
  '<span class="team-role" data-role="' +
  esc(r) +
  '">' +
  esc(roleName(r)) +
  "</span>";
const route = (id) => "/workspaces/" + encodeURIComponent(id);
const endpoint = (id) => "/api" + route(id);
const formatted = (v) => {
  const s = typeof v === "number" && v < 1e12 ? v * 1000 : v;
  try {
    return dt(s, undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return "";
  }
};
const initial = (s) => esc([...String(s || rlText("团", "T"))][0]);
const empty = (msg, icon = "group") =>
  '<div class="team-empty">' + ic(icon, 26) + "<p>" + esc(msg) + "</p></div>";
const card = (w) =>
  '<a class="team-space" href="' +
  route(w.id) +
  '"><span class="team-emblem" aria-hidden="true">' +
  initial(w.name) +
  '</span><div class="team-info"><strong>' +
  esc(w.name) +
  "</strong><small>" +
  esc(
    w.createdAt
      ? rlText("创建于 ", "Created ") + formatted(w.createdAt)
      : rlText("团队空间", "Team spaces"),
  ) +
  "</small></div><span>" +
  tag(w.role) +
  " " +
  ic("right", 16) +
  "</span></a>";
const roleOptions = (role = "editor") =>
  ["editor", "viewer"]
    .map(
      (r) =>
        '<option value="' +
        r +
        '"' +
        (role === r ? " selected" : "") +
        ">" +
        roleName(r) +
        "</option>",
    )
    .join("");
const invitationLink = (token) =>
  publicLink("/join/" + encodeURIComponent(token));
const nameInput = (v = "") =>
  rlText(
    '<label>空间名称<input name="name" required maxlength="80" value="',
    '<label>Space name<input name="name" required maxlength="80" value="',
  ) +
  esc(v) +
  rlText(
    '" placeholder="例如：周末读书会"></label>',
    '" placeholder="e.g. Weekend book club"></label>',
  );
function nativeButton(title, klass = "quiet", icon = "plus") {
  return (
    '<button type="submit" class="btn ' +
    klass +
    '">' +
    esc(title) +
    " " +
    ic(icon, 16) +
    "</button>"
  );
}
async function action(b, fn, valid) {
  if (b.disabled) return;
  b.disabled = true;
  try {
    await fn();
  } catch (e) {
    if (valid()) toast(e.message);
  } finally {
    if (b.isConnected) b.disabled = false;
  }
}
function restoreFocus(sel) {
  const e = $(sel);
  if (e?.isConnected) e.focus({ preventScroll: true });
}

/** A space is not a guest invitation. Only authenticated members have access. */
export async function renderWorkspaces(valid = () => true) {
  const api = accountApi(valid);
  const { workspaces } = await api("/api/workspaces");
  if (!valid()) return;
  put(
    '<section class="wrap page team-page"><div class="page-heading"><div>' +
      kicker(rlText("协同组织", "Organize together")) +
      rlText(
        '<h1>团队空间</h1><p class="team-lead">为常在一起的人留一个空间。把活动集中管理，让组织工作可以交给其他成员。</p></div><div class="team-actions">',
        '<h1>Team spaces</h1><p class="team-lead">Create a space for the people you meet regularly. Manage activities together and share the work with other members.</p></div><div class="team-actions">',
      ) +
      (workspaces.length
        ? '<button class="btn primary" type="button" id="team-create-focus">' +
          ic("plus") + " " + rlText("创建空间", "Create a space") + '</button>'
        : "") +
      '<button class="btn quiet" type="button" id="team-find">' +
      ic("link") +
      rlText(' 加入空间</button>', ' Join a space</button>') +
      '</div></div><div class="team-grid' + (workspaces.length ? '' : ' team-welcome') + '">' +
      (workspaces.length
        ? '<div class="team-stack"><section class="panel"><div class="panel-heading"><div><h2>' +
          rlText('你的空间', 'Your spaces') + '</h2><p>' + workspaces.length +
          rlText(' 个团队空间', workspaces.length === 1 ? ' team space' : ' team spaces') +
          '</p></div></div><div class="team-space-list">' + workspaces.map(card).join('') + '</div></section></div>'
        : '') +
      '<div class="team-stack"><section class="panel"><h2>' +
      (workspaces.length ? rlText('创建空间', 'Create a space') : rlText('创建第一个团队空间', 'Create your first team space')) +
      '</h2><p>' +
      rlText('给团队取个名字。创建后，就能邀请成员一起安排活动。', 'Name your space, then invite people to plan activities together.') +
      '</p><form id="team-create">' +
      nameInput() +
      errbox +
      nativeButton(rlText("创建空间", "Create space"), "primary", "plus") +
      rlText(
        '</form></section><section class="panel" id="team-join-box"><h2>持邀请加入</h2><p>收到其他组织者的空间邀请？粘贴他们发来的邀请链接。</p><form id="team-join"><label>空间邀请链接<input name="link" required spellcheck="false" autocomplete="off" placeholder="粘贴邀请链接"></label>',
        '</form></section><section class="panel" id="team-join-box"><h2>Join with an invitation</h2><p>Received a space invitation from another organizer? Paste their link here.</p><form id="team-join"><label>Space invitation link<input name="link" required spellcheck="false" autocomplete="off" placeholder="Paste invitation link"></label>',
      ) +
      errbox +
      nativeButton(rlText("查看邀请", "View invitation"), "quiet", "right") +
      "</form></section></div></div></section>",
    rlText("团队空间", "Team spaces"),
  );
  bindForm($("#team-create"), async (fd) => {
    const name = String(fd.get("name") || "").trim();
    if (!name) throw Error(rlText("请填写空间名称。", "Enter a space name."));
    const { workspace } = await api("/api/workspaces", "POST", { name });
    if (valid()) {
      toast(rlText("团队空间已创建", "Team space created"));
      go(route(workspace.id));
    }
  });
  bindForm($("#team-join"), async (fd) => {
    const v = String(fd.get("link") || "").trim();
    let u;
    try {
      u = new URL(v, location.origin);
    } catch {
      throw Error(
        rlText("请粘贴完整邀请链接。", "Paste the complete invitation link."),
      );
    }
    const m = /^\/join\/([A-Za-z0-9_-]{16,128})\/?$/.exec(u.pathname);
    if (u.origin !== location.origin || !m)
      throw Error(
        rlText(
          "请输入本网站的团队空间邀请链接。",
          "Enter a team-space invitation link from this website.",
        ),
      );
    if (valid()) {
      const explicit = u.searchParams.get("lang");
      go(
        "/join/" +
          m[1] +
          (["en", "zh", "zh-CN"].includes(explicit)
            ? "?lang=" + encodeURIComponent(explicit)
            : ""),
      );
    }
  });
  $("#team-create-focus")?.addEventListener("click", () => {
    const f = $("#team-create");
    f.scrollIntoView({ block: "nearest" });
    $("input", f).focus({ preventScroll: true });
  });
  $("#team-find").onclick = () => {
    const f = $("#team-join-box");
    f.scrollIntoView({ block: "nearest" });
    $("input", f).focus({ preventScroll: true });
  };
}

export async function renderWorkspace(id, valid = () => true) {
  const api = accountApi(valid);
  const base = endpoint(id);
  let current = await api(base),
    generated = null,
    showArchived = false,
    activitySerial = 0,
    accessLost = false;
  if (!valid()) return;
  const scopeUser = state.user?.id, remembered=state.navigationDraft?.take("workspace-list");
  showArchived=remembered?.archived===true;
  state.captureDraft={owner:scopeUser,read(){
    return showArchived?{kind:"workspace-list",value:{archived:true}}:null;
  }};
  const cache = { polls: null, series: null };
  const errors = { polls: "", series: "" };
  const signatures = new WeakMap();
  const uncertainRoles = new Set();
  let roleOperation = false;
  const inScope = () => valid() && !accessLost && state.user?.id === scopeUser;
  const denied = (e) => [401, 403, 404].includes(e?.status);
  const lockMembership = value => {
    roleOperation = value;
    for (const control of $$("[data-member-role],[data-remove]")) {
      if (value && !control.disabled) {
        control.disabled = true;
        control.dataset.roleLocked = "";
      } else if (!value && control.hasAttribute("data-role-locked")) {
        control.disabled = false;
        delete control.dataset.roleLocked;
      }
    }
  };
  function clearCache() {
    cache.polls = cache.series = null;
    errors.polls = errors.series = "";
  }
  function loseAccess() {
    if (!inScope()) return;
    accessLost = true;
    activitySerial++;
    clearCache();
    generated = null;
    current = null;
    put(
      '<section class="wrap narrow page"><div class="panel" role="alert"><h1>' +
      rlText("无法继续查看这个团队空间", "This team space is no longer available") +
      "</h1><p>" +
      rlText("空间或你的访问权限已变化。返回团队空间，查看仍可访问的内容。", "The space or your access has changed. Return to your team spaces to see what is still available.") +
      "</p>" + linkButton("/workspaces", rlText("返回团队空间", "Back to team spaces"), "right") + "</div></section>",
      rlText("团队空间", "Team spaces"),
    );
  }
  async function reload(focus = "",newInvite=null) {
    if (!inScope()) return;
    const beforeRole = current.workspace.role;
    try {
      const fresh = await api(base);
      if (!inScope()) return;
      if (fresh.workspace.role !== beforeRole) clearCache();
      if(newInvite){await api.verify();if(!inScope())return;generated=newInvite;}
      current = fresh;
      uncertainRoles.clear();
      draw();
      if (focus) restoreFocus(focus);
    } catch (e) {
      if (denied(e)) loseAccess();
      else throw e;
    }
  }
  function draw() {
    if (!inScope()) return;
    const { workspace: w, members, invites = [] } = current,
      owner = w.role === "owner",
      self = state.user?.id,
      writer = owner || w.role === "editor";
    if (
      generated &&
      owner &&
      !invites.some((i) => i.id === generated.invitation.id)
    )
      generated = null;
    const memberMarkup = members
      .map((m) => {
        const mine = m.id === self,
          manageable = owner && m.role !== "owner" && !mine,
          uncertain = uncertainRoles.has(m.id);
        const badge = uncertain
          ? '<span class="team-role team-role-unavailable">' +
            esc(rlText("角色暂时无法读取","Role unavailable")) + '</span>'
          : tag(m.role);
        return (
          '<div class="team-row"><span class="team-member-initial" aria-hidden="true">' +
          initial(m.name) +
          '</span><div class="team-info' + (manageable ? " team-member-managed" : "") +
          '"><strong>' + esc(m.name) +
          (mine ? rlText(' <small class="team-self">（你）</small>',
            ' <small class="team-self"> (you)</small>') : "") +
          "</strong>" + (manageable ? badge : "") + "</div>" +
          (manageable
            ? '<div class="team-role-controls"><button type="button" class="btn quiet small" data-member-role="' +
              esc(m.id) + '" aria-label="' +
              esc((uncertain ? rlText("刷新角色：","Refresh role for ") :
                rlText("更改角色：","Change role for ")) + m.name) + '"' +
              (uncertain ? "" : ' aria-haspopup="dialog"') + ">" +
              esc(uncertain ? rlText("刷新角色","Refresh role") : rlText("更改角色","Change role")) +
              '</button><button type="button" class="btn quiet small" data-remove="' +
              esc(m.id) +
              rlText('">移除</button></div>', '">Remove</button></div>')
            : badge) +
          "</div>"
        );
      })
      .join("");
    const inviteMarkup = invites
      .map(
        (inv) =>
          '<div class="team-row"><div class="team-info"><strong>' +
          roleName(inv.role) +
          rlText(
            "邀请</strong><small>发出 ",
            " invitation</strong><small>Sent ",
          ) +
          esc(formatted(inv.createdAt)) +
          " · " +
          esc(formatted(inv.expiresAt)) +
          rlText(
            ' 到期</small></div><button type="button" class="btn quiet small" data-revoke="',
            ' expires</small></div><button type="button" class="btn quiet small" data-revoke="',
          ) +
          esc(inv.id) +
          rlText('">撤销</button></div>', '">Revoke</button></div>'),
      )
      .join("");
    const backToActivities = '<button type="button" class="btn quiet small team-back-activities" data-team-jump="team-activities" aria-controls="team-activities">' + ic("back", 16) + " " + rlText("返回活动", "Back to activities") + "</button>";
    const inviteForm = owner
      ? '<section class="panel" id="team-invites"><h2>' + rlText("邀请同伴", "Invite a teammate") + "</h2>" + backToActivities +
        rlText(
          '<p>为一位同伴生成独立邀请。链接七天内有效，受邀者登录并确认后使用即失效。</p><form id="team-invite-form" class="team-invite-form"><label>加入后的角色<select name="role">',
          '<p>Create a unique invitation for one person. It is valid for seven days and expires as soon as the invitee signs in and accepts.</p><form id="team-invite-form" class="team-invite-form"><label>Role upon joining<select name="role">',
        ) +
        roleOptions() +
        rlText(
          '</select></label><p class="hint">编辑者负责活动协作；查看者只能查看。所有者管理空间和成员。</p>',
          '</select></label><p class="hint">Editors collaborate on activities; viewers have read-only access. Owners manage the space and its members.</p>',
        ) +
        errbox +
        nativeButton(
          rlText("生成邀请链接", "Create invitation link"),
          "primary",
          "link",
        ) +
        "</form>" +
        (generated
          ? rlText(
              '<div class="team-invite" role="status"><strong>邀请链接已生成</strong><p>复制并发给准备加入的人。链接仅可用一次，只在生成时显示。</p><label>邀请地址<input id="team-invite-url" readonly spellcheck="false" value="',
              '<div class="team-invite" role="status"><strong>Invitation link created</strong><p>Copy and send to the person you want to invite. This single-use link is shown only when created.</p><label>Invitation URL<input id="team-invite-url" readonly spellcheck="false" value="',
            ) +
            esc(invitationLink(generated.token)) +
            '"></label><div class="team-actions"><button class="btn primary small" type="button" id="team-copy">' +
            ic("link", 16) +
            rlText(
              " 复制链接</button></div><small>到期时间：",
              " Copy link</button></div><small>Expires: ",
            ) +
            esc(formatted(generated.invitation.expiresAt)) +
            "</small></div>"
          : "") +
        rlText(
          '<h3 class="team-subheading">已发出的邀请</h3>',
          '<h3 class="team-subheading">Outstanding invitations</h3>',
        ) +
        (inviteMarkup ||
          rlText(
            '<p class="hint">当前没有邀请。</p>',
            '<p class="hint">No outstanding invitations.</p>',
          )) +
        "</section>"
      : "";
    const teamActions = owner
      ? rlText(
          '<section class="panel"><h2>空间设置</h2><form id="team-rename">',
          '<section class="panel"><h2>Space settings</h2><form id="team-rename">',
        ) +
        nameInput(w.name) +
        errbox +
        nativeButton(rlText("保存名称", "Save name"), "quiet", "save") +
        rlText(
          '</form><details class="team-danger"><summary>删除空间</summary><p>邀请链接和空间成员关系将被移除。成员原先发起的活动会回到各自的个人工作台。</p><button class="btn danger-btn" type="button" id="team-delete">删除团队空间</button></details></section>',
          '</form><details class="team-danger"><summary>Delete space</summary><p>Invitations and team memberships will be removed. Activities originally created by members return to their respective personal workspaces.</p><button class="btn danger-btn" type="button" id="team-delete">Delete team space</button></details></section>',
        )
      : rlText(
          '<section class="panel"><h2>成员操作</h2><p>不再属于这个团队时，可以退出空间。</p><button class="btn quiet" type="button" id="team-leave">退出空间</button></section>',
          '<section class="panel"><h2>Membership actions</h2><p>Leave the space if you no longer belong to this team.</p><button class="btn quiet" type="button" id="team-leave">Leave space</button></section>',
        );
    put(
      rlText(
        '<section class="wrap page team-page"><div class="crumb"><a href="/workspaces">团队空间</a> / ',
        '<section class="wrap page team-page"><div class="crumb"><a href="/workspaces">Team spaces</a> / ',
      ) +
        esc(w.name) +
        '</div><div class="page-heading"><div><div class="team-titleline"><span class="team-emblem" aria-hidden="true">' +
        initial(w.name) +
        "</span><div><h1>" +
        esc(w.name) +
        "</h1><span>" +
        tag(w.role) +
        rlText(
          "</span></div></div><p>成员按各自角色查看或管理空间中的活动。</p></div>",
          "</span></div></div><p>Members view or manage activities according to their roles.</p></div>",
        ) +
        (writer
          ? '<div class="team-actions">' +
            linkButton(
              "/new?workspace=" + encodeURIComponent(w.id),
              rlText("发起团队邀约", "Create team group poll"),
              "plus",
            ) +
            linkButton(
              "/series/new?workspace=" + encodeURIComponent(w.id),
              rlText("安排系列活动", "Plan a series"),
              "plus",
              "quiet",
            ) +
            "</div>"
          : "") +
        '</div><nav class="team-section-links" aria-label="' + esc(rlText("团队快捷入口", "Team shortcuts")) + '"><button type="button" class="btn quiet small" data-team-jump="team-members" aria-controls="team-members">' + ic("group",16) + " " + rlText("成员", "Members") + "</button>" +
        (owner ? '<button type="button" class="btn quiet small" data-team-jump="team-invites" aria-controls="team-invites">' + ic("link",16) + " " + rlText("邀请同伴", "Invite teammate") + "</button>" : "") + "</nav>" +
        rlText(
          '<div class="team-grid"><div class="team-stack"><div class="team-filter"><div class="tabs" role="group" aria-label="团队活动范围"><button type="button" data-team-archived="false" aria-pressed="',
          '<div class="team-grid"><div class="team-stack"><div class="team-filter"><div class="tabs" role="group" aria-label="Team activity scope"><button type="button" data-team-archived="false" aria-pressed="',
        ) +
        !showArchived +
        rlText(
          '">当前活动<span class="activity-status-count" id="team-current-count" hidden></span></button><button type="button" data-team-archived="true" aria-pressed="',
          '">Current activities<span class="activity-status-count" id="team-current-count" hidden></span></button><button type="button" data-team-archived="true" aria-pressed="',
        ) +
        showArchived +
        rlText(
          '">查看归档<span class="activity-status-count" id="team-archived-count" hidden></span></button></div><div class="team-activity-states" id="team-activity-states" hidden></div><p class="hint" id="team-activity-update" role="status"></p><p class="hint" id="team-archive-hint"',
          '">View archived<span class="activity-status-count" id="team-archived-count" hidden></span></button></div><div class="team-activity-states" id="team-activity-states" hidden></div><p class="hint" id="team-activity-update" role="status"></p><p class="hint" id="team-archive-hint"',
        ) +
        (showArchived ? "" : " hidden") +
        rlText(
          '>归档只整理工作台，已定时间和原邀请链接保持不变。</p></div><section class="panel" id="team-activities"><div class="panel-heading"><div><h2>团队邀约</h2><p>这里集中查看这个空间中的活动。</p></div></div><div id="team-poll-list">',
          '>Archiving only organizes the workspace. Confirmed times and original invitation links stay unchanged.</p></div><section class="panel" id="team-activities"><div class="panel-heading"><div><h2>Team group polls</h2><p>View polls belonging to this space.</p></div></div><div id="team-poll-list">',
        ) +
        empty(rlText("正在读取团队邀约…", "Loading team polls…"), "calendar") +
        rlText(
          '</div></section><section class="panel" id="team-series"><div class="panel-heading"><div><h2>系列活动</h2><p>一起安排多场相聚的时间。</p></div></div><div id="team-series-list">',
          '</div></section><section class="panel" id="team-series"><div class="panel-heading"><div><h2>Series plans</h2><p>Choose times for multiple get-togethers.</p></div></div><div id="team-series-list">',
        ) +
        empty(
          rlText("正在读取系列活动…", "Loading series plans…"),
          "calendar",
        ) +
        '</div></section><section class="panel" id="team-members"><div class="panel-heading"><div><h2>' + rlText("成员","Members") + "</h2>" + backToActivities + "<p>" +
        members.length +
        rlText(
          " 人 · 所有者 ",
          members.length === 1 ? " member · Owner: " : " members · Owner: ",
        ) +
        esc(
          w.ownerName || members.find((x) => x.role === "owner")?.name || "",
        ) +
        "</p></div></div>" +
        memberMarkup +
        '</section></div><div class="team-stack">' +
        inviteForm +
        teamActions +
        "</div></div></section>",
      w.name,
    );
    $$("[data-team-jump]").forEach((b) => b.addEventListener("click", () => {
      if (!inScope()) return;
      const section = document.getElementById(b.dataset.teamJump);
      focusVisible(section?.querySelector("h2"), { block: "start" });
    }));
    if (writer && $("#team-invite-form"))
      bindForm($("#team-invite-form"), async (fd) => {
        const res = await api(base + "/invites", "POST", {
          role: fd.get("role"),
        });
        if (!valid()) return;
        await reload("#team-copy",res);
        if(inScope())toast(rlText("邀请链接已生成", "Invitation link created"));
      });
    $("#team-copy")?.addEventListener("click", async()=>{
      const currentInvite=generated;
      try{await api.verify();if(inScope()&&generated===currentInvite)await copy(invitationLink(currentInvite.token));}
      catch(error){if(inScope())toast(error.message);}
    });
    if ($("#team-rename"))
      bindForm($("#team-rename"), async (fd) => {
        const name = String(fd.get("name") || "").trim();
        if (!name)
          throw Error(rlText("请填写空间名称。", "Enter a space name."));
        await api(base, "PUT", { name });
        if (valid()) {
          await reload();
          toast(rlText("空间名称已更新", "Space name updated"));
        }
      });
    $$("[data-member-role]").forEach((b) => {
      b.onclick = async () => {
        const member = members.find(x => x.id === b.dataset.memberRole);
        if (!member || !inScope() || w.role !== "owner" || roleOperation || b.disabled ||
            !viewDialogReady(b)) return;
        const target = '[data-member-role="' + CSS.escape(member.id) + '"]';
        const focus = () => {
          if (inScope()) focusVisible($(target) || $("#team-members h2"), {block:"nearest",blockMargin:8});
        };
        if (uncertainRoles.has(member.id)) {
          const text = b.textContent;
          lockMembership(true);
          b.setAttribute("aria-busy","true");
          b.textContent = rlText("正在刷新…","Refreshing…");
          try { await reload(); }
          catch (e) { if (inScope()) toast(e.message); }
          finally {
            if (inScope()) {
              lockMembership(false);
              if (b.isConnected) { b.textContent = text; b.removeAttribute("aria-busy"); }
              focus();
            }
          }
          return;
        }
        const next = member.role === "viewer" ? "editor" : "viewer";
        const permission = next === "editor"
          ? rlText("编辑者可以创建和管理这个空间中的活动，但不能管理成员或空间设置。",
            "Editors can create and manage activities in this space, but cannot manage members or space settings.")
          : rlText("查看者仍可查看空间中的活动，但不能创建或管理这些活动。",
            "Viewers can still view activities in this space, but cannot create or manage them.");
        const originalLabel = b.textContent;
        let approved = false, attempted = false, returnFocus = false;
        lockMembership(true);
        try {
          approved = await confirmAction(
            rlText("更改成员角色？","Change member role?"),
            member.name + " · " + roleName(member.role) + " → " + roleName(next) + rlText("。 ", ". ") + permission,
            next === "editor" ? rlText("设为编辑者","Make editor") : rlText("设为查看者","Make viewer"),
          );
          if (!approved || !inScope() || !b.isConnected) return;
          b.setAttribute("aria-busy","true");
          b.textContent = rlText("正在更新…","Updating…");
          // The confirmation describes the exact member and before/after roles.
          // If the roster was changed elsewhere, show the new state and require
          // a fresh decision rather than applying the stale confirmation.
          const fresh = await api(base);
          if (!inScope() || !b.isConnected) return;
          const latest = fresh.members.find(x => x.id === member.id);
          if (fresh.workspace.role !== "owner" || !latest ||
              latest.role !== member.role || latest.name !== member.name) {
            if (fresh.workspace.role !== current.workspace.role) clearCache();
            current = fresh;
            uncertainRoles.clear();
            draw();
            returnFocus = true;
            toast(rlText("成员信息已变化，请核对当前角色。","Member information changed. Review the current role."));
            return;
          }
          attempted = true;
          await api(base + "/members/" + encodeURIComponent(member.id), "PUT",
            { role: next, expectedRole: member.role });
          if (!inScope()) return;
          // Acknowledged writes stay acknowledged even if refreshing the
          // surrounding list fails. Never return to the pre-save role.
          current = {...current, members:current.members.map(x => x.id === member.id ? {...x,role:next} : x)};
          try {
            await reload();
            if (inScope()) {
              returnFocus = true;
              const recorded = current.members.find(x => x.id === member.id);
              toast(recorded?.role === next
                ? rlText("成员角色已更新","Member role updated")
                : rlText("成员列表已更新，请核对当前角色。","Member list updated. Review the current role."));
            }
          } catch {
            if (inScope()) {
              draw();
              returnFocus = true;
              toast(rlText("角色已保存，暂时无法刷新其他成员资料。","Role saved. Other member details could not refresh."));
            }
          }
        } catch (e) {
          if (!inScope()) return;
          if (!attempted) {
            if (denied(e)) loseAccess();
            else toast(e.message);
            return;
          }
          // A failed transport may have delivered the request. Reconcile
          // against the actual roster before showing any final role.
          try {
            await reload();
            if (!inScope()) return;
            returnFocus = true;
            const actual = current.members.find(x => x.id === member.id);
            toast(actual?.role === next
              ? rlText("成员当前角色已为","Current member role: ") + roleName(next)
              : e.message);
          } catch {
            if (!inScope()) return;
            uncertainRoles.add(member.id);
            draw();
            returnFocus = true;
            toast(rlText("无法读取当前角色，请刷新后再更改。","Could not read the current role. Refresh before changing it."));
          }
        } finally {
          if (inScope()) {
            lockMembership(false);
            if (b.isConnected) {
              b.removeAttribute("aria-busy");
              b.textContent = originalLabel;
            }
            if (returnFocus || (b.isConnected && (!approved || document.activeElement === document.body))) focus();
          }
        }
      };
    });
    $$("[data-remove]").forEach(
      (b) =>
        (b.onclick = async () => {
          const member = members.find((x) => x.id === b.dataset.remove);
          if (
            !member ||
            !(await confirmAction(
              rlText("移除成员？", "Remove this member?"),
              rlText("移除后，", "After removal, ") +
                member.name +
                rlText(
                  " 将不能进入团队空间。该成员此前共享的活动仍保留在团队中。",
                  " will no longer have access to the space. Activities they previously shared remain with the team.",
                ),
              rlText("确认移除", "Confirm removal"),
            ))
          )
            return;
          await action(
            b,
            async () => {
              await api(
                base + "/members/" + encodeURIComponent(member.id),
                "DELETE",
              );
              if (valid()) {
                await reload();
                toast(rlText("成员已移除", "Member removed"));
              }
            },
            valid,
          );
        }),
    );
    $$("[data-revoke]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (
            !(await confirmAction(
              rlText("撤销此邀请？", "Revoke this invitation?"),
              rlText(
                "撤销后，尚未加入的人不能再通过该链接加入。",
                "Anyone who has not joined will no longer be able to use this link.",
              ),
              rlText("撤销邀请", "Revoke invitation"),
            ))
          )
            return;
          await action(
            b,
            async () => {
              await api(
                base + "/invites/" + encodeURIComponent(b.dataset.revoke),
                "DELETE",
              );
              if (valid()) {
                if (generated?.invitation.id === b.dataset.revoke)
                  generated = null;
                await reload();
                toast(rlText("邀请已撤销", "Invitation revoked"));
              }
            },
            valid,
          );
        }),
    );
    const del = $("#team-delete");
    if (del)
      del.onclick = async () => {
        if (
          !(await confirmAction(
            rlText("删除这个团队空间？", "Delete this team space?"),
            rlText(
              "团队成员将失去空间访问权限，原有活动回到各自发起人的个人工作台。",
              "Team members lose access to the space. Existing activities return to their original creators' personal workspaces.",
            ),
            rlText("删除空间", "Delete space"),
          ))
        )
          return;
        await action(
          del,
          async () => {
            await api(base, "DELETE");
            if (valid()) {
              toast(rlText("团队空间已删除", "Team space deleted"));
              go("/workspaces");
            }
          },
          valid,
        );
      };
    const leave = $("#team-leave");
    if (leave)
      leave.onclick = async () => {
        if (
          !(await confirmAction(
            rlText("退出这个团队空间？", "Leave this team space?"),
            rlText(
              "退出后你将不能管理空间中原先共享的活动；它们仍留在团队。可先把自己创建的活动移回个人，再退出空间。",
              "You will no longer manage previously shared activities in this space; they remain with the team. You can move your own activities to personal before leaving.",
            ),
            rlText("确认退出", "Confirm departure"),
          ))
        )
          return;
        await action(
          leave,
          async () => {
            await api(base + "/members/" + encodeURIComponent(self), "DELETE");
            if (valid()) {
              toast(rlText("已退出空间", "Space left"));
              go("/workspaces");
            }
          },
          valid,
        );
      };
    $$("[data-team-archived]").forEach(
      (b) =>
        (b.onclick = () => {
          const next = b.dataset.teamArchived === "true";
          if (next === showArchived) return;
          showArchived = next;
          $$("[data-team-archived]").forEach((x) =>
            x.setAttribute("aria-pressed", String(x === b)),
          );
          $("#team-archive-hint").hidden = !showArchived;
          void listActivities(w, true);
        }),
    );
    if (roleOperation) lockMembership(true);
    return listActivities(w);
  }
  const lists = [
    { key: "polls", path: "/api/polls", selector: "#team-poll-list", link: "/p/" },
    { key: "series", path: "/api/series", selector: "#team-series-list", link: "/s/" },
  ];
  function renderSummary(refreshing = false) {
    const update = $("#team-activity-update"),
      states = $("#team-activity-states");
    if (!update || !states) return;
    const complete = cache.polls !== null && cache.series !== null;
    const stale = Boolean(errors.polls || errors.series);
    const counts = complete ? activityCounts([...cache.polls, ...cache.series]) : null;
    for (const [id, count] of [
      ["#team-current-count", counts?.all],
      ["#team-archived-count", counts?.archived],
    ]) {
      const node = $(id);
      if (!node) continue;
      node.hidden = count === undefined;
      node.textContent = count === undefined ? "" : String(count);
    }
    states.hidden = !counts || counts.all === 0 || showArchived;
    states.innerHTML = states.hidden ? "" : ["open", "closed", "final"].map(
      (mode) => '<span class="team-state-count"><span>' +
        esc(activityLabel(mode)) + '</span><strong>' +
        counts[mode] + "</strong></span>",
    ).join("");
    update.textContent = stale && complete
      ? rlText("活动暂未刷新，显示上次读取的数据。", "Couldn't refresh activities. Showing the last loaded data.")
      : refreshing && complete
        ? rlText("正在刷新活动…", "Refreshing activities…")
        : "";
  }
  function activityRow(p, link) {
    const mode = activityMode(p);
    const meta = [];
    if (Number.isFinite(p.sessionCount)) meta.push(p.sessionCount + rlText(" 场", " sessions"));
    if (Number.isFinite(p.duration)) meta.push(durationLabel(p.duration));
    const count = Number(p.responseCount || 0);
    meta.push(count + rlText(" 人已回应", count === 1 ? " response" : " responses"));
    if (mode === "archived") meta.push(eventLabel(p));
    const deadline = mode === "open" && p.replyDeadline
      ? rlText("截止：", "Deadline: ") + dt(p.replyDeadline, TZ, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", hourCycle:"h23", timeZoneName:"short" })
      : "";
    return '<a class="team-poll-card activity-list-row" href="' +
      link + encodeURIComponent(p.id) +
      '"><span class="tile-icon" aria-hidden="true">' + ic("calendar", 23) +
      '</span><span class="tile-main team-info"><strong>' + esc(p.title) +
      '</strong><span class="activity-meta">' +
      meta.map((m) => "<span>" + esc(m) + "</span>").join("") +
      (deadline ? '<span class="activity-deadline">' + esc(deadline) + "</span>" : "") +
      '</span></span><span class="pill ' + mode + '">' + esc(activityLabel(mode)) +
      "</span>" + ic("right", 16) + "</a>";
  }
  function renderList(spec, w, refreshing) {
    const host = $(spec.selector);
    if (!host) return;
    const pool = cache[spec.key], error = errors[spec.key];
    host.setAttribute("aria-busy", String(refreshing));
    const items = pool?.filter((p) => Boolean(p.archived) === showArchived);
    const signature = JSON.stringify([showArchived, items, error]);
    if (signatures.get(host) === signature) return;
    signatures.set(host, signature);
    const focused = host.contains(document.activeElement) ? document.activeElement.closest("a")?.getAttribute("href") : null;
    const retryFocused = host.contains(document.activeElement) && document.activeElement.matches("[data-team-retry]");
    const emptyText = showArchived
      ? spec.key === "polls"
        ? rlText("没有已归档的团队邀约。", "No archived team group polls.")
        : rlText("没有已归档的系列活动。", "No archived series plans.")
      : spec.key === "polls"
        ? rlText("暂无团队邀约。", "No team group polls yet.")
        : rlText("暂无系列活动。", "No series plans yet.");
    const contents = items === undefined
      ? error ? "" : empty(rlText("正在读取活动…", "Loading activities…"), "calendar")
      : items.length ? items.map((p) => activityRow(p, spec.link)).join("") :
        empty(emptyText, "calendar");
    host.innerHTML = contents +
      (error
        ? '<div class="team-list-error"><p role="alert">' +
          esc(error) + '</p><button type="button" class="btn quiet small" data-team-retry>' +
          rlText("重新加载", "Reload") + "</button></div>"
        : "");
    const retry = $("[data-team-retry]", host);
    if (retry) retry.onclick = () => void listActivities(w, true);
    if (focused) {
      const target = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === focused);
      (target || $('[data-team-archived][aria-pressed="true"]'))?.focus({ preventScroll: true });
    } else if (retryFocused && !retry) {
      $('[data-team-archived][aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  }
  async function listActivities(w, recheck = false) {
    if (!inScope()) return;
    const attempt = ++activitySerial;
    const usable = () => inScope() && attempt === activitySerial;
    // Only keep data from this team's current, authenticated render. Local filtering
    // provides immediate feedback; actual permissions and records are checked again.
    for (const spec of lists) {
      errors[spec.key] = "";
      renderList(spec, w, true);
    }
    renderSummary(true);
    if (recheck) {
      try {
        const fresh = await api(base);
        if (!usable()) return;
        if (fresh.workspace.id !== w.id) { loseAccess(); return; }
        if (fresh.workspace.role !== w.role) {
          clearCache();
          current = fresh;
          draw();
          return;
        }
      } catch (e) {
        if (!usable()) return;
        if (denied(e)) { loseAccess(); return; }
        for (const spec of lists) {
          errors[spec.key] = e.message;
          renderList(spec, w, false);
        }
        renderSummary(false);
        return;
      }
    }
    await Promise.all(lists.map(async (spec) => {
      try {
        const result = await api(spec.path);
        if (!usable()) return;
        cache[spec.key] = (result[spec.key] || []).filter((p) => p.workspaceId === w.id);
        errors[spec.key] = "";
      } catch (e) {
        if (!usable()) return;
        if (denied(e)) { loseAccess(); return; }
        errors[spec.key] = e.message;
      } finally {
        if (usable()) {
          renderList(spec, w, false);
          renderSummary(true);
        }
      }
    }));
    if (usable()) renderSummary(false);
  }

  // A history target belongs to the actual freshly fetched list, not
  // its loading placeholders. Both existing reads already run in parallel.
  await draw();
}

export async function renderWorkspaceInvitation(token, valid = () => true) {
  const account = state.identityKnown ? state.user : null, accept = account ? accountApi(valid, account.id) : null;
  if(account)state.accountBoundView=true;
  const guest = visitorApi(valid);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token))
    throw Error(
      rlText("邀请链接不完整。", "The invitation link is incomplete."),
    );
  const info = await guest(
    "/api/workspaces/invitation/" + encodeURIComponent(token),
  );
  if (!valid()) return;
  if(accept)await accept.verify();
  if(!valid())return;
  const target = "/join/" + encodeURIComponent(token),
    role = roleName(info.role);
  put(
    '<section class="wrap narrow page"><div class="panel">' +
      kicker(rlText("团队邀请", "Team invitation")) +
      '<div class="team-titleline"><span class="team-emblem" aria-hidden="true">' +
      initial(info.workspaceName) +
      "</span><h1>" +
      esc(info.workspaceName) +
      rlText(
        '</h1></div><p>你收到了一个团队空间邀请。</p><div class="team-stats"><div><small>加入角色</small><strong class="team-stat-compact">',
        '</h1></div><p>You have received an invitation to a team space.</p><div class="team-stats"><div><small>Joining role</small><strong class="team-stat-compact">',
      ) +
      esc(role) +
      rlText(
        '</strong></div><div class="team-stat-wide"><small>邀请期限</small><strong class="team-stat-compact">',
        '</strong></div><div class="team-stat-wide"><small>Invitation expires</small><strong class="team-stat-compact">',
      ) +
      esc(formatted(info.expiresAt)) +
      "</strong></div></div><p>" +
      esc(
        info.role === "editor"
          ? rlText(
              "加入后可参与团队活动管理。",
              "You can help manage team activities after joining.",
            )
          : rlText(
              "加入后可查看团队活动。",
              "You can view team activities after joining.",
            ),
      ) +
      rlText(
        " 团队成员可以看到你的称呼。</p>",
        " Team members can see your display name.</p>",
      ) +
      (account
        ? rlText("<p>当前账户：<strong>", "<p>Current account: <strong>") +
          esc(account.name) +
          '</strong></p><form id="team-accept">' +
          errbox +
          nativeButton(
            rlText("确认加入空间", "Confirm joining"),
            "primary",
            "check",
          ) +
          "</form>"
        : '<div class="actions">' +
          (!state.identityKnown?'<button type="button" id="team-check-account" class="btn quiet">'+esc(rlText("重新核对账户","Check account again"))+'</button>':"") +
          linkButton(
            "/login?next=" + encodeURIComponent(target),
            rlText("登录后加入", "Sign in to join"),
            "right",
            "primary",
          ) +
          linkButton(
            "/register?next=" + encodeURIComponent(target),
            rlText("创建账户", "Create an account"),
            "right",
            "quiet",
          ) +
          "</div>") +
      rlText(
        '<p class="team-subheading"><a href="/">暂不加入，返回首页</a></p></div></section>',
        '<p class="team-subheading"><a href="/">Not now, return home</a></p></div></section>',
      ),
    rlText("加入团队空间", "Join team space"),
  );
  const check=$("#team-check-account");
  if(check)check.onclick=async()=>{
    check.disabled=true;
    try{
      const result=await state.recheckAccount({react:false,force:true});
      if(valid()&&result.known)go(target);
      else if(valid())toast(rlText("暂时无法确认登录状态，请重试。","Could not check your session. Try again."));
    }finally{if(check.isConnected)check.disabled=false;}
  };
  if ($("#team-accept"))
    bindForm($("#team-accept"), async () => {
      const { workspace } = await accept("/api/workspaces/accept", "POST", {
        token,
      });
      if (valid()) {
        toast(rlText("已加入团队空间", "Joined team space"));
        go(route(workspace.id));
      }
    });
}

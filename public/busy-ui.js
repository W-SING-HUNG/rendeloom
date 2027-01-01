import { focusVisible } from "./mobile-flow.js";
import { revealSequence } from "./motion.js";
import { t as rlText } from "./i18n.js";
import {
  $,
  $$,
  accountApi,
  state,
  put,
  esc,
  ic,
  kicker,
  TZ,
  zones,
  zoneLabel,
  localDate,
  clock,
  dt,
  wallToISO,
  bindForm,
  errbox,
  toast,
  confirmAction,
  viewDialogReady,
  linkButton,
} from "./ui.js";

const formatTime = (value, z) =>
  dt(value, z, {
    year: "numeric",
    month: "short",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  });
const blank = (z) => {
  const start = Math.ceil((Date.now() + 3600000) / 1800000) * 1800000;
  return {
    title: "",
    timezone: z,
    start: new Date(start).toISOString(),
    end: new Date(start + 3600000).toISOString(),
    repeatWeeks: 1,
    repeatCount: 1,
  };
};
export function busyPayload(form, version) {
  const get = (k) => String(form.get(k) ?? "").trim(),
    title = get("title"),
    timezone = get("timezone");
  if (!title)
    throw Error(
      rlText("请填写忙时段名称。", "Enter a name for the busy block."),
    );
  if ([...title].length > 120)
    throw Error(
      rlText(
        "忙时段名称最多 120 个字符。",
        "The busy block name can have up to 120 characters.",
      ),
    );
  const start = wallToISO(get("startDate"), get("startTime"), timezone),
    end = wallToISO(get("endDate"), get("endTime"), timezone);
  if (Date.parse(end) <= Date.parse(start))
    throw Error(
      rlText(
        "结束时间必须晚于开始时间。",
        "The end must be later than the start.",
      ),
    );
  if (Date.parse(end) - Date.parse(start) > 31 * 86400000)
    throw Error(
      rlText(
        "单个忙时段最长为 31 天。",
        "A busy block can last up to 31 days.",
      ),
    );
  const recurring = get("repeatMode") === "weekly",
    repeatWeeks = recurring ? Number(get("repeatWeeks")) : 1,
    repeatCount = recurring ? Number(get("repeatCount")) : 1;
  if (
    !Number.isInteger(repeatWeeks) ||
    repeatWeeks < 1 ||
    repeatWeeks > 12 ||
    !Number.isInteger(repeatCount) ||
    repeatCount < (recurring ? 2 : 1) ||
    repeatCount > 53
  )
    throw Error(
      rlText(
        "每隔 1 至 12 周重复，总次数为 2 至 53 次。",
        "Repeat every 1 to 12 weeks, for 2 to 53 occurrences.",
      ),
    );
  return {
    title,
    timezone,
    start,
    end,
    repeatWeeks,
    repeatCount,
    ...(version === undefined ? {} : { version }),
  };
}
function editor(block) {
  const repeat = block.repeatCount > 1;
  return (
    '<section class="panel booking-editor"><div class="panel-heading"><div><h2>' +
    (block.id
      ? rlText("编辑忙时段", "Edit busy block")
      : rlText("添加忙时段", "Add busy block")) +
    rlText(
      '</h2><p>设置实际占用时间。其他人仅看到相应时间不可预约，不会看到私人名称。</p></div><button type="button" class="icon-btn" id="close-busy" aria-label="关闭编辑">',
      '</h2><p>Reserve the time you need. Others only see that it is unavailable, never your private name.</p></div><button type="button" class="icon-btn" id="close-busy" aria-label="Close editor">',
    ) +
    ic("no") +
    "</button></div>" +
    rlText(
      '<form id="busy-form"><label>名称<input name="title" maxlength="120" required value="',
      '<form id="busy-form"><label>Name<input name="title" maxlength="120" required value="',
    ) +
    esc(block.title) +
    rlText(
      '" placeholder="例如：外出、家庭安排"></label>',
      '" placeholder="e.g. Out of office, family plans"></label>',
    ) +
    rlText(
      '<label>时区<select name="timezone">',
      '<label>Time zone<select name="timezone">',
    ) +
    zones(block.timezone) +
    rlText(
      '</select></label><p class="hint">以下开始和结束时间均按所选时区填写。</p>',
      '</select></label><p class="hint">Enter start and end times in the selected time zone.</p>',
    ) +
    rlText(
      '<div class="booking-field-grid"><label>开始日期<input type="date" name="startDate" required value="',
      '<div class="booking-field-grid"><label>Start date<input type="date" name="startDate" required value="',
    ) +
    esc(localDate(block.start, block.timezone)) +
    '"></label>' +
    rlText(
      '<label>开始时间<input type="time" name="startTime" step="60" required value="',
      '<label>Start time<input type="time" name="startTime" step="60" required value="',
    ) +
    esc(clock(block.start, block.timezone)) +
    '"></label>' +
    rlText(
      '<label>结束日期<input type="date" name="endDate" required value="',
      '<label>End date<input type="date" name="endDate" required value="',
    ) +
    esc(localDate(block.end, block.timezone)) +
    '"></label>' +
    rlText(
      '<label>结束时间<input type="time" name="endTime" step="60" required value="',
      '<label>End time<input type="time" name="endTime" step="60" required value="',
    ) +
    esc(clock(block.end, block.timezone)) +
    '"></label></div>' +
    rlText(
      '<label>重复方式<select name="repeatMode"><option value="once" ',
      '<label>Repeat<select name="repeatMode"><option value="once" ',
    ) +
    (!repeat ? "selected" : "") +
    rlText(
      '>仅一次</option><option value="weekly" ',
      '>Once</option><option value="weekly" ',
    ) +
    (repeat ? "selected" : "") +
    rlText(
      ">按周重复</option></select></label>",
      ">Weekly</option></select></label>",
    ) +
    '<div id="repeat-controls" ' +
    (!repeat ? "hidden" : "") +
    rlText(
      '><div class="booking-field-grid"><label>每隔几周<input name="repeatWeeks" type="number" min="1" max="12" step="1" value="',
      '><div class="booking-field-grid"><label>Repeat every (weeks)<input name="repeatWeeks" type="number" min="1" max="12" step="1" value="',
    ) +
    Number(block.repeatWeeks) +
    rlText(
      '"></label><label>总次数（含首次）<input name="repeatCount" type="number" min="2" max="53" step="1" value="',
      '"></label><label>Occurrences (including the first)<input name="repeatCount" type="number" min="2" max="53" step="1" value="',
    ) +
    (repeat ? Number(block.repeatCount) : 4) +
    rlText(
      '"></label></div></div><p class="hint">重复时使用相同的当地起止时间，所有日期均明确生成。任何重叠或时区歧义都会提示调整，不会覆盖现有预约。</p>',
      '"></label></div></div><p class="hint">Repetitions use the same local start and end times, with explicit dates. Overlaps and ambiguous times must be adjusted; existing bookings are not overwritten.</p>',
    ) +
    errbox +
    rlText(
      '<div class="actions"><button type="submit" class="btn primary">保存忙时段 ',
      '<div class="actions"><button type="submit" class="btn primary">Save busy block ',
    ) +
    ic("check") +
    rlText(
      '</button><button type="button" class="btn quiet" id="cancel-busy">取消编辑</button></div></form></section>',
      '</button><button type="button" class="btn quiet" id="cancel-busy">Cancel editing</button></div></form></section>',
    )
  );
}
function card(b, issue) {
  const past = Date.parse(b.lastEnd) <= Date.now();
  return (
    '<article class="work-card type-card" data-busy-id="' + esc(b.id) + '"><div class="type-top"><span class="tile-icon">' +
    ic("lock", 22) +
    '</span><span class="pill ' +
    (past || issue?.needsCheck ? "" : "done") +
    '">' +
    (issue?.needsCheck ? rlText("状态未知", "Status unknown") :
      past ? rlText("已结束", "Completed") : rlText("生效中", "Active")) +
    "</span></div><h2>" +
    esc(b.title) +
    '</h2><div class="facts"><span>' +
    ic("clock", 16) +
    " " +
    esc(formatTime(b.start, b.timezone)) +
    rlText(
      '</span></div><p class="meta">至 ',
      '</span></div><p class="meta">to ',
    ) +
    esc(formatTime(b.end, b.timezone)) +
    "</p>" +
    (b.repeatCount > 1
      ? rlText('<p class="hint">每 ', '<p class="hint">Every ') +
        b.repeatWeeks +
        rlText(
          " 周 · 共 ",
          Number(b.repeatWeeks) === 1 ? " week · " : " weeks · ",
        ) +
        b.repeatCount +
        rlText(" 次 · 最后结束于 ", " occurrences · Last end: ") +
        esc(formatTime(b.lastEnd, b.timezone)) +
        "</p>"
      : '<p class="hint">' + esc(zoneLabel(b.timezone)) + "</p>") +
    (issue ? '<p class="form-error" id="busy-feedback-' + esc(b.id) + '">' + esc(issue.message) + "</p>" : "") +
    '<div class="row-actions">' +
    (issue?.needsCheck
      ? '<button type="button" class="btn quiet small" data-check-busy="' + esc(b.id) +
        '" aria-describedby="busy-feedback-' + esc(b.id) + '">' + rlText("核对状态", "Check status") + "</button>"
      : (!past
          ? '<button type="button" class="btn quiet small" data-edit-busy="' + esc(b.id) +
            rlText('">编辑</button>', '">Edit</button>')
          : "") +
        '<button type="button" class="text-button" data-delete-busy="' + esc(b.id) + '"' +
        (issue ? ' aria-describedby="busy-feedback-' + esc(b.id) + '"' : "") + ">" +
        rlText("移除忙时段", "Remove busy block") + "</button>") +
    "</div></article>"
  );
}
export async function renderBusy(valid = () => true) {
  const owner = state.user?.id, epoch = state.accountEpoch;
  const api = accountApi(valid);
  const [r, a] = await Promise.all([
    api("/api/busy-blocks"),
    api("/api/availability"),
  ]);
  if (!valid()) return;
  let blocks = r.blocks,
    edit = null,
    filter = "current",
    initialDraft = "",
    removing = false,
    dismissBusyToast = null;
  // Only an unresolved write affects the action on that particular row.
  // No record or pending operation leaves the current account/page closure.
  const removalIssues = new Map();
  const zone =
    a.schedule.version || a.schedule.timezone !== "UTC"
      ? a.schedule.timezone
      : TZ;
  const formBusy = () => !!$("#busy-form")?.dataset.busy;
  const draftText = () => {
    const f = $("#busy-form");
    return f ? JSON.stringify([...new FormData(f)]) : "";
  };
  const leaveDraft = async () =>
    !removing && !formBusy() &&
    (!edit ||
      draftText() === initialDraft ||
      (await confirmAction(
        rlText("放弃本次编辑？", "Discard edits?"),
        rlText(
          "未保存的修改将不会写入忙时段。",
          "Unsaved changes will not be applied to this busy block.",
        ),
        rlText("放弃修改", "Discard changes"),
      )));
  const close = async () => {
    if (!(await leaveDraft())) return;
    if (!valid()) return;
    const id = edit?.id;
    edit = null;
    draw();
    focusVisible($$("[data-edit-busy]").find(x=>x.dataset.editBusy===id) || $("#new-busy"), {block:"nearest",blockMargin:8});
  };
  const removalControls = "#new-busy,[data-busy-filter],[data-edit-busy],[data-delete-busy],[data-check-busy]";
  function lockRemoval(button, label) {
    const status = $("#busy-action-status");
    const others = $$(removalControls).filter(x => x !== button)
      .map(x => ({ element: x, disabled: x.disabled }));
    for (const item of others) item.element.disabled = true;
    // Keep the initiating action focusable while its handler guards re-entry.
    const nodes = [...button.childNodes];
    button.setAttribute("aria-disabled", "true");
    button.textContent = label;
    status.textContent = label;
    return () => {
      button.removeAttribute("aria-disabled");
      button.replaceChildren(...nodes);
      for (const item of others) item.element.disabled = item.disabled;
      if (status.isConnected) status.textContent = "";
    };
  }
  const available = () => valid() && viewDialogReady();
  const row = id => $$("[data-busy-id]").find(x => x.dataset.busyId === id);
  const actionIn = (id, preferred = "edit") => {
    const element = row(id);
    return element && ($(preferred === "delete" ? "[data-delete-busy]" : "[data-edit-busy]", element) ||
      $("[data-check-busy],[data-delete-busy],[data-edit-busy]", element));
  };
  function restoreRemovalFocus(button, oldOrder, id, removed) {
    const current = document.activeElement;
    const wasAction = !current || current === button || current === document.body;
    const otherMainLink = !wasAction && current.closest("#main") && current.matches("a[href]")
      ? current.getAttribute("href") : null;
    draw();
    if (!wasAction) {
      // Do not steal focus moved intentionally to another navigation control.
      if (!current.isConnected && otherMainLink)
        focusVisible($$("#main a[href]").find(a => a.getAttribute("href") === otherMainLink), {block:"nearest",blockMargin:8});
      return;
    }
    let next = removed ? null : actionIn(id, "delete");
    if (!next && removed) {
      const index = oldOrder.indexOf(id);
      for (const neighbor of [...oldOrder.slice(index + 1), ...oldOrder.slice(0,index).reverse()]) {
        next = actionIn(neighbor);
        if(next)break;
      }
    }
    focusVisible(next || $("#new-busy"), {block:"nearest",blockMargin:8});
  }
  async function currentBlocks() {
    const result = await api("/api/busy-blocks");
    const latest = result?.blocks;
    if (!Array.isArray(latest) || latest.some(x => !x || !/^[a-f0-9]{32}$/.test(x.id) ||
      typeof x.title !== "string" || typeof x.timezone !== "string" || !Number.isSafeInteger(x.version) ||
      !Number.isSafeInteger(x.repeatCount) || !Number.isSafeInteger(x.repeatWeeks) ||
      ![x.start,x.end,x.lastEnd].every(value => typeof value === "string" && Number.isFinite(Date.parse(value)))) ||
      new Set(latest.map(x=>x.id)).size !== latest.length)
      throw Error(rlText("未收到完整的忙时段列表。", "The busy block list was incomplete."));
    return latest;
  }
  function acceptCurrentBlocks(latest) {
    blocks = latest;
    for (const [id, issue] of removalIssues) {
      if (!blocks.some(x => x.id === id)) removalIssues.delete(id);
      else if (issue.needsCheck) removalIssues.set(id,{
        needsCheck:false,
        message:rlText("该忙时段仍在列表中，请核对当前信息后再操作。", "This busy block is still listed. Review its current details before trying again."),
      });
    }
  }
  const unknownRemoval = () => ({
    needsCheck:true,
    message:rlText("暂时无法核对移除结果。请先核对当前状态。", "Could not confirm removal. Check its current status first."),
  });
  function deferStatusCheck(button, item, oldOrder) {
    const samePageAccount = () => valid() && state.user?.id === owner && state.accountEpoch === epoch && button.isConnected;
    if (!samePageAccount()) return;
    // A response may have committed before its required account verification
    // failed. Never reveal the unverified list. When the same account is
    // restored, change only this row to a check-only state before repaint.
    removalIssues.set(item.id,unknownRemoval());
    function clear() {
      window.removeEventListener("rl:account-updated",resume);
      window.removeEventListener("popstate",clear);
    }
    function resume() {
      clear();
      // The account event itself precedes removal of the account overlay.
      queueMicrotask(()=>{
        if(samePageAccount() && available())restoreRemovalFocus(button,oldOrder,item.id,false);
      });
    }
    window.addEventListener("rl:account-updated",resume,{once:true});
    window.addEventListener("popstate",clear,{once:true});
  }
  async function removeOrCheck(button, item, checkOnly = false) {
    if (removing || !item || !available()) return;
    removing = true;
    // A preceding row's message must not appear to describe this operation.
    dismissBusyToast?.();
    dismissBusyToast = null;
    const oldOrder = $$("[data-busy-id]").map(x => x.dataset.busyId);
    let unlock, settled = false;
    try {
      if (!checkOnly && !(await confirmAction(
        rlText("移除忙时段？", "Remove this busy block?"),
        rlText(
          "将移除该规则的所有重复时段并释放时间。其他预约和活动不受影响。",
          "All occurrences in the rule will be removed and their time released. Other bookings and activities stay unchanged.",
        ),
        rlText("移除忙时段", "Remove busy block"),
      ))) {
        if (available() && document.activeElement === document.body) focusVisible(button,{block:"nearest",blockMargin:8});
        return;
      }
      if (!available() || !button.isConnected) return;
      unlock = lockRemoval(button, checkOnly ? rlText("正在核对…", "Checking…") : rlText("正在移除…", "Removing…"));
      let removed = false, writeError = null, message = "";
      if (!checkOnly) {
        try {
          const result = await api("/api/busy-blocks/" + encodeURIComponent(item.id),"DELETE",{version:item.version});
          if (!available()) return;
          if (result?.ok !== true) throw Error(rlText("未收到完整的移除结果。", "The removal response was incomplete."));
          // The confirmed deletion is enough. A second GET can fail after
          // the write committed; do not incorrectly show the removed rule.
          blocks = blocks.filter(x => x.id !== item.id);
          removalIssues.delete(item.id);
          removed = true;
          message = rlText("忙时段已移除", "Busy block removed");
        } catch (error) { writeError = error; }
      }
      if (!removed && available()) {
        // A failed response may have arrived after the operation committed.
        // Verify the current account's actual records before offering retry.
        button.textContent = rlText("正在核对…", "Checking…");
        $("#busy-action-status").textContent = button.textContent;
        try {
          const latest = await currentBlocks();
          if (!available()) return;
          acceptCurrentBlocks(latest);
          removed = !blocks.some(x => x.id === item.id);
          if (removed) {
            message = rlText("该忙时段已不在列表中", "This busy block is no longer listed");
          } else {
            removalIssues.set(item.id,{
              needsCheck:false,
              message: checkOnly
                ? rlText("该忙时段仍在列表中，请核对当前信息后再操作。", "This busy block is still listed. Review its current details before trying again.")
                : writeError?.code === "update_conflict"
                  ? rlText("忙时段已更新，请核对当前信息后再移除。", "This busy block changed. Review its updated details before removing it.")
                  : writeError?.status === 429
                    ? writeError.message
                    : rlText("忙时段尚未移除，请重试。", "The busy block was not removed. Try again."),
            });
          }
        } catch {
          if (!available()) return;
          removalIssues.set(item.id,unknownRemoval());
        }
      }
      if (!available()) return;
      restoreRemovalFocus(button, oldOrder, item.id, removed);
      settled = true;
      if (message) dismissBusyToast = toast(message);
      else {
        const problem = removalIssues.get(item.id);
        if (problem && !document.activeElement?.closest('[data-busy-id="' + item.id + '"]'))
          dismissBusyToast = toast(problem.message);
      }
    } finally {
      unlock?.();
      removing = false;
      if (unlock && !settled && !available()) deferStatusCheck(button,item,oldOrder);
    }
  }
  function draw() {
    if (!valid()) return;
    const unknown = blocks.filter(x => removalIssues.get(x.id)?.needsCheck).length;
    const live = blocks.filter(
      (x) => !removalIssues.get(x.id)?.needsCheck && Date.parse(x.lastEnd) > Date.now(),
    ).length;
    const visible = blocks.filter(
      (x) =>
        filter === "all" ||
        (filter === "current"
          ? Date.parse(x.lastEnd) > Date.now()
          : Date.parse(x.lastEnd) <= Date.now()),
    );
    put(
      '<section class="wrap page"><div class="page-heading"><div>' +
        kicker(rlText("个人日程", "Personal schedule")) +
        rlText(
          '<h1>私人忙时段</h1><p>为课程、外出或休息留出时间。别人不能在这些时段预约。</p></div>',
          '<h1>Private busy blocks</h1><p>Set aside time for classes, errands or a break. It won’t be available to book.</p></div>',
        ) +
        (edit ? "" : '<button class="btn primary" id="new-busy">' +
          ic("plus") + rlText(" 添加忙时段", " Add busy block") + "</button>") + "</div>" +
        '<div class="workbench-subnav"><a href="/calendar">' +
        ic("calendar", 15) +
        rlText(
          ' 查看月历</a><a href="/availability">',
          ' View calendar</a><a href="/availability">',
        ) +
        ic("clock", 15) +
        rlText(
          ' 每周可用时间</a><a href="/appointment-types">',
          ' Weekly availability</a><a href="/appointment-types">',
        ) +
        ic("link", 15) +
        rlText(" 预约链接</a></div>", " Booking links</a></div>") +
        (edit ? editor(edit) : "") +
        '<span id="busy-action-status" class="sr" role="status" aria-atomic="true"></span>' +
        (!blocks.length || edit ? "" : rlText(
          '<div class="panel"><div class="panel-heading"><div><h2>我的忙时段 <span class="pill">',
          '<div class="panel"><div class="panel-heading"><div><h2>My busy blocks <span class="pill">',
        ) +
        live + rlText(" 条生效规则", live === 1 ? " active rule" : " active rules") +
        (unknown ? " · " + unknown + rlText(" 条状态未知", unknown === 1 ? " unknown status" : " unknown statuses") : "") +
        rlText(
          "</span></h2><p>私人名称仅在你自己的管理页面和月历显示。忙时段不会改变已经确定的安排。</p></div></div>",
          "</span></h2><p>Private names appear only in your own management view and calendar. Busy blocks do not change confirmed commitments.</p></div></div>",
        ) +
        rlText(
          '<div class="actions" role="group" aria-label="时段状态">',
          '<div class="actions" role="group" aria-label="Block status">',
        ) +
        [
          ["current", rlText("未来与当前", "Current and future")],
          ["past", rlText("已结束", "Completed")],
          ["all", rlText("全部", "All")],
        ]
          .map(
            ([value, name]) =>
              '<button type="button" class="btn small ' +
              (filter === value ? "primary" : "quiet") +
              '" data-busy-filter="' +
              value +
              '" aria-pressed="' +
              (filter === value) +
              '">' +
              name +
              "</button>",
          )
          .join("") +
        "</div></div>") +
        (edit ? "" : visible.length
          ? '<div class="work-grid">' + visible.map(b => card(b, removalIssues.get(b.id))).join("") + "</div>"
          : '<div class="list-blank"><span class="list-blank-icon" aria-hidden="true">' + ic("lock", 22) +
            '</span><div><h2>' + (!blocks.length ? rlText("还没有私人忙时段", "No busy blocks yet") :
              filter === "past" ? rlText("没有已结束的忙时段", "No completed busy blocks") :
              rlText("没有当前或未来的忙时段", "No current or upcoming busy blocks")) + '</h2><p>' +
            (!blocks.length ? rlText("添加单次或每周重复的安排。名称只有你自己可见。", "Add a one-off or weekly commitment. Only you can see its name.") :
              rlText("切换到「全部」即可查看其他时段。", "Choose All to see your other blocks.")) + "</p></div></div>") +
        "</section>",
      rlText("私人忙时段", "Private busy blocks"),
    );
    const newBlock = async () => {
      if (!(await leaveDraft()) || removing || !valid()) return;
      edit = blank(zone);
      draw();
      $("#busy-form input[name=title]")?.focus();
    };
    const newBusy = $("#new-busy");
    if (newBusy) newBusy.onclick = newBlock;
    $$("[data-busy-filter]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (!(await leaveDraft()) || removing || !valid()) return;
          filter = b.dataset.busyFilter;
          edit = null;
          draw();
          focusVisible($("[data-busy-filter][aria-pressed=true]"), {block:"nearest",blockMargin:8});
        }),
    );
    $$("[data-edit-busy]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (!(await leaveDraft()) || removing || !valid()) return;
          edit = blocks.find((x) => x.id === b.dataset.editBusy);
          draw();
          $("#busy-form input[name=title]")?.focus();
        }),
    );
    $$("[data-delete-busy],[data-check-busy]").forEach(b => {
      b.onclick = () => {
        if (removing || b.disabled || b.getAttribute("aria-disabled") === "true") return;
        const check = b.hasAttribute("data-check-busy");
        const item = blocks.find(x => x.id === (check ? b.dataset.checkBusy : b.dataset.deleteBusy));
        void removeOrCheck(b,item,check);
      };
    });
    const f = $("#busy-form");
    if (f) {
      initialDraft = draftText();
      $("#close-busy").onclick = close;
      $("#cancel-busy").onclick = close;
      f.elements.repeatMode.onchange = () => {
        $("#repeat-controls").hidden = f.elements.repeatMode.value !== "weekly";
      };
      bindForm(f, async (fd) => {
        dismissBusyToast?.();
        dismissBusyToast = null;
        const editing = edit,
          payload = busyPayload(fd, editing.id ? editing.version : undefined);
        const result = await api(
          "/api/busy-blocks" +
            (editing.id ? "/" + encodeURIComponent(editing.id) : ""),
          editing.id ? "PUT" : "POST",
          payload,
        );
        if (!valid()) return;
        removalIssues.delete(result.block.id);
        blocks = editing.id
          ? blocks.map((x) => (x.id === result.block.id ? result.block : x))
          : [result.block, ...blocks];
        edit = null;
        filter = "current";
        draw();
        const next = $$("[data-edit-busy]").find(x=>x.dataset.editBusy===result.block.id);
        focusVisible(next || $("#new-busy"), {block:"nearest",blockMargin:8});
        revealSequence([next?.closest("article")?.querySelector(".tile-icon"), next?.closest("article")?.querySelector(".pill")].filter(Boolean), {kind:"confirmation"});
        dismissBusyToast = toast(rlText("忙时段已保存", "Busy block saved"));
      });
    }
  }
  draw();
}

import { t } from "./i18n.js";
import { esc, ic, bindForm } from "./ui.js";
import { focusVisible } from "./mobile-flow.js";
import { reveal } from "./motion.js";

const choices = new Set(["yes", "maybe", "no"]);

export function answeredCount(slots, values = {}) {
  return slots.reduce((n, slot) => n + (choices.has(values[slot.id]) ? 1 : 0), 0);
}

function summary(count, total) {
  return t(
    "已选择 " + count + " / " + total + " 个时段",
    count + " of " + total + " times selected",
  );
}

const inFlight = new WeakMap();
export const ballotFormData = form => inFlight.get(form) || new FormData(form);

export function bindBallotForm(form, viewControls, save) {
  bindForm(form, async data => {
    // Keep the captured request available for intentional navigation; disabled
    // inputs would otherwise disappear from an in-memory draft.
    inFlight.set(form, data);
    const controls = [
      ...form.querySelectorAll("input,select,textarea,button"),
      ...viewControls,
    ].filter(node => node && !node.disabled);
    for (const node of controls) node.disabled = true;
    try { return await save(data); }
    finally {
      inFlight.delete(form);
      for (const node of controls) if (node.isConnected) node.disabled = false;
    }
  });
}

const intents = () => ({
  yes: t("可以", "Yes"), maybe: t("待定", "Maybe"), no: t("不方便", "No"),
});
const fillLabel = n => t("统一填写剩余 " + n + " 个时段",
  "Fill " + n + " unanswered " + (n === 1 ? "time" : "times"));
function shortcuts(total) {
  // On longer ballots the column headings repeat after six rows.
  if (total <= 6) return "";
  return '<section class="ballot-shortcuts" data-ballot-tools hidden>' +
    '<details data-fill-options><summary><span data-fill-label></span>' + ic("chevronDown", 16) + '</summary>' +
    '<p>' + esc(t("为未选时段设定同一意向，已选时段保持原样。", "Choose one answer for the remaining times. Your other choices stay as they are.")) + '</p>' +
    '<div class="ballot-fill-choices">' + Object.entries(intents()).map(([value, label]) =>
      '<button type="button" data-fill="' + value + '">' + ic({yes:"check",maybe:"maybe",no:"no"}[value],16) + esc(label) + '</button>').join("") +
    '</div></details><div class="ballot-navigation"><span data-fill-feedback hidden></span>' +
    '<button type="button" data-fill-undo hidden>' + esc(t("撤销", "Undo")) + '</button>' +
    '<button type="button" data-fill-end><span data-ballot-next-label></span>' + ic("down",14) + '</button></div></section>';
}

export function responseProgress(slots, values) {
  const count = answeredCount(slots, values), total = slots.length;
  return '<div class="response-progress" data-response-progress><div><span>' +
    esc(t("回应进度", "Response progress")) +
    '</span><strong data-selected-count aria-live="polite">' + esc(summary(count, total)) +
    '</strong></div><progress aria-label="' + esc(t("已选择的候选时段", "Times selected")) +
    '" max="' + total + '" value="' + count + '"></progress>' + shortcuts(total) + '</div>';
}

export function bindResponseProgress(form, slots, nameForSlot, {
  history = {}, scope = "", saved = {}, onBatch = () => {},
} = {}) {
  const region = form.querySelector("[data-response-progress]");
  if (!region) return;
  const bar = region.querySelector("progress"), label = region.querySelector("[data-selected-count]");
  const tools = region.querySelector("[data-ballot-tools]");
  const fields = slots.map(slot => ({
    id: slot.id, name: nameForSlot(slot.id), radios: [...(form.elements.namedItem(nameForSlot(slot.id)) || [])],
  }));
  const option = tools?.querySelector("[data-fill-options]");
  const feedback = tools?.querySelector("[data-fill-feedback]");
  const undo = tools?.querySelector("[data-fill-undo]"), end = tools?.querySelector("[data-fill-end]");
  const endLabel = end?.querySelector("[data-ballot-next-label]");
  if (history.scope !== scope) { history.scope = scope; history.batch = null; }
  let batch = history.batch;
  // Re-rendering a draft may preserve Undo. A saved, expired, or manually
  // changed answer is never cleared, even if the same view later reopens.
  if (batch) for (const id of [...batch.ids]) {
    const f = fields.find(field => field.id === id);
    if (saved[id] || !f?.radios.some(r => r.checked && r.value === batch.value)) batch.ids.delete(id);
  }
  const check = field => field.radios.find(r => r.checked && choices.has(r.value));
  const update = () => {
    const count = fields.filter(check).length, remaining = slots.length - count;
    bar.value = count;
    const message = summary(count, slots.length);
    if (label.textContent !== message) label.textContent = message;
    if (!tools) return;
    const canUndo = !!batch?.ids.size;
    if (!canUndo) history.batch = batch = null;
    // The same navigation is useful whether a person enters choices one by
    // one, fills a batch, or edits a saved response. It never submits.
    tools.hidden = false;
    option.hidden = !remaining;
    if (remaining) option.querySelector("[data-fill-label]").textContent = fillLabel(remaining);
    feedback.hidden = undo.hidden = !canUndo;
    if (canUndo) {
      const n = batch.ids.size;
      feedback.textContent = t(
        n + " 个时段已选「" + intents()[batch.value] + "」",
        n + (n === 1 ? " time marked " : " times marked ") + intents()[batch.value]);
    }
    const next = remaining ? t("查找未选时段", "Next unanswered") : t("前往保存", "Go to save");
    if (endLabel.textContent !== next) endLabel.textContent = next;
  };
  form.addEventListener("change", ({target}) => {
    if (!target.matches('input[type="radio"]')) return;
    const field = fields.find(f => f.radios.includes(target));
    if (field) batch?.ids.delete(field.id);
    update();
  });
  if (tools) {
    tools.addEventListener("click", e => {
      if (form.dataset.busy) return;
      const button = e.target.closest("button");
      if (!button) return;
      if (button === end) {
        const firstUnanswered = fields.find(f => !check(f));
        if (firstUnanswered) {
          const radio = firstUnanswered.radios.find(r => !r.disabled);
          for (let details = radio?.closest("details"); details; details = details.parentElement.closest("details"))
            details.open = true;
          focusVisible(radio, {block:"center",blockMargin:8});
        } else {
          focusVisible(form.querySelector("button[type=submit]"), {block:"center",blockMargin:8});
        }
        return;
      }
      if (button === undo && batch) {
        for (const f of fields) {
          const radio = check(f);
          if (!batch.ids.has(f.id) || radio?.value !== batch.value) continue;
          radio.checked = false;
          onBatch(f.id, null);
        }
        history.batch = batch = null;
        update();
        option.open = false;
        focusVisible(option.querySelector("summary"), {block:"nearest",blockMargin:6});
      } else if (choices.has(button.dataset.fill)) {
        const value = button.dataset.fill;
        const ids = new Set();
        for (const f of fields) {
          if (check(f)) continue;
          const radio = f.radios.find(r => r.value === value && !r.disabled);
          if (!radio) continue;
          radio.checked = true;
          ids.add(f.id);
          onBatch(f.id, value);
        }
        if (!ids.size) return;
        batch = history.batch = { ids, value };
        option.open = false;
        update();
        focusVisible(undo, {block:"nearest",blockMargin:6});
        reveal(feedback, {kind:"confirmation"});
      } else return;
      form.dispatchEvent(new Event("input", {bubbles:true}));
    });
  }
  update();
}

export function recordedResponse({ demo = false, editable = false } = {}) {
  return '<div class="recorded-response" data-recorded-response role="status"><span class="recorded-response-icon">' + ic("check", 20) +
    '</span><div><strong>' + esc(demo
      ? t("示例回应已记录", "Demo response recorded")
      : t("你的回应已记录", "Your response is recorded")) + '</strong><p>' +
    esc(demo
      ? t("你的选择已包含在这里的示例结果中。", "Your choices are included in these example results.")
      : editable
        ? t("你之前的选择已保存；修改后请再次提交。", "Your previous choices are saved. Submit again to save any changes.")
        : t("可以在「我的回应」中查看已经保存的选择。", "Review your saved choices in My response.")) +
    '</p></div></div>';
}

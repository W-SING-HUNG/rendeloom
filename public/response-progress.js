import { t } from "./i18n.js";
import { esc, ic } from "./ui.js";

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

export function responseProgress(slots, values) {
  const count = answeredCount(slots, values), total = slots.length;
  return '<div class="response-progress" data-response-progress><div><span>' +
    esc(t("回应进度", "Response progress")) +
    '</span><strong data-selected-count aria-live="polite">' + esc(summary(count, total)) +
    '</strong></div><progress aria-label="' + esc(t("已选择的候选时段", "Times selected")) +
    '" max="' + total + '" value="' + count + '"></progress></div>';
}

export function bindResponseProgress(form, slots, nameForSlot) {
  const region = form.querySelector("[data-response-progress]");
  if (!region) return;
  const update = () => {
    const data = new FormData(form);
    const values = Object.fromEntries(slots.map((slot) => [slot.id, data.get(nameForSlot(slot.id))]));
    const count = answeredCount(slots, values);
    region.querySelector("progress").value = count;
    region.querySelector("[data-selected-count]").textContent = summary(count, slots.length);
  };
  form.addEventListener("change", (event) => {
    if (event.target.matches('input[type="radio"]')) update();
  });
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

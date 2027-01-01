import { zonedFormatter } from "./iana-clock.js";
import { t, locale } from "./i18n.js";
import { day, clock, dt, localDate, durationLabel, esc, ic } from "./ui.js";

// A ballot is still one independent, required, native radio group per
// start instant. Presentation does not change response or ranking semantics.
export function voteMatrixRows(slots, zone, {
  labels, symbols, values, nameForSlot, kind, duration,
}) {
  const key = kind === "series" ? "series" : "poll";
  const rowClass = key === "series" ? "series-choice" : "ballot-row";
  const choicesClass = key === "series" ? "series-choices" : "segmented";
  const labelClass = key === "series" ? "series-option" : "choice";
  const offsetFormat = zonedFormatter(locale(), {
    timeZone: zone, timeZoneName: "shortOffset",
  });
  const slotsWithLocalTime = slots.map(slot => ({
    slot,
    localDay: localDate(slot.start, zone),
    time: clock(slot.start, zone),
    offset: offsetFormat.formatToParts(new Date(slot.start))
      .find(part => part.type === "timeZoneName")?.value || zone,
  }));
  const offsets = new Set(slotsWithLocalTime.map(item => item.offset));
  const minuteKeys = new Map();
  for (const item of slotsWithLocalTime) {
    const k = [item.localDay, item.time, item.offset].join("/");
    minuteKeys.set(k, (minuteKeys.get(k) || 0) + 1);
  }
  const header = index =>
    '<div class="vote-matrix-header' + (index ? " vote-matrix-header-repeat" : "") +
    '" aria-hidden="true"><span>' + esc(t("开始时间", "Start time")) +
    "</span>" + Object.values(labels).map(label => "<span>" + esc(label) + "</span>").join("") +
    "</div>";
  return slotsWithLocalTime.map((item, index) => {
    const { slot, localDay, offset } = item;
    const repeatingDate = index > 0 && index % 6 !== 0 &&
      slotsWithLocalTime[index - 1].localDay === localDay;
    const duplicateMinute = minuteKeys.get([localDay, item.time, offset].join("/")) > 1;
    const time = duplicateMinute
      ? dt(slot.start, zone, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      : item.time;
    const full = dt(slot.start, zone, {
      year: "numeric", month: "short", day: "numeric", weekday: "long",
      hour: "2-digit", minute: "2-digit",
      ...(duplicateMinute ? { second: "2-digit" } : {}),
      hourCycle: "h23", timeZoneName: "shortOffset",
    }) + " · " + durationLabel(duration);
    return (index % 6 === 0 ? header(index) : "") +
      '<fieldset class="' + rowClass + ' vote-matrix-row' +
      (repeatingDate ? " vote-matrix-repeat-date" : " vote-matrix-date-start") + '">' +
      '<legend class="sr">' + esc(full) + '</legend>' +
      '<div class="vote-matrix-when" aria-hidden="true"><strong>' +
      esc(day(slot.start, zone)) + '</strong><small>' + esc(time) +
      (offsets.size > 1 ? " · " + esc(offset) : "") + "</small></div>" +
      '<div class="' + choicesClass + ' vote-matrix-choices">' +
      Object.entries(labels).map(([value, label]) =>
        '<label class="' + labelClass + " " + value + '"><input type="radio" name="' +
        esc(nameForSlot(slot.id)) + '" value="' + esc(value) + '" ' +
        (values[slot.id] === value ? "checked " : "") +
        'required><span class="vote-choice-ui">' + ic(symbols[value], 17) +
        '<b class="vote-choice-text">' + esc(label) + "</b></span></label>",
      ).join("") + "</div></fieldset>";
  }).join("");
}

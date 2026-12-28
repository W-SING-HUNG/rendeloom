import { t } from "./i18n.js";
import { esc } from "./ui.js";
import { repliesOpen } from "./lifecycle-ui.js";

export const activityModes = ["all", "open", "closed", "final", "archived"];

export function activityMode(row) {
  if (row.archived) return "archived";
  if (row.status === "final") return "final";
  return repliesOpen(row) ? "open" : "closed";
}

export function activityMatches(row, mode) {
  const status = activityMode(row);
  return mode === "all" || mode === "current"
    ? status !== "archived"
    : mode === status;
}

export function activityCounts(rows) {
  const counts = { all: 0, open: 0, closed: 0, final: 0, archived: 0 };
  for (const row of rows) {
    const status = activityMode(row);
    counts[status]++;
    if (status !== "archived") counts.all++;
  }
  return counts;
}

export function activityLabel(mode) {
  return {
    all: t("当前", "Current"),
    current: t("当前", "Current"),
    open: t("征集中", "Collecting responses"),
    closed: t("回应已关闭", "Responses closed"),
    final: t("已定时间", "Confirmed"),
    archived: t("归档", "Archived"),
  }[mode] || "";
}

export function activityCountLabel(mode, count) {
  return activityLabel(mode) + " (" + Number(count) + ")";
}

export function activityFilterOptions(rows, { currentValue = "current" } = {}) {
  const counts = activityCounts(rows);
  return activityModes
    .map((mode) => '<option value="' + (mode === "all" && currentValue === "current" ? "current" : mode) + '">' +
      esc(activityCountLabel(mode, counts[mode])) + "</option>")
    .join("");
}

export function activityFilterButtons(rows, selected = "all") {
  const counts = activityCounts(rows);
  return activityModes
    .map((mode) => '<button type="button" data-filter="' + mode + '" aria-pressed="' + (mode === selected) + '">' +
      '<span class="activity-filter-label">' + esc(activityLabel(mode)) +
      '</span><span class="activity-status-count" data-count="' + mode + '">' + counts[mode] + "</span></button>")
    .join("");
}

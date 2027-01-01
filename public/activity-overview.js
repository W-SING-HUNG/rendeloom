import { t } from "./i18n.js";
import { esc, ic } from "./ui.js";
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

export function activityFilterOptions(rows, { currentValue = "current", compact = false } = {}) {
  const counts = activityCounts(rows);
  const compactNames = { open:t("征集中","Open"), closed:t("回应已关闭","Closed") };
  return activityModes
    .map((mode) => '<option value="' + (mode === "all" && currentValue === "current" ? "current" : mode) + '">' +
      esc(compact && compactNames[mode] ? compactNames[mode] + " (" + counts[mode] + ")" : activityCountLabel(mode, counts[mode])) + "</option>")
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

// A single list vocabulary and DOM structure keep all three activity views
// recognizable, without making their query or permission behavior interdependent.
export const activityRowLabel = mode => ({
  open: t("征集中", "Replies open"),
  closed: t("回应已关闭", "Replies closed"),
  final: activityLabel("final"),
  archived: activityLabel("archived"),
})[mode] || activityLabel(mode);

export function activityRow({href, title, meta, mode, deadline="", team=false}) {
  const css = team ? "team-poll-card" : "poll-tile";
  const label=activityRowLabel(mode);
  return '<a class="'+css+' activity-list-row" href="'+esc(href)+'"><span class="tile-icon" aria-hidden="true">'+
    ic("calendar",20)+'</span><span class="tile-main'+(team?' team-info':'')+'"><span class="activity-row-heading"><strong>'+
    esc(title)+'</strong><span class="pill '+esc(mode)+(mode==="final"?" done":"")+'">'+esc(label)+'</span></span>'+
    '<span class="activity-meta">'+meta.filter(Boolean).map(item=>'<span>'+esc(item)+'</span>').join("")+
    (deadline?'<span class="activity-deadline">'+esc(deadline)+'</span>':"")+
    '</span></span>'+ic("right",16)+'</a>';
}

export function activitySearchField(id, placeholder) {
  return '<label class="activity-filter-field activity-search"><span>'+t("搜索","Search")+
    '</span><span class="activity-input-wrap">'+ic("search",18)+'<input type="search" id="'+esc(id)+
    '" placeholder="'+esc(placeholder)+'"></span></label>';
}

export function activitySelectField(id,label,options="") {
  return '<label class="activity-filter-field"><span>'+esc(label)+'</span><select id="'+esc(id)+'">'+options+'</select></label>';
}

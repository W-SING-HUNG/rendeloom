import { t } from './i18n.js';
import { $, $$, esc, ic, localDate, clock, dt } from './ui.js';
import { cancelMotion, reveal, revealSequence } from './motion.js';
import { focusVisible } from './mobile-flow.js';

// Group only server-returned, already formatted slots. A repeated local hour
// has a different UTC offset and remains a separate selectable group.
export function buildTimeGroups(options, zone) {
  const byId = new Map(), grouped = new Map();
  const sorted = [...options].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  for (const slot of sorted) {
    if (byId.has(slot.start)) throw Error('Duplicate available start');
    const date = localDate(slot.start, zone), time = clock(slot.start, zone);
    const hour = Number(time.slice(0, 2));
    const offset = String(slot.offset).split(' → ')[0];
    const key = `${date}/${hour}/${offset}`;
    if (!grouped.has(key)) grouped.set(key, { key, date, hour, offset, slots: [] });
    const item = { ...slot, date, time, hour, groupKey: key };
    grouped.get(key).slots.push(item);
    byId.set(item.start, item);
  }
  return { groups: [...grouped.values()], byId };
}

export const createTimePickerState = () => ({ groupKey: '', page: 0 });
const PAGE_SIZE = 12;
export function timeGroupPage(group, state, chosen = '') {
  if (!group) return { page: 0, pages: 1, items: [] };
  const pages = Math.max(1, Math.ceil(group.slots.length / PAGE_SIZE));
  const index = group.slots.findIndex(item => item.start === chosen);
  const requested = index >= 0 ? Math.floor(index / PAGE_SIZE)
    : group.key === state.groupKey && Number.isInteger(state.page) ? state.page : 0;
  const page = Math.max(0, Math.min(pages - 1, requested));
  return { page, pages, items: group.slots.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) };
}

export function resolveTimeGroup({ groups, byId }, state, chosen = '') {
  const selected = byId.get(chosen);
  const desired = selected?.groupKey || state.groupKey;
  return groups.find(group => group.key === desired) || groups[0] || null;
}

export function timeRowPresentation(item, zone, commonOffset) {
  const crossesDay = localDate(item.end, zone) !== item.date;
  const changesOffset = String(item.offset).includes(' → ');
  const details = crossesDay
    ? item.localDays + (!commonOffset ? ' · ' + item.offset : '')
    : !commonOffset ? item.offset : '';
  return {
    time: crossesDay || changesOffset ? item.range : item.time,
    details,
    label: [item.localDays, item.range, item.offset].filter(Boolean).join(' · '),
  };
}

function dateLabel(date) {
  return dt(date + 'T12:00:00Z', 'UTC', {
    weekday: 'short', month: 'short', day: 'numeric',
    ...(date.slice(0, 4) !== localDate(Date.now(), 'UTC').slice(0, 4) ? { year: 'numeric' } : {}),
  });
}
const hourLabel = hour => String(hour).padStart(2, '0') + ':00';
const countLabel = n => t(`${n} 个可约时间`, `${n} available ${n === 1 ? 'time' : 'times'}`);
function groupedOptions(groups, active, commonOffset) {
  const dates = new Map();
  for (const group of groups) {
    if (!dates.has(group.date)) dates.set(group.date, []);
    dates.get(group.date).push(group);
  }
  return [...dates].map(([date, items]) =>
    `<optgroup label="${esc(dateLabel(date))}">${items.map(group =>
      `<option value="${esc(group.key)}"${group.key === active.key ? ' selected' : ''}>${esc(hourLabel(group.hour) + (!commonOffset ? ' · ' + group.offset : ''))}</option>`
    ).join('')}</optgroup>`
  ).join('');
}

// The browser's native select handles the complete set of real available
// hours. Only the selected hour's exact UTC starts are rendered as time rows.
// A user action merely returns the chosen start to the enclosing workflow;
// this component cannot book, reschedule or release an existing reservation.
export function mountTimePicker(host, {
  options, zone, commonOffset = '', chosen = '', state = createTimePickerState(),
  slotAttribute = 'data-time', onSelect,
  emptyTitle = t('这一天暂时没有可约时段', 'No times available on this date'),
  emptyDescription = t('选择其他日期，查看新的可用时间。', 'Choose another date to see available times.'),
  disabled = () => false,
}) {
  if (!host) return null;
  if (!['data-time', 'data-move-slot'].includes(slotAttribute)) throw Error('Invalid time picker attribute');
  if (typeof onSelect !== 'function') throw Error('A selection handler is required');
  const blocked = typeof disabled === 'function' ? disabled : () => !!disabled;
  cancelMotion(host);
  host.classList.add('time-picker');
  const model = buildTimeGroups(options || [], zone);
  let active = resolveTimeGroup(model, state, chosen);
  if (!active) {
    state.groupKey = '';
    state.page = 0;
    host.innerHTML = `<div class="empty booking-empty"><h3>${esc(emptyTitle)}</h3><p>${esc(emptyDescription)}</p></div>`;
    return { selectedElement: () => null, focusSelected: () => false, activeGroup: () => null };
  }
  let page = timeGroupPage(active, state, chosen).page, shown = [];
  state.groupKey = active.key;
  state.page = page;
  const id = (host.id || 'booking-time-picker') + '-hour';
  host.innerHTML = `<div class="time-picker-hour"><button type="button" class="time-picker-step" data-hour-step="-1" aria-label="${t('上一个可约小时', 'Previous available hour')}">${ic('back', 20)}</button>` +
    `<label class="time-picker-hour-field" for="${esc(id)}"><span>${t('可约小时', 'Available hour')}</span><select class="time-picker-hour-select" id="${esc(id)}">${groupedOptions(model.groups, active, commonOffset)}</select></label>` +
    `<button type="button" class="time-picker-step" data-hour-step="1" aria-label="${t('下一个可约小时', 'Next available hour')}">${ic('right', 20)}</button></div>` +
    '<div class="time-picker-context"><strong class="time-picker-date"></strong><span class="time-picker-count" aria-live="polite"></span></div>' +
    `<div class="time-picker-list" role="group" aria-label="${t('该小时内的可约时间', 'Available times in this hour')}"></div>` +
    `<div class="time-picker-pages" hidden><button type="button" class="time-picker-step" data-time-page="-1" aria-label="${t('上一组时间', 'Previous times')}">${ic('back',18)}</button><span class="time-picker-page-count" aria-live="polite"></span><button type="button" class="time-picker-step" data-time-page="1" aria-label="${t('下一组时间', 'Next times')}">${ic('right',18)}</button></div>`;
  const select = $('.time-picker-hour-select', host), list = $('.time-picker-list', host),
    prev = $('[data-hour-step="-1"]', host), next = $('[data-hour-step="1"]', host),
    contextDate = $('.time-picker-date', host), contextCount = $('.time-picker-count', host),
    pager = $('.time-picker-pages', host), pageCount = $('.time-picker-page-count', host),
    prevPage = $('[data-time-page="-1"]', host), nextPage = $('[data-time-page="1"]', host);

  function renderGroup() {
    const at = model.groups.indexOf(active);
    select.value = active.key;
    prev.disabled = at <= 0 || blocked();
    next.disabled = at + 1 >= model.groups.length || blocked();
    select.disabled = blocked();
    const result = timeGroupPage(active, { groupKey: active.key, page });
    page = result.page;
    shown = result.items;
    state.groupKey = active.key;
    state.page = page;
    contextDate.textContent = dateLabel(active.date) + ' · ' + active.offset;
    contextCount.textContent = countLabel(active.slots.length);
    list.classList.toggle('is-dense', shown.length > 6);
    const isBlocked = blocked();
    pager.hidden = result.pages <= 1;
    pageCount.textContent = result.pages > 1 ? `${page * PAGE_SIZE + 1}–${page * PAGE_SIZE + shown.length} / ${active.slots.length}` : '';
    prevPage.disabled = page === 0 || isBlocked;
    nextPage.disabled = page + 1 >= result.pages || isBlocked;
    list.innerHTML = shown.map(item => {
      const { time, details, label } = timeRowPresentation(item, zone, commonOffset);
      return `<button type="button" class="time-picker-row" ${slotAttribute}="${esc(item.start)}" aria-pressed="${item.start === chosen}" aria-label="${esc(label)}"${isBlocked ? ' disabled' : ''}>` +
        `<span class="time-picker-time">${esc(time)}</span>${details ? `<small class="time-picker-detail">${esc(details)}</small>` : ''}` +
        `<span class="time-picker-indicator" aria-hidden="true">${ic(item.start === chosen ? 'check' : 'right', 18)}</span></button>`;
    }).join('');
  }
  function activate(key, explicitSelect) {
    const group = model.groups.find(candidate => candidate.key === key);
    if (blocked() || !group || !host.isConnected || select !== $('.time-picker-hour-select', host)) {
      select.value = active.key;
      return;
    }
    if (active === group) return;
    cancelMotion(host);
    active = group;
    page = 0;
    const focused = document.activeElement;
    renderGroup();
    if ((focused === prev && prev.disabled) || (focused === next && next.disabled)) focusVisible(select);
    // Explicit hour selection can coordinate the small contextual labels;
    // frequent adjacent steps are lightweight native feedback. Neither moves
    // hit targets nor animates a focused input ancestor.
    if (explicitSelect) revealSequence([contextDate, contextCount], { kind: 'disclosure', stagger: 18 });
    else reveal(contextCount, { kind: 'selection' });
  }
  select.addEventListener('change', () => activate(select.value, true));
  for (const button of [prev, next]) button.addEventListener('click', () => {
    const index = model.groups.indexOf(active) + Number(button.dataset.hourStep);
    const target = model.groups[index];
    if (target) activate(target.key, false);
  });
  for (const button of [prevPage, nextPage]) button.addEventListener('click', () => {
    if (blocked() || !host.isConnected || select !== $('.time-picker-hour-select', host)) return;
    const wanted = page + Number(button.dataset.timePage);
    const result = timeGroupPage(active, { groupKey: active.key, page: wanted });
    if (result.page === page) return;
    page = result.page;
    const wasFocused = document.activeElement === button;
    cancelMotion(host);
    renderGroup();
    if (wasFocused && button.disabled) focusVisible($('button', list));
    reveal(pageCount, { kind: 'selection' });
  });
  list.addEventListener('click', event => {
    const button = event.target.closest?.(`button[${slotAttribute}]`);
    if (!button || !list.contains(button) || blocked() || !host.isConnected ||
      list !== $('.time-picker-list', host)) return;
    const start = button.getAttribute(slotAttribute);
    if (shown.some(item => item.start === start)) onSelect(start);
  });
  renderGroup();
  const selectedElement = () => $$(`button[${slotAttribute}]`, list)
    .find(button => button.getAttribute(slotAttribute) === chosen) || null;
  return {
    selectedElement,
    focusSelected: () => focusVisible(selectedElement()),
    activeGroup: () => active.key,
  };
}

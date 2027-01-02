import { $, $$, esc, state, viewDialogReady } from "./ui.js";
import { t } from "./i18n.js";

const ordered = windows => [...windows].sort(([a,b],[c,d]) => a.localeCompare(c) || b.localeCompare(d));
export const sameDayHours = (a,b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

export function copyWeekHours(weekly, source, normalized, targets) {
  const changes = [];
  for (const day of new Set(targets)) {
    if (!Number.isInteger(day) || day < 0 || day > 6 || day === source || sameDayHours(weekly[day], normalized)) continue;
    changes.push({ day, before:structuredClone(weekly[day]), after:structuredClone(normalized) });
    weekly[day] = structuredClone(normalized);
  }
  return changes;
}

export function undoWeekHours(weekly, changes) {
  let kept = 0;
  for (const {day,before,after} of changes) {
    if (!sameDayHours(weekly[day],after)) { kept++; continue; }
    weekly[day] = structuredClone(before);
  }
  return kept;
}

function hoursText(windows) {
  return windows.length ? windows.map(([a,b]) => (a || '…') + '–' + (b || '…')).join(' · ') : t('不可预约','Unavailable');
}

/** The organizer chooses the target days; no changes are written by the dialog. */
export function chooseWeekDays({trigger, source, normalized, weekly, names, order, valid, onApply}) {
  if (!valid() || !viewDialogReady(trigger)) return;
  const epoch = state.accountEpoch, generation = state.generation;
  const d = document.createElement('dialog');
  d.className = 'week-copy-dialog';
  d.setAttribute('aria-labelledby','week-copy-title');
  const choices = order.filter(day => day !== source);
  const disabledDays = new Set(choices.filter(day => sameDayHours(weekly[day], normalized)));
  const allSame = disabledDays.size === choices.length;
  d.innerHTML = '<form><h2 id="week-copy-title" tabindex="-1" autofocus>' +
    esc(t('复制'+names[source]+'的时段','Copy '+names[source]+' hours')) + '</h2>' +
    '<p class="week-copy-source">' + esc(hoursText(normalized)) + '</p>' +
    '<fieldset><legend>' + t('选择要更新的日子','Select days to update') + '</legend>' +
    choices.map(day => '<label class="week-copy-choice"><input type="checkbox" name="day" value="'+day+'"'+
      (disabledDays.has(day)?' disabled':'')+'><span><strong>'+esc(names[day])+'</strong><span>'+
      esc(disabledDays.has(day)?t('时段相同','Same hours'):hoursText(weekly[day]))+'</span></span></label>').join('') +
    '</fieldset><p class="hint" role="status" aria-live="polite" aria-atomic="true" data-copy-count></p>' +
    '<div class="actions"><button type="button" class="btn quiet" data-cancel>'+t('取消','Cancel')+
    '</button><button type="submit" class="btn primary" disabled>'+t('应用到草稿','Apply to draft')+'</button></div></form>';
  document.body.append(d);
  const view = trigger.closest('main'), form = $('form',d), apply = $('button[type=submit]',d);
  const ready = () => trigger.isConnected && valid() && state.accountEpoch===epoch && state.generation===generation && viewDialogReady(d);
  const selected = () => $$('input:checked:not(:disabled)',d).map(input => Number(input.value));
  const update = () => {
    const n = selected().length;
    const count = $('[data-copy-count]',d);
    const text = allSame ? t('其他日子的时段已经相同。','All other days already match.') :
      n ? t('将替换 '+n+' 天的时段。','Hours will be replaced for '+n+(n===1?' day.':' days.')) :
      t('所选日子将使用上方时段。','Selected days will use the hours shown above.');
    if (count.textContent!==text) count.textContent=text;
    apply.disabled=!n;
  };
  const observer = new MutationObserver(() => { if (!trigger.isConnected || !valid()) cleanup(); });
  function cleanup() { observer.disconnect(); d.remove(); }
  if (view) observer.observe(view,{childList:true,subtree:true});
  d.addEventListener('close',cleanup,{once:true});
  form.addEventListener('change',update);
  $('[data-cancel]',d).onclick=()=>d.close();
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const targets=selected();
    if (!ready() || !targets.length) return;
    d.close('apply');onApply(targets);
  });
  update();d.showModal();
}

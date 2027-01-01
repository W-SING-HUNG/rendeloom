import { zonedFormatter, canonicalZone } from "./iana-clock.js";
import { appointmentCreationId,appointmentCreationValues,newAppointmentCreationKey } from "./appointment-creation-key.js";
import { appointmentFieldsData,captureAppointmentFields,restoreAppointmentFields,sameAppointmentFields } from "./appointment-type-draft.js";
import { t as rlText, publicLink, localizedValues } from "./i18n.js";
import { reveal, revealSequence } from "./motion.js";
import { createTimePickerState, mountTimePicker } from "./time-picker.js";
import { focusVisible,keepDateStripFocus } from "./mobile-flow.js";
import { createBookingDateJump,resetBookingDateJump,bookingDateNeedsReview,reviewBookingDateJump,bookingDateToggle,bookingDateForm,bindBookingDateJump } from "./booking-date-jump.js";
import {
  $,
  $$,
  accountApi,
  visitorApi,
  accountDownload,
  visitorDownload,
  saveFileBlob,
  put,
  esc,
  ic,
  kicker,
  TZ,
  zones,
  zoneLabel,
  localDate,
  dt,
  day,
  clock,
  durationLabel,
  bindForm,
  errbox,
  formError,
  toast,
  confirmAction,
  copy,
  linkButton,
  go,
  viewDialogReady,
  state,
} from "./ui.js";

const datePlus = (d, n) => {
  const value = new Date(d + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + n);
  return value.toISOString().slice(0, 10);
};
export const slotClock = (stamp, zone) =>
  dt(stamp, zone, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  });
const offsetFormatters = new Map();
function offsetLabel(stamp, zone) {
  if (!offsetFormatters.has(zone))
    offsetFormatters.set(
      zone,
      zonedFormatter("en-US", {
        timeZone: zone,
        timeZoneName: "shortOffset",
        hour: "2-digit",
        minute: "2-digit",
      }),
    );
  return (
    offsetFormatters
      .get(zone)
      .formatToParts(new Date(stamp))
      .find((part) => part.type === "timeZoneName")?.value || zone
  );
}
export function describeBookingSlots(slots, zone) {
  const offsets = new Set();
  const options = slots.map((s) => {
    const a = offsetLabel(s.start, zone),
      b = offsetLabel(s.end, zone);
    offsets.add(a);
    offsets.add(b);
    return {
      ...s,
      range: clock(s.start, zone) + "—" + clock(s.end, zone),
      offset: a === b ? a : a + " → " + b,
      localDays:
        day(s.start, zone) +
        (localDate(s.start, zone) !== localDate(s.end, zone)
          ? rlText(" 至 ", " to ") + day(s.end, zone)
          : ""),
    };
  });
  return { commonOffset: offsets.size === 1 ? [...offsets][0] : "", options };
}
function checkedBookingSnapshot(booking, id) {
  if (!booking || booking.id !== id || !["confirmed","cancelled"].includes(booking.status) ||
      typeof booking.title !== "string" || typeof booking.typeId !== "string" ||
      typeof booking.timezone !== "string" || !Number.isFinite(Date.parse(booking.start)) ||
      !Number.isFinite(Date.parse(booking.end)) || Date.parse(booking.end)<=Date.parse(booking.start) ||
      !Number.isSafeInteger(booking.sequence) || booking.sequence<0)
    throw Error(rlText("暂时无法核对最新预约，请刷新重试。","Could not check the latest booking. Refresh to try again."));
  return booking;
}
function checkedAvailabilityPage(data, bookingId = null) {
  const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!data || !data.type || typeof data.timezone !== "string" ||
      !date(data.from) || !date(data.firstDate) || !date(data.lastDate) ||
      !Number.isInteger(data.days) || data.days < 1 || data.days > 14 ||
      !Array.isArray(data.slots) || !data.slots.every(s => s && date(s.date) &&
        Number.isFinite(Date.parse(s.start)) && Number.isFinite(Date.parse(s.end)) &&
        Date.parse(s.end)>Date.parse(s.start)))
    throw Error(rlText("未能获取完整的可用时间，请刷新重试。","Could not get the available times. Refresh to try again."));
  if(bookingId)checkedBookingSnapshot(data.booking,bookingId);
  return data;
}
export function preferredBookingDate(data) {
  const start = data?.from;
  if (!start) return null;
  let earliest = null;
  for (const slot of data.slots || []) {
    if (slot.date < start || slot.date > data.lastDate) continue;
    if (earliest === null || slot.date < earliest) earliest = slot.date;
  }
  return earliest || start;
}
export function bookingRange(start, end, zone) {
  const full = {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  };
  const begin = dt(start, zone, full);
  if (!end) return begin;
  const a = offsetLabel(start, zone),
    b = offsetLabel(end, zone);
  const differentDate = localDate(start, zone) !== localDate(end, zone);
  const finish = differentDate
    ? dt(end, zone, {
        ...full,
        ...(a === b ? { timeZoneName: undefined } : {}),
      })
    : a === b
      ? clock(end, zone)
      : slotClock(end, zone);
  return begin + rlText(" 至 ", " to ") + finish;
}
function chosenDateLabel(date, hostZone, displayZone) {
  if (!date) return "";
  const label=dt(date+"T12:00:00Z","UTC",{weekday:"short",month:"short",day:"numeric",year:"numeric"});
  return hostZone===displayZone ? label : rlText("发起人日期：","Host date: ")+label+" · "+zoneLabel(hostZone);
}
const path = (id) => "/book/" + encodeURIComponent(id);
const typeDefaults = {
  title: "",
  description: "",
  location: "",
  duration: 30,
  step: 15,
  bufferBefore: 0,
  bufferAfter: 0,
  minNotice: 120,
  horizonDays: 30,
  dailyLimit: 0,
  active: true,
};
const numberFields = localizedValues(() => [
  ["duration", rlText("预约时长（分钟）", "Duration (minutes)"), 5, 480],
  [
    "step",
    rlText("可选时间间距（分钟）", "Time-slot interval (minutes)"),
    5,
    120,
  ],
  [
    "bufferBefore",
    rlText("预约前缓冲（分钟）", "Buffer before (minutes)"),
    0,
    180,
  ],
  [
    "bufferAfter",
    rlText("预约后缓冲（分钟）", "Buffer after (minutes)"),
    0,
    180,
  ],
  [
    "minNotice",
    rlText("至少提前（分钟）", "Minimum notice (minutes)"),
    0,
    10080,
  ],
  [
    "horizonDays",
    rlText("最远可提前预约（天）", "Booking horizon (days)"),
    1,
    180,
  ],
  [
    "dailyLimit",
    rlText(
      "该链接每天预约数（0 为不限）",
      "Daily bookings per link (0 = unlimited)",
    ),
    0,
    100,
  ],
]);
export function appointmentPayload(fd, version) {
  const data = {
    title: String(fd.get("title") ?? "").trim(),
    description: String(fd.get("description") ?? "").trim(),
    location: String(fd.get("location") ?? "").trim(),
    active: fd.get("active") === "on",
  };
  if (!data.title)
    throw Error(rlText("请填写预约名称。", "Enter a booking name."));
  for (const [key, label, min, max] of numberFields()) {
    const value = Number(fd.get(key));
    if (!Number.isInteger(value) || value < min || value > max)
      throw Error(
        label +
          rlText("应在 ", " must be between ") +
          min +
          rlText(" 至 ", " to ") +
          max +
          rlText(" 之间。", " ."),
      );
    data[key] = value;
  }
  if (version !== undefined) data.version = version;
  else if (fd.has("timezone")) {
    const timezone = String(fd.get("timezone"));
    try {
      canonicalZone(timezone);
    } catch {
      throw Error(rlText("请选择有效时区。", "Choose a valid time zone."));
    }
    data.timezone = timezone;
  }
  return data;
}
function editorFields(t) {
  const num = ([key, label, min, max]) =>
    "<label>" + label + '<input type="number" name="' + key + '" value="' +
    Number(t[key]) + '" min="' + min + '" max="' + max + '" step="1" required></label>';
  return (
    rlText('<label>预约名称<input name="title" value="','<label>Booking name<input name="title" value="') +
    esc(t.title) + rlText('" required maxlength="120" placeholder="例如：30 分钟交流"></label>','" required maxlength="120" placeholder="e.g. 30-minute conversation"></label>') +
    num(numberFields()[0]) +
    '<label class="switch-label"><input type="checkbox" name="active" ' +
    (t.active ? "checked" : "") + rlText("> 开放此预约链接</label>", "> Enable this booking link</label>") +
    '<details class="booking-option-disclosure rotate-code"><summary>' +
    rlText("地点与说明（选填）","Location and description (optional)") +
    '<small class="hint" data-optional-filled>' + (t.location||t.description ? ' · '+rlText("已填写","Provided") : "") + '</small>' +
    '</summary><div>' +
    rlText('<label>到访地点或会议链接<input name="location" maxlength="180" value="','<label>Meeting location or link<input name="location" maxlength="180" value="') +
    esc(t.location || "") + rlText('"></label><label>预约说明<textarea name="description" maxlength="1000" rows="3">','"></label><label>Booking description<textarea name="description" maxlength="1000" rows="3">') +
    esc(t.description || "") + '</textarea></label></div></details>' +
    '<details class="booking-option-disclosure rotate-code"><summary>' +
    rlText("提前预约与其他规则","Notice and booking rules") + '</summary><p class="hint" data-booking-rules-summary>' +
    esc(rlText("时间间距 "+t.step+" 分钟 · 提前 "+t.minNotice+" 分钟 · 未来 "+t.horizonDays+" 天",
      t.step+" min interval · "+t.minNotice+" min notice · "+t.horizonDays+" day horizon")) +
    '</p><div class="booking-field-grid">' +
    numberFields().slice(1).map(num).join("") + '</div></details>'
  );
}
export async function renderAppointmentTypes(valid = () => true) {
  const navigation=state.navigationDraft,owner=state.user?.id;
  const api=accountApi(valid),writeApi=accountApi(valid,owner,{lateWrites:true});
  let [{ types }, { schedule }] = await Promise.all([
    api("/api/appointment-types"),
    api("/api/availability"),
  ]);
  if (!valid()) return;
  const remembered=navigation?.take("appointment-type");
  let editor=remembered?.editor??null,baseline=remembered?.baseline??null,
    fields=remembered?.fields??null,disclosures=remembered?.disclosures??[false,false],
    operation=remembered?.operation??null,conflict=!!remembered?.conflict,form=null,
    restored=!!remembered,listNotice="",reviewed=false,errorMessage="",listLoading=false,listLoadError=false,lastSaved=null;
  const currentType=()=>editor==="new"?typeDefaults:types.find(t=>t.id===editor);
  const fetchTypes=async()=>{
    const result=await api("/api/appointment-types");
    if(valid())types=result.types;
  };
  function capture(){
    if(!form?.isConnected)return;
    fields=captureAppointmentFields(form);
    disclosures=$$("details.booking-option-disclosure",form).map(d=>d.open);
  }
  const dirty=()=>!!(editor&&fields&&baseline&&!sameAppointmentFields(fields,baseline.fields));
  function snapshot(collect=true){
    if(collect)capture();
    if(!editor||!baseline||!fields||(!dirty()&&!operation))return null;
    return {editor,baseline,fields,disclosures,operation,conflict};
  }
  function currentStatus(){
    if(operation?.phase==="pending")return rlText("正在保存预约链接…","Saving booking link…");
    if(operation?.phase==="conflict")return rlText("这次创建对应的链接已更改或不可用。请核对预约链接。","The link from this creation request has changed or is unavailable. Review your booking links.");
    if(operation?.phase==="uncertain"&&operation.unkeyed)return rlText(
      "尚未确认是否保存成功。请先查看已有预约链接，避免重复创建。",
      "The save result is not confirmed. Review your existing booking links before creating another.");
    if(operation?.phase==="uncertain")return reviewed
      ?rlText("尚未找到对应的保存结果。可以重试同一次请求。","The saved result has not been found yet. You can retry the same request.")
      :rlText("尚未确认保存结果。请先核对，或重试同一次请求。","The save result is not confirmed yet. Check the result or retry the same request.");
    if(conflict)return rlText("其他页面已更新此链接。未保存的编辑仍在，请核对最新设置。","This link changed on another page. Your edits are kept; review the latest settings.");
    if(dirty())return restored?rlText("已恢复未保存的更改","Unsaved changes restored"):rlText("尚未保存","Unsaved changes");
    return "";
  }
  const isCurrent=()=>valid()&&state.identityKnown&&state.user?.id===owner;
  function sync(collect=true){
    if(!isCurrent())return;
    navigation?.saveAppointmentType(snapshot(collect));state.formTouched=dirty()||!!operation;
    const status=$("#type-draft-status");if(status){status.textContent=currentStatus();status.hidden=!status.textContent;}
  }
  state.captureDraft={owner,read(){
    if(!valid())return null;
    const value=snapshot();
    return value?{kind:"appointment-type",value}:null;
  }};
  function clearDraft(notice=""){
    editor=null;baseline=null;fields=null;operation=null;conflict=false;restored=false;reviewed=false;
    disclosures=[false,false];listNotice=notice;errorMessage="";form=null;
    if(isCurrent()){navigation?.saveAppointmentType(null);state.formTouched=false;}
  }
  const equivalent=(type,payload)=>JSON.stringify(appointmentCreationValues(type))===JSON.stringify(appointmentCreationValues(payload));
  function equivalentFields(type){
    try{return equivalent(type,appointmentPayload(appointmentFieldsData(fields)));}catch{return false;}
  }
  function normalizeInitialZone(){
    if(editor==="new"&&baseline&&fields&&schedule.version!==0&&!operation){
      delete baseline.fields.timezone;delete fields.timezone;
    }
  }
  function reconcile(){
    if(!editor)return;
    if(editor!=="new"){
      const actual=currentType();
      if(!actual){clearDraft(rlText("这条预约链接已不在列表中。","This booking link is no longer in your list."));return;}
      if(baseline&&actual.version!==baseline.version){
        if(equivalentFields(actual)){
          clearDraft(rlText("预约链接已保存","Booking link saved"));return;
        }
        conflict=true;operation=null;
      }
    }else if(operation?.creationId){
      const actual=types.find(t=>t.id===operation.creationId);
      if(actual){
        if(actual.version===1&&equivalent(actual,operation.payload)){
          clearDraft(rlText("预约链接已保存","Booking link saved"));return;
        }
        operation.phase="conflict";
      }
    }
    normalizeInitialZone();
  }
  reconcile();
  const locked=()=>!!operation;
  const reviewOnly=()=>operation?.phase==="uncertain"&&operation.unkeyed;
  const submitBlocked=()=>conflict||reviewOnly()||["pending","conflict"].includes(operation?.phase);
  function focusSaved(type,fresh){
    const next=$$(fresh&&type.active?"[data-copy-type]":"[data-edit-type]")
      .find(x=>x.dataset.copyType===type.id||x.dataset.editType===type.id);
    focusVisible(next||$("#new-type"),{block:"nearest",blockMargin:8});
    revealSequence([next?.closest("article")?.querySelector(".tile-icon"),next?.closest("article")?.querySelector(".pill")].filter(Boolean),{kind:"confirmation"});
  }
  async function refreshSavedList(){
    listLoading=true;listLoadError=false;draw();
    try{
      const [result,availability]=await Promise.all([api("/api/appointment-types"),api("/api/availability")]);
      if(!isCurrent())return;
      types=result.types;schedule=availability.schedule;listLoading=false;
      draw();
      if(document.activeElement===document.body||document.activeElement===$("#main")){
        const actual=lastSaved&&types.find(t=>t.id===lastSaved.id);
        if(actual)focusSaved(actual,lastSaved.fresh);else focusVisible(lastSaved?$("#new-type"):$("#main h1"));
      }
    }catch(e){
      if(!isCurrent())return;
      listLoading=false;listLoadError=true;draw();focusVisible($("#type-list-retry"));
    }
  }
  function saved(type,fresh,late=false){
    clearDraft(rlText("预约链接已保存","Booking link saved"));
    // An old response must never replace a newly opened view's current
    // records, or show an earlier timezone after the first link is created.
    if(late||fresh&&schedule.version===0){lastSaved={id:type.id,fresh};void refreshSavedList();}
    else{
      types=fresh?[type,...types.filter(t=>t.id!==type.id)]:types.map(t=>t.id===type.id?type:t);
      draw();focusSaved(type,fresh);
    }
    toast(rlText("预约链接已保存","Booking link saved"));
  }
  state.onAppointmentDraftSettled=({token,value,outcome})=>{
    if(!isCurrent()||operation?.token!==token)return;
    if(outcome.kind==="saved"){saved(outcome.type,outcome.fresh,outcome.late);return;}
    if(value){
      editor=value.editor;baseline=value.baseline;fields=value.fields;disclosures=value.disclosures;
      operation=value.operation;conflict=value.conflict;
    }else{operation=null;conflict=!!outcome.conflict;}
    reviewed=false;restored=false;errorMessage=outcome.message||"";
    draw();
    if(errorMessage&&form)formError(form,errorMessage);
  };
  function draw() {
    if (!valid()) return;
    form=null;
    if(listLoading||listLoadError){
      put('<section class="wrap page booking-links-page"><div class="page-heading"><div>'+kicker(rlText("个人预约","Personal bookings"))+
        '<h1>'+rlText("预约链接","Booking links")+'</h1></div></div><section class="panel">'+
        '<p role="status">'+esc(listLoading?rlText("正在加载预约链接…","Loading booking links…"):
          lastSaved?rlText("预约链接已保存。暂时无法加载列表，请重试。","The booking link was saved. Could not load the list. Try again."):
            rlText("暂时无法加载预约链接，请重试。","Could not load booking links. Try again."))+'</p>'+
        (listLoadError?'<button type="button" class="btn quiet" id="type-list-retry">'+rlText("重试","Try again")+'</button>':"")+'</section></section>',
        rlText("预约链接","Booking links"));
      $("#type-list-retry")?.addEventListener("click",refreshSavedList);return;
    }
    const current = currentType();
    put(
      '<section class="wrap page booking-links-page"><div class="page-heading"><div>' +
        kicker(rlText("个人预约", "Personal bookings")) +
        rlText(
          "<h1>预约链接</h1><p>把链接发给对方，让对方从你的空闲时段里选时间。</p>",
          "<h1>Booking links</h1><p>Share a link so people can choose a time when you’re free.</p>",
        ) + "</div>" +
        (current ? "" : '<button class="btn primary" id="new-type">' + ic("plus") + rlText(" 新建链接", " New link") + "</button>") +
        '</div><div class="workbench-subnav"><a href="/availability">' + ic("clock", 15) +
        rlText(" 设置可用时间", " Set availability") + '</a><a href="/bookings">' + ic("calendar", 15) +
        rlText(" 查看预约记录", " View bookings") + "</a></div>" +
        (listNotice?'<p class="hint" role="status">'+esc(listNotice)+"</p>":"") +
        (!current && (types.length || schedule.version) ? '<p class="hint">' +
          rlText("可预约时段按此时区显示：", "Availability time zone: ") + esc(zoneLabel(schedule.timezone)) + "</p>" : "") +
        (current
          ? '<section class="panel booking-editor"><div class="panel-heading"><div><h2>' +
            (editor === "new"
              ? rlText("新建预约链接", "New booking link")
              : rlText("编辑预约链接", "Edit booking link")) +
            rlText(
              '</h2><p>缓冲也须在可用时间内，不会与已确认预约重叠。</p></div><button class="icon-btn" id="close-type" aria-label="关闭编辑">',
              '</h2><p>Buffers must also fall within your availability without overlapping confirmed bookings.</p></div><button class="icon-btn" id="close-type" aria-label="Close editor">',
            ) +
            ic("no") +
            '</button></div><form id="type-form">' +
            '<p id="type-draft-status" class="hint" role="status" hidden></p>' +
            (editor === "new" && schedule.version === 0
              ? rlText(
                  '<label>首次规则时区<select name="timezone">',
                  '<label>Initial time zone<select name="timezone">',
                ) +
                zones(TZ) +
                rlText(
                  '</select></label><p class="hint">首次创建时按此时区生成默认工作时间，之后可在可用时间中自行修改。</p>',
                  '</select></label><p class="hint">The first link uses this time zone for default working hours. You can change it later in Availability.</p>',
                )
              : "") +
            editorFields(current) +
            errbox +
            '<div class="actions">'+(reviewOnly()
              ?'<button type="button" class="btn primary" id="type-review-links">'+rlText("查看已有预约链接","Review booking links")+'</button>'
              :'<button class="btn primary" type="submit"'+(submitBlocked()?" disabled":"")+'>'+
                (operation?.phase==="uncertain"?rlText("重试同一次保存","Retry this save"):rlText("保存预约链接","Save booking link"))+
                '</button>'+(operation&&operation.phase!=="pending"?'<button type="button" class="btn quiet" id="type-check-save">'+rlText("核对保存结果","Check saved result")+'</button>':""))+
            (conflict&&!operation?'<button type="button" class="btn quiet" id="type-reload">'+rlText("加载最新设置","Reload latest settings")+'</button>':"")+
            '</div></form></section>'
          : "") +
        (current ? "" : types.length
          ? '<div class="work-grid">' +
            types
              .map(
                (t) =>
                  '<article class="work-card type-card"><div class="type-top"><span class="tile-icon">' +
                  ic("calendar", 24) +
                  '</span><span class="pill ' +
                  (t.active ? "done" : "") +
                  '">' +
                  (t.active
                    ? rlText("开放预约", "Open for bookings")
                    : rlText("已关闭", "Closed")) +
                  "</span></div><h2>" +
                  esc(t.title) +
                  '</h2><p class="type-duration">' +
                  ic("clock", 16) +
                  " " +
                  esc(durationLabel(t.duration)) +
                  rlText(" · 未来 ", "  · Next ") +
                  Number(t.horizonDays) +
                  rlText(
                    " 天</p>",
                    Number(t.horizonDays) === 1 ? " day</p>" : " days</p>",
                  ) +
                  (t.description
                    ? '<p class="pre trunc-desc">' + esc(t.description) + "</p>"
                    : "") +
                  '<div class="actions">' +
                  (t.active
                    ? '<button class="btn primary small" data-copy-type="' +
                      esc(t.id) +
                      '">' +
                      ic("link", 15) +
                      rlText(
                        ' 复制链接</button><a href="',
                        ' Copy link</button><a href="',
                      ) +
                      path(t.id) +
                      rlText(
                        '" class="btn quiet small">查看</a>',
                        '" class="btn quiet small">View</a>',
                      )
                    : "") +
                  '<button class="btn quiet small" data-edit-type="' +
                  esc(t.id) +
                  rlText('">编辑</button>', '">Edit</button>') +
                  '<button class="text-button" data-close-type="' +
                  esc(t.id) +
                  rlText('">归档</button>', '">Archive</button>') +
                  "</div></article>",
              )
              .join("") +
            "</div>"
          : '<div class="list-blank"><span class="list-blank-icon" aria-hidden="true">' +
              ic("link", 22) + '</span><div><h2>' + rlText("还没有预约链接", "No booking links yet") + '</h2><p>' +
              (schedule.version ? rlText("新建链接时，选择会面时长即可沿用已保存的可用时间。", "Choose a meeting length. Your link will use your saved availability.") :
                rlText("新建时可以选择时长和时区，再把链接发给对方。", "Choose a meeting length and time zone, then share the link.")) + "</p></div></div>") +
        "</section>",
      rlText("预约链接", "Booking links"),
    );
    function open(id) {
      editor=id;baseline=null;fields=null;operation=null;conflict=false;restored=false;reviewed=false;errorMessage="";listNotice="";disclosures=[false,false];
      draw();
      $("#type-form input[name=title]")?.focus();
    }
    const newType = $("#new-type");
    if (newType) newType.onclick = () => open("new");
    $$("[data-edit-type]").forEach(
      (b) => (b.onclick = () => open(b.dataset.editType)),
    );
    $$("[data-copy-type]").forEach(
      (b) => (b.onclick = async () => {
        const url=publicLink(path(b.dataset.copyType));
        try{
          await api.verify();
          if(valid())await copy(url);
        }catch(e){if(valid())toast(e.message);}
      }),
    );
    $$("[data-close-type]").forEach(
      (b) =>
        (b.onclick = async () => {
          const t = types.find((x) => x.id === b.dataset.closeType);
          if (
            !(await confirmAction(
              rlText("归档这个预约链接？", "Archive this booking link?"),
              rlText(
                "该链接将从预约链接列表中移除，访客不能再发起新预约。已有预约和记录保持不变。",
                "The link will be removed from your list and won't accept new bookings. Existing bookings and records stay unchanged.",
              ),
              rlText("归档链接", "Archive link"),
            ))
          )
            return;
          try {
            await api(
              "/api/appointment-types/" + encodeURIComponent(t.id),
              "DELETE",
            );
            await fetchTypes();
            if (valid()) {
              draw();
              toast(rlText("预约链接已归档", "Booking link archived"));
            }
          } catch (e) {
            toast(e.message);
          }
        }),
    );
    if(current){
      form=$("#type-form");
      if(!baseline){
        baseline={version:editor==="new"?null:current.version,fields:captureAppointmentFields(form)};
        fields=structuredClone(baseline.fields);
      }else{
        normalizeInitialZone();
        restoreAppointmentFields(form,fields);
      }
      const typeForm=form;
      function updateSummaries(){
        const f=typeForm.elements;
        $("[data-optional-filled]",typeForm).textContent=(f.location.value.trim()||f.description.value.trim())?" · "+rlText("已填写","Provided"):"";
        $("[data-booking-rules-summary]",typeForm).textContent=rlText(
          "时间间距 "+f.step.value+" 分钟 · 提前 "+f.minNotice.value+" 分钟 · 未来 "+f.horizonDays.value+" 天",
          f.step.value+" min interval · "+f.minNotice.value+" min notice · "+f.horizonDays.value+" day horizon");
      }
      updateSummaries();
      for(const [i,disclosure] of $$("details.booking-option-disclosure",typeForm).entries()){
        disclosure.open=!!disclosures[i];
        disclosure.addEventListener("toggle",()=>{
          if(!isCurrent()||!disclosure.isConnected)return;
          if(disclosure.open!==disclosures[i]&&disclosure.open)revealSequence([$("summary small",disclosure),$(".hint",disclosure)].filter(Boolean),{kind:"disclosure"});
          sync();
        });
      }
      if(locked())$$("input,select,textarea",typeForm).forEach(control=>control.disabled=true);
      $("#close-type").disabled=operation?.phase==="pending";
      for(const event of ["input","change"])typeForm.addEventListener(event,e=>{
        e.stopPropagation();if(operation)return;
        restored=false;updateSummaries();sync();
      });
      async function closeEditor(){
        if(typeForm.dataset.busy||operation?.phase==="pending"||!isCurrent())return;
        capture();
        const review=!!operation,refresh=review||conflict;
        if((dirty()||operation)&&!(await confirmAction(
          review?rlText("查看已有预约链接？","Review your booking links?"):rlText("关闭编辑？","Close the editor?"),
          review?rlText("将关闭本次编辑并重新加载列表，请先核对是否已保存。","Close this editor and reload your links to check whether the earlier save succeeded."):
            operation?rlText("保存结果尚未确认。关闭后请在预约链接中核对。","The save result is not confirmed. Review your booking links after closing."):
            rlText("本次未保存的内容会被清除。","Unsaved changes will be discarded."),
          review?rlText("查看链接","Review links"):rlText("关闭","Close"))))return;
        if(!isCurrent()||!typeForm.isConnected||typeForm.dataset.busy)return;
        if(refresh){
          lastSaved=null;clearDraft(review?rlText("请核对已有预约链接。","Review your existing booking links."):"");
          void refreshSavedList();return;
        }
        const previous=editor;clearDraft();draw();
        focusVisible($$("[data-edit-type]").find(x=>x.dataset.editType===previous)||$("#new-type"),{block:"nearest",blockMargin:8});
      }
      $("#close-type").onclick=closeEditor;
      $("#type-review-links")?.addEventListener("click",closeEditor);
      typeForm.addEventListener("invalid",e=>{const disclosure=e.target.closest("details");if(disclosure)disclosure.open=true;},true);
      // These are read-only checks, but do not let a second check, retry,
      // close or edit race with the settings the user has just agreed to reload.
      function lockCheck(trigger,message){
        const controls=[...$$("input,select,textarea,button",typeForm),$("#close-type")].filter(Boolean),
          original=controls.map(control=>[control,control.disabled]);
        typeForm.dataset.busy="1";typeForm.setAttribute("aria-busy","true");
        const live=$("[data-form-status]");
        if(live)live.textContent=message;
        formError(typeForm,"");
        for(const control of controls)control.disabled=true;
        return ()=>{
          if(!typeForm.isConnected)return;
          delete typeForm.dataset.busy;typeForm.removeAttribute("aria-busy");
          if(live?.isConnected)live.textContent="";
          for(const [control,disabled] of original)control.disabled=disabled;
          if(trigger.isConnected&&(document.activeElement===document.body||document.activeElement===trigger))
            focusVisible(trigger,{block:"nearest",blockMargin:8});
        };
      }
      $("#type-reload")?.addEventListener("click",async e=>{
        if(typeForm.dataset.busy||!isCurrent())return;
        const trigger=e.currentTarget;
        if(!(await confirmAction(rlText("加载最新设置？","Reload latest settings?"),
          rlText("本次未保存的编辑会被清除。","Unsaved changes will be discarded."),rlText("加载","Reload"))))return;
        if(!isCurrent()||!typeForm.isConnected||typeForm.dataset.busy)return;
        const unlock=lockCheck(trigger,rlText("正在加载最新设置…","Loading latest settings…"));
        try{
          await fetchTypes();if(!isCurrent()||!typeForm.isConnected)return;
          const still=currentType();
          if(!still){clearDraft(rlText("这条预约链接已不在列表中。","This booking link is no longer in your list."));draw();return;}
          baseline=null;fields=null;conflict=false;disclosures=[false,false];restored=false;errorMessage="";
          navigation?.saveAppointmentType(null);draw();focusVisible($("#type-form input[name=title]"));
        }catch(e){if(isCurrent())formError(typeForm,e.message);}
        finally{unlock();}
      });
      $("#type-check-save")?.addEventListener("click",async e=>{
        if(!isCurrent()||!operation||operation.phase==="pending"||typeForm.dataset.busy)return;
        const trigger=e.currentTarget,captured=operation.token,
          unlock=lockCheck(trigger,rlText("正在核对保存结果…","Checking saved result…"));
        try{
          await fetchTypes();if(!isCurrent()||!typeForm.isConnected||operation?.token!==captured)return;
          const actual=types.find(t=>t.id===(operation.creationId||editor));
          if(actual&&equivalent(actual,operation.payload)&&
            (operation.creationId?actual.version===1:actual.version!==baseline.version)){
            saved(actual,editor==="new");return;
          }
          if(editor!=="new"&&!actual){
            clearDraft(rlText("这条预约链接已不在列表中。","This booking link is no longer in your list."));draw();return;
          }
          if(actual&&(editor==="new"||actual.version!==baseline.version)){
            if(editor==="new")operation.phase="conflict";
            else{operation=null;conflict=true;}
          }
          reviewed=true;sync(false);draw();focusVisible($("#type-check-save")||$("#type-reload"));
        }catch(error){if(isCurrent())formError(typeForm,error.message);}
        finally{unlock();}
      });
      typeForm.addEventListener("submit",e=>{
        if(!submitBlocked())return;
        e.preventDefault();e.stopImmediatePropagation();
      },true);
      bindForm(typeForm,async(fd)=>{
        if(!isCurrent()||submitBlocked())return;
        capture();
        const fresh=editor==="new",retry=operation?.phase==="uncertain",
          payload=retry?operation.payload:appointmentPayload(fd,fresh?undefined:baseline.version),
          target=fresh?"/api/appointment-types":"/api/appointment-types/"+encodeURIComponent(editor),
          token=crypto.randomUUID?.()||newKey();
        // The older browser's unkeyed create never guaranteed
        // creation replay. Retain a single ordinary save on a protected
        // local HTTP installation lacking Web Crypto digest support.
        const unkeyed=fresh&&(retry?!!operation.unkeyed:!crypto.subtle);
        operation={token,phase:"pending",payload,creationId:retry?operation.creationId:null,unkeyed};
        reviewed=false;restored=false;errorMessage="";
        sync(false);
        $$("input,select,textarea",typeForm).forEach(control=>control.disabled=true);
        $("#close-type").disabled=true;
        const settle=(value,outcome)=>navigation?.settleAppointmentType(owner,token,value,outcome);
        let dispatched=false;
        try{
          if(fresh&&!operation.unkeyed&&!payload.creationKey){
            payload.creationKey=await newAppointmentCreationKey(payload);
            operation.creationId=await appointmentCreationId(owner,payload.creationKey);
            // No network write was sent if the user left while generating
            // the key. Preserve ordinary editable input in that case.
            if(!isCurrent()){
              settle(dirty()?{...snapshot(false),operation:null}:null,{kind:"not-sent"});return;
            }
            sync(false);
          }
          dispatched=true;
          const result=await writeApi(target,fresh?"POST":"PUT",payload);
          const correctId=fresh&&operation.unkeyed?/^[0-9a-f]{32}$/.test(result?.type?.id||""):
            result?.type?.id===(fresh?operation.creationId:editor);
          if(!result?.type||!correctId||!equivalent(result.type,payload))
            throw Error(rlText("没有收到完整的保存结果。","The save result was incomplete."));
          settle(null,{kind:"saved",type:result.type,fresh,late:!valid()});
        }catch(error){
          const code=error.code||"",known=Number.isInteger(error.status)&&error.status<500;
          let nextOperation=operation,nextConflict=conflict;
          if(!dispatched&&!retry)nextOperation=null;
          else if(code==="update_conflict"&&!fresh){nextOperation=null;nextConflict=true;}
          else if(code==="appointment_creation_conflict"||code==="appointment_creation_mismatch")nextOperation={...operation,phase:"conflict"};
          else if(known&&!retry&&![401,403].includes(error.status))nextOperation=null;
          else nextOperation={...operation,phase:"uncertain"};
          const value=dirty()||nextOperation?{...snapshot(false),operation:nextOperation,conflict:nextConflict}:null;
          settle(value,{kind:"error",conflict:nextConflict,message:nextOperation?.phase==="uncertain"?"":dispatched?error.message:
            rlText("暂时无法准备保存，请重试。","Could not prepare the save. Try again.")});
        }
      },{submitDisabled:submitBlocked});
      sync(false);
    }else form=null;
  }
  draw();
  state.translateVote=()=>{capture();draw();};
}
const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
const validKey = (key) => /^[0-9a-f]{64}$/.test(key || "");
export function receiptPath(result, key) {
  const path = result?.managePath;
  const match =
    typeof path === "string" &&
    path.match(/^\/booking\/([a-f0-9]{32})#key=([a-f0-9]{64})$/);
  if (!match || !validKey(key) || match[2] !== key)
    throw Error(
      rlText(
        "未收到完整的预约管理链接，请检查已有预约。",
        "The complete booking management link was not received. Check for an existing booking.",
      ),
    );
  return path;
}
export async function lookupReceipt(id, key, api=visitorApi()) {
  if (!/^[a-f0-9]{32}$/.test(id) || !validKey(key))
    throw Error(
      rlText("预约编号不完整。", "The booking reference is incomplete."),
    );
  return receiptPath(
    await api("/api/book/" + encodeURIComponent(id) + "/receipt", "POST", {
      key,
    }),
    key,
  );
}
export const canResetAttempt = (e) =>
  e?.code === "slot_unavailable" ||
  e?.status === 400 ||
  e?.code === "validation";

const pendingStore = (id) => "rendeloom-booking-attempt:" + id;
function loadPending(id) {
  try {
    const r = JSON.parse(sessionStorage.getItem(pendingStore(id)) || "null");
    if (
      r &&
      validKey(r.key) &&
      Number.isFinite(Date.parse(r.start)) &&
      typeof r.fingerprint === "string"
    )
      return r;
  } catch {}
  return null;
}
function rememberPending(id, pending) {
  try {
    sessionStorage.setItem(
      pendingStore(id),
      JSON.stringify({
        key: pending.key,
        start: pending.start,
        fingerprint: pending.fingerprint,
      }),
    );
  } catch {}
}
function clearPending(id) {
  try {
    sessionStorage.removeItem(pendingStore(id));
  } catch {}
}
async function fingerprint(data) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([data.start, data.name, data.contact, data.note]),
  );
  if (!crypto.subtle) return "";
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
export function normalizeGuest(start, fd) {
  return {
    start,
    name: String(fd.get("name") ?? "")
      .trim()
      .normalize("NFC"),
    contact: String(fd.get("contact") ?? "")
      .trim()
      .normalize("NFC"),
    note: String(fd.get("note") ?? "")
      .trim()
      .normalize("NFC"),
  };
}
function guestForm(fields, selected, zone, pending, end) {
  return (
    '<section class="panel booking-details-panel">' +
    (pending ? "" : '<p class="booking-step">' + rlText("第 3 步，共 3 步", "Step 3 of 3") + '</p>') +
    '<h2>' +
    (pending
      ? rlText("再次确认原预约", "Confirm the previous booking again")
      : rlText("填写预约资料", "Your booking details")) +
    '</h2><div class="booking-selection-summary" id="booking-selected-summary"><span class="booking-selection-mark">' +
    ic("check", 18) + '</span><div><span class="meta">' + rlText("所选时间", "Selected time") +
    '</span><p>' + esc(bookingRange(selected, end, zone)) + '</p></div></div>' +
    (pending ? "" : '<button type="button" class="btn quiet booking-change-time" id="change-booking-time">' +
      ic("back", 16) + rlText("更改日期或时间", "Change date or time") + '</button>') +
    (pending
      ? rlText(
          '<p class="notice">上一次预约的结果尚未确认，请用相同资料重试；不会重复占用时间。</p>',
          '<p class="notice">The previous booking has not been confirmed. Retry with the same details; this won\'t reserve the time twice.</p>',
        )
      : "") +
    rlText(
      '<form id="guest-booking"><label>你的称呼<input name="name" maxlength="60" autocomplete="name" required value="',
      '<form id="guest-booking"><label>Your name<input name="name" maxlength="60" autocomplete="name" required value="',
    ) +
    esc(fields.name) +
    rlText(
      '"></label><label>联系方式（邮箱或电话）<input name="contact" maxlength="128" autocomplete="email" required value="',
      '"></label><label>Contact information (email or phone)<input name="contact" maxlength="128" autocomplete="email" required value="',
    ) +
    esc(fields.contact) +
    rlText(
      '"></label><label>给发起人的留言 <small>选填</small><textarea name="note" maxlength="500" rows="3">',
      '"></label><label>Message to the host <small>Optional</small><textarea name="note" maxlength="500" rows="3">',
    ) +
    esc(fields.note) +
    rlText(
      '</textarea></label><p class="hint">资料仅用于此次预约，发起人可以查看。确认后请保存私人管理链接，可随时查阅或取消。</p>',
      '</textarea></label><p class="hint">Your details are used for this booking and visible to its host. Save the private management link after confirmation to view or cancel it later.</p>',
    ) +
    errbox +
    '<div class="actions"><button class="btn primary" type="submit">' +
    (pending
      ? rlText("确认原预约结果", "Check previous booking")
      : rlText("确认预约", "Confirm booking")) +
    " " +
    ic("check") +
    "</button>" +
    (pending
      ? rlText(
          '<button class="btn quiet" type="button" id="abandon-attempt">开始另一个预约</button>',
          '<button class="btn quiet" type="button" id="abandon-attempt">Start another booking</button>',
        )
      : "") +
    "</div></form></section>"
  );
}
export async function renderBookingPage(id, valid = () => true) {
  const api=visitorApi(valid);
  let pending = loadPending(id),
    data = null,
    zone = TZ,
    chosen = pending?.start || "",
    selectedDate = null;
  let fields = { name: "", contact: "", note: "" };
  let revision = 0, loadingWeek = false, availabilityUnknown = false;
  let receiptChecking = false,
    removedReceipt = false;
  let selectingTime = false, choosingDate = true, aboutOpen = null;
  const pickerState = createTimePickerState(),dateJump=createBookingDateJump();
  const compactBooking = window.matchMedia("(max-width: 600px), (max-width: 900px) and (max-height: 500px) and (pointer: coarse)");
  const busy = () => loadingWeek || receiptChecking || !!$("#guest-booking")?.dataset.busy;
  const bookingStage = () => pending ? "is-recovery" : chosen && !selectingTime ? "is-confirmation" : "is-choosing";
  const base = "/api/book/" + encodeURIComponent(id);
  try {
    data = await api(base);
  } catch (e) {
    if (!pending) throw e;
  }
  if (!valid()) return;
  selectedDate = preferredBookingDate(data);
  function slotView() {
    if (availabilityUnknown)
      return '<section class="panel booking-availability-recovery"><h2 id="booking-availability-title" tabindex="-1">' +
        rlText("这个时间已不可约","This time is no longer available") + '</h2><p id="booking-availability-detail" role="status" aria-live="polite" aria-atomic="true">' +
        (loadingWeek ? rlText("正在刷新可用时间…","Refreshing available times…") :
          rlText("暂时无法获取最新时段。刷新后重新选择，已填写的资料会保留。",
            "Could not load the latest times. Refresh to choose another time. Your details will be kept.")) +
        '</p><div class="actions" aria-busy="' + String(loadingWeek) + '"><button class="btn primary" id="booking-refresh-availability" type="button"' +
        (loadingWeek ? " disabled" : "") + '>' + rlText("刷新可用时间","Refresh availability") + '</button></div></section>';
    if (!data && removedReceipt)
      return (
        rlText(
          '<div class="panel"><h2>原预约的来宾资料已清除</h2><p>原私人凭据已失效，当前预约链接暂不可用。</p>',
          '<div class="panel"><h2>The previous guest details have been erased</h2><p>The original private credentials are invalid. This booking link is currently unavailable.</p>',
        ) +
        linkButton("/", rlText("返回首页", "Back to home"), "right", "quiet") +
        "</div>"
      );
    if (!data)
      return rlText(
        '<div class="panel"><h2>继续确认已有预约</h2><p>可用时间暂时无法打开，仍可以用原先的资料查询这次预约的结果。</p></div>',
        '<div class="panel"><h2>Continue checking the existing booking</h2><p>Availability is temporarily unavailable, but you can still check this booking using your original details.</p></div>',
      );
    const days = Array.from({ length: Number(data.days) }, (_, i) =>
      datePlus(data.from, i),
    ).filter((d) => d <= data.lastDate);
    const available = new Map(days.map((d) => [d, 0]));
    for (const s of data.slots)
      if (available.has(s.date))
        available.set(s.date, available.get(s.date) + 1);
    return (
      '<section class="panel booking-date-pane ' + (choosingDate ? "booking-date-stage" : "booking-time-stage") + '">' +
      rlText(
        '<div class="booking-date-chooser"><div class="panel-heading"><div><span class="booking-step">第 1 步，共 3 步</span><h2 id="booking-date-title" tabindex="-1">选择日期</h2><p>日期按发起人时区的日历排列：',
        '<div class="booking-date-chooser"><div class="panel-heading"><div><span class="booking-step">Step 1 of 3</span><h2 id="booking-date-title" tabindex="-1">Choose a date</h2><p>Dates follow the host\'s time zone: ',
      ) +
      esc(zoneLabel(data.timezone)) +
      rlText(
        '。</p></div></div><div class="booking-date-nav"><button class="icon-btn" id="week-prev" aria-label="上一周" ',
        '.</p></div></div><div class="booking-date-nav"><button class="icon-btn" id="week-prev" aria-label="Previous week" ',
      ) +
      (data.from <= data.firstDate ? "disabled" : "") +
      ">" +
      ic("back") +
      "</button>"+bookingDateToggle("booking",data,days,dateJump)+
      rlText(
        '<button class="icon-btn" id="week-next" aria-label="下一周" ',
        '<button class="icon-btn" id="week-next" aria-label="Next week" ',
      ) +
      (datePlus(data.from, Number(data.days)) > data.lastDate
        ? "disabled"
        : "") +
      ">" +
      ic("right") +
      '</button></div><p class="hint booking-week-status" id="booking-week-status" role="status" hidden></p>'+bookingDateForm("booking",data,dateJump)+
      rlText('<div class="booking-days" role="group" aria-label="候选日期">','<div class="booking-days" role="group" aria-label="Available dates">')+
      days
        .map(
          (d) =>
            '<button type="button" data-day="' +
            esc(d) +
            '" aria-pressed="' +
            (selectedDate === d) +
            '" class="date-button"><span>' +
            esc(dt(d + "T12:00:00Z", "UTC", { weekday: "short" })) +
            "</span><strong>" +
            Number(d.slice(-2)) +
            "</strong><small>" +
            available.get(d) +
            rlText(
              " 个时间</small></button>",
              available.get(d) === 1
                ? " slot</small></button>"
                : " slots</small></button>",
            ),
        )
        .join("") +
      '</div></div><div class="booking-time-chooser"><div class="booking-time-heading">' +
      '<div><span class="booking-step">' + rlText("第 2 步，共 3 步","Step 2 of 3") +
      '</span><h2 id="booking-time-title" tabindex="-1">' + rlText("选择时间","Choose a time") +
      '</h2><p class="hint">' + esc(chosenDateLabel(selectedDate,data.timezone,zone)) + '</p></div>' +
      '<button type="button" class="btn quiet booking-change-date" id="change-booking-date">' +
      ic("back",16) + rlText(" 更改日期"," Change date") + '</button></div>' +
      '<label class="tz-select">' + ic("globe", 16) +
      rlText(' 显示时区<select id="slot-zone">',' Display time zone<select id="slot-zone">') +
      zones(zone,{shortAlias:true}) + '</select></label><div id="times" class="time-picker-host"></div></div></section>'

    );
  }
  function capture() {
    const f = $("#guest-booking");
    if (f) {
      const fd = new FormData(f);
      fields = {
        name: String(fd.get("name") || ""),
        contact: String(fd.get("contact") || ""),
        note: String(fd.get("note") || ""),
      };
    }
  }
  async function clearRemovedReceipt() {
    clearPending(id);
    pending = null;
    chosen = "";
    fields = { name: "", contact: "", note: "" };
    removedReceipt = true;
    try {
      data = await api(base);
      selectedDate = preferredBookingDate(data);
      choosingDate=true;
    } catch {
      data = null;
      selectedDate = null;
    }
    if (valid()) {
      draw();
      toast(
        rlText(
          "原预约的来宾资料已清除，旧管理链接已失效。",
          "The previous guest details have been erased and the old management link is no longer valid.",
        ),
      );
    }
  }
  function draw(focus, exposeFocus = false) {
    if (!valid()) return;
    const previousAbout=$(".booking-about");
    if(previousAbout)aboutOpen=previousAbout.open;
    const t = data?.type, bodyStage = !pending && (!choosingDate || (chosen && !selectingTime));
    put(
      '<section class="wrap page booking-public'+(bodyStage?" booking-body-stage":"")+'">' +
      rlText(
        '<div class="crumb"><a href="/">首页</a> / 个人预约</div><div class="page-heading"><div>',
        '<div class="crumb"><a href="/">Home</a> / Personal booking</div><div class="page-heading"><div>',
      ) +
        kicker(
          pending
            ? rlText("确认预约", "Confirm booking")
            : rlText("预约链接", "Booking links"),
        ) +
        "<h1>" +
        esc(
          t?.title || rlText("确认之前的预约", "Confirm your earlier booking"),
        ) +
        "</h1>" +
        (t?.description
          ? bodyStage
            ? '<details class="booking-about"'+((aboutOpen??!compactBooking.matches)?" open":"")+'><summary>'+rlText("预约说明","About this booking")+'</summary><p class="pre">'+esc(t.description)+'</p></details>'
            : '<p class="pre">' + esc(t.description) + "</p>"
          : "") +
        (t
          ? '<div class="facts"><span>' +
            ic("clock") +
            " " +
            esc(durationLabel(t.duration)) +
            "</span>" +
            (t.location
              ? "<span>" + ic("pin") + " " + esc(t.location) + "</span>"
              : "") +
            "</div>"
          : "") +
        '</div></div><div class="' + (availabilityUnknown ? "booking-availability-recovery" : "booking-layout " + bookingStage()) + '">' +
        (pending
          ? '<section class="panel"><div class="notice">' +
            ic("info") +
            rlText(
              '<span>保留原预约的请求编号。可以直接检查是否已有预约，不用重复填写资料。</span></div><p>检查只查询已有记录，不会创建预约。</p><button class="btn primary" type="button" id="check-receipt">检查已有预约</button><p class="hint" id="receipt-status" role="status"></p></section>',
              '<span>Keep the original request reference. Check whether a booking exists without re-entering your details.</span></div><p>Checking only looks up existing records and won\'t create a booking.</p><button class="btn primary" type="button" id="check-receipt">Check for existing booking</button><p class="hint" id="receipt-status" role="status"></p></section>',
            )
          : slotView()) +
        '<div class="booking-form-pane"'+(availabilityUnknown?' hidden':'')+'>' +
        (chosen
          ? guestForm(
              fields,
              chosen,
              zone,
              pending,
              pending ? null : data?.slots.find((s) => s.start === chosen)?.end,
            )
          : '<section class="panel booking-prompt"><span class="tile-icon">' +
            ic("calendar", 24) +
            rlText(
              "</span><h2>选一个方便的时间</h2><p>选择时段后即可继续填写预约资料。</p></section>",
              "</span><h2>Choose a time that works for you</h2><p>Select a time to enter your booking details.</p></section>",
            )) +
        "</div></div></section>",
      t?.title || rlText("确认预约", "Confirm booking"),
    );
    const about=$(".booking-about");
    if(about){
      aboutOpen=about.open;
      about.addEventListener("toggle",()=>{
        if(!about.isConnected)return;
        const changed=about.open!==aboutOpen;
        aboutOpen=about.open;
        if(changed&&aboutOpen)reveal($("p",about),{kind:"disclosure"});
      });
    }
    $("#booking-refresh-availability")?.addEventListener("click", refreshAfterConflict);
    if (data && !pending && $("#times")) {
      const {commonOffset,options}=describeBookingSlots(data.slots.filter(s=>s.date===selectedDate),zone);
      mountTimePicker($("#times"),{options,zone,commonOffset,chosen,state:pickerState,slotAttribute:"data-time",
        disabled:busy,onSelect:(start)=>{
          if(busy())return;
          capture();chosen=start;selectingTime=false;choosingDate=false;
          draw("#guest-booking input[name=name]",true);
          if(compactBooking.matches)revealSequence([$(".booking-details-panel .booking-step"),$("#booking-selected-summary")],{kind:"step",duration:200,stagger:22});
        }});
    }
    const dateBack=$("#change-booking-date");
    if(dateBack)dateBack.onclick=()=>{
      if(busy())return;
      capture();choosingDate=true;
      draw(selectedDate?'[data-day="'+selectedDate+'"]':"#booking-date-title",true);
    };
    const check = $("#check-receipt");
    if (check)
      check.onclick = async () => {
        if (busy() || check.disabled) return;
        check.disabled = true;
        receiptChecking = true;
        const originalKey = pending.key;
        const status = $("#receipt-status");
        status.textContent = rlText("正在检查…", "Checking…");
        try {
          const target = await lookupReceipt(id, originalKey, api);
          if (!valid() || !check.isConnected || pending?.key !== originalKey)
            return;
          clearPending(id);
          location.assign(target);
        } catch (e) {
          if (valid() && e.code === "receipt_removed") {
            await clearRemovedReceipt();
            return;
          }
          if (valid())
            status.textContent =
              e.code === "receipt_not_found"
                ? rlText(
                    "暂未找到预约记录。可以再次检查，或用原资料确认。",
                    "No booking was found yet. Check again or confirm using your original details.",
                  )
                : e.message;
        } finally {
          receiptChecking = false;
          check.disabled = false;
        }
      };
    $$("[data-day]").forEach(
      (b) =>
        (b.onclick = () => {
          if (busy()) return;
          capture();
          selectedDate = b.dataset.day;
          resetBookingDateJump(dateJump);
          chosen = "";
          choosingDate = false;
          pickerState.groupKey="";
          draw(compactBooking.matches?"#booking-time-title":'[data-day="' + b.dataset.day + '"]',compactBooking.matches);
          if(compactBooking.matches)revealSequence([$(".booking-time-chooser .booking-step"),$(".booking-time-heading .hint")],{kind:"step"});
        }),
    );
    if ($("#slot-zone"))
      $("#slot-zone").onchange = (e) => {
        if (busy()) {
          e.target.value = zone;
          return;
        }
        capture();
        zone = e.target.value;
        draw("#slot-zone");
      };
    if ($("#week-prev"))
      $("#week-prev").onclick = () => move(-Number(data.days));
    if ($("#week-next"))
      $("#week-next").onclick = () => move(Number(data.days));
    if(data&&!pending)bindBookingDateJump("booking",data,dateJump,{selected:selectedDate,busy,navigate:target=>move(0,target)});
    const form = $("#guest-booking");
    const changeTime = $("#change-booking-time");
    if (changeTime) changeTime.onclick = () => {
      if (busy() || pending) return;
      capture();
      selectingTime = true;
      choosingDate = false;
      const original = chosen && $('[data-time="' + chosen + '"]');
      draw(original ? '[data-time="' + chosen + '"]' : "#booking-date-title", true);
    };
    // Keep the active region available if a large window is resized to a
    // compact one, without clearing the fields, date, or chosen time.
    if (!pending) {
      const layout = $(".booking-layout");
      $(".booking-date-pane")?.addEventListener("focusin", (event) => {
        if(!compactBooking.matches){
          choosingDate=!!event.target.closest(".booking-date-chooser");
          const pane=$(".booking-date-pane");
          pane.classList.toggle("booking-date-stage",choosingDate);
          pane.classList.toggle("booking-time-stage",!choosingDate);
        }
        if (!compactBooking.matches && chosen && !busy() && !selectingTime) {
          selectingTime = true;
          layout.classList.remove("is-confirmation");
          layout.classList.add("is-choosing");
        }
      });
      $(".booking-form-pane")?.addEventListener("focusin", () => {
        if (!compactBooking.matches && chosen && !busy() && selectingTime) {
          selectingTime = false;
          layout.classList.remove("is-choosing");
          layout.classList.add("is-confirmation");
        }
      });
    }
    if (form) {
      bindForm(form, async (fd) => {
        if (loadingWeek) throw Error(rlText("正在更新可用日期，请稍候。","Available dates are being refreshed. Please wait."));
        if (receiptChecking)
          throw Error(
            rlText(
              "正在检查已有预约，请稍候。",
              "Checking for an existing booking, please wait.",
            ),
          );
        const payload = normalizeGuest(chosen, fd);
        if (!payload.name || !payload.contact)
          throw Error(
            rlText(
              "请填写称呼和联系方式。",
              "Enter your name and contact information.",
            ),
          );
        fields = {
          name: payload.name,
          contact: payload.contact,
          note: payload.note,
        };
        const print = await fingerprint(payload);
        if (pending && pending.fingerprint && print !== pending.fingerprint)
          throw Error(
            rlText(
              "这些资料与第一次请求不同。请按原资料填写，避免重复预约。",
              "These details differ from the first request. Use your original details to avoid booking twice.",
            ),
          );
        if (!pending)
          pending = { key: newKey(), start: payload.start, fingerprint: print };
        rememberPending(id, pending);
        const attempt = { ...payload, key: pending.key };
        const fieldNodes = $$("input, textarea", form);
        fieldNodes.forEach((x) => (x.readOnly = true));
        if (changeTime) changeTime.disabled = true;
        try {
          const result = await api(base, "POST", attempt);
          if (!valid()) return;
          const target = receiptPath(result, pending.key);
          clearPending(id);
          location.assign(target);
        } catch (e) {
          if (!valid()) return;
          if (e.code === "receipt_removed") {
            await clearRemovedReceipt();
            return;
          }
          if (canResetAttempt(e)) {
            pending = null;
            clearPending(id);
            capture();
            if (e.code === "slot_unavailable") {
              await refreshAfterConflict();
              return;
            }
            throw e;
          }
          draw("#guest-booking input[name=name]");
          formError(
            $("#guest-booking"),
            e.message +
              rlText(
                " 使用原资料重试可以确认之前的请求结果。",
                " Retry with the original details to confirm whether the previous request succeeded.",
              ),
          );
        } finally {
          fieldNodes.forEach((x) => (x.readOnly = false));
          if (changeTime) changeTime.disabled = false;
        }
      });
      const abandon = $("#abandon-attempt");
      if (abandon)
        abandon.onclick = async () => {
          if (busy()) return;
          if (
            !(await confirmAction(
              rlText("开始另一个预约？", "Start another booking?"),
              rlText(
                "先前的请求可能已经成功。如果继续，可能产生另一份预约。",
                "The earlier request may have succeeded. Continuing might create a second booking.",
              ),
              rlText("开始新的预约", "Start new booking"),
            ))
          )
            return;
          pending = null;
          chosen = "";
          clearPending(id);
          try {
            data = await api(base);
            selectedDate = data.from;
            choosingDate=true;
            pickerState.groupKey="";
            draw();
          } catch (e) {
            toast(e.message);
          }
        };
    }
    const dayStrip = $(".booking-days"),
      activeDay = $(".booking-days [aria-pressed=true]");
    keepDateStripFocus(dayStrip);
    if (dayStrip && activeDay && dayStrip.scrollWidth > dayStrip.clientWidth) {
      dayStrip.scrollLeft = Math.max(
        0,
        activeDay.offsetLeft -
          dayStrip.offsetLeft -
          (dayStrip.clientWidth - activeDay.offsetWidth) / 2,
      );
    }
    if (focus) {
      const field = $(focus);
      if (field) {
        field.focus({ preventScroll: true });
        if (exposeFocus) {
          // In a compact confirmation, keep the chosen time and the first
          // field together whenever the available viewport permits it.
          if (compactBooking.matches && focus === "#guest-booking input[name=name]" && !pending) {
            const summary = $("#booking-selected-summary");
            const rect = summary?.getBoundingClientRect();
            const view = window.visualViewport;
            const top = view?.offsetTop || 0;
            const height = view?.height || window.innerHeight;
            if (rect && (rect.top < top || rect.bottom > top + height)) {
              summary.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
            }
          }
          // Preserve desktop positioning and reveal the focused field when
          // it cannot be reached in the current viewport.
          const rect = field.getBoundingClientRect(),
            x = rect.left + rect.width / 2,
            y = rect.top + rect.height / 2,
            viewport = window.visualViewport,
            left = viewport?.offsetLeft || 0,
            top = viewport?.offsetTop || 0,
            width = viewport?.width || window.innerWidth,
            height = viewport?.height || window.innerHeight,
            hit = x >= left && x < left + width && y >= top && y < top + height
              ? document.elementFromPoint(x, y)
              : null;
          const fits = rect.width <= width && rect.height <= height,
            fullyVisible = rect.left >= left && rect.right <= left + width &&
              rect.top >= top && rect.bottom <= top + height;
          if ((compactBooking.matches && fits && !fullyVisible) ||
              (hit !== field && !(hit && field.contains(hit))))
            field.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        }
      }
    }
  }
  async function refreshAfterConflict() {
    if (!valid() || loadingWeek || receiptChecking) return;
    const from = data?.from || selectedDate, wanted = selectedDate;
    const generation = ++revision;
    // A confirmed rejection invalidates the last inventory snapshot. Keep
    // the date and contact draft, but never present stale counts or choices.
    availabilityUnknown=true;loadingWeek=true;choosingDate=true;
    chosen="";selectingTime=false;pickerState.groupKey="";
    if(data)data={...data,slots:[]};
    draw("#booking-availability-title",true);
    try {
      const query = new URLSearchParams({days:"7"});
      if (from) query.set("from",from);
      const fresh = checkedAvailabilityPage(await api(base + "?" + query));
      if(!valid() || generation!==revision)return;
      data=fresh;availabilityUnknown=false;loadingWeek=false;
      const inRange = wanted && wanted>=data.from && wanted<=data.lastDate &&
        wanted<datePlus(data.from,Number(data.days));
      selectedDate=inRange?wanted:preferredBookingDate(data);
      choosingDate=!inRange;
      draw(choosingDate?"#booking-date-title":"#booking-time-title",true);
      toast(rlText("该时间已不可约，请重新选择。","This time is no longer available. Choose another."));
    } catch {
      if(!valid() || generation!==revision)return;
      loadingWeek=false;
      draw("#booking-refresh-availability",true);
      toast(rlText("这个时间已不可约，请刷新可用时间。","This time is no longer available. Refresh availability."));
    } finally {
      if(generation===revision)loadingWeek=false;
    }
  }
  async function move(amount,directDate=null) {
    if (busy() || availabilityUnknown) return;
    const target = directDate||datePlus(data.from, amount),
      prior=data,
      bounded =
        target < data.firstDate
          ? data.firstDate
          : target > endDate()
            ? endDate()
            : target;
    const generation = ++revision;
    capture();
    const requestedFocus=directDate?"#booking-specific-date":amount<0?"#week-prev":"#week-next";
    loadingWeek=true;
    const controls=$$(".booking-layout button,.booking-layout select,.booking-layout input,.booking-layout textarea");
    const disabled=controls.map(control=>[control,control.disabled]);
    controls.forEach(control=>control.disabled=true);
    const dateList=$(".booking-date-pane .booking-days"), weekStatus=$("#booking-week-status");
    dateList?.setAttribute("aria-busy","true");
    if(!directDate&&weekStatus){weekStatus.hidden=false;weekStatus.textContent=rlText("正在加载日期…","Loading available dates…");}
    try {
      const result = await api(
        base + "?from=" + encodeURIComponent(bounded) + "&days=7",
      );
      if (!valid() || generation !== revision) return;
      loadingWeek=false;
      data = result;
      chosen = "";
      pickerState.groupKey="";
      if(directDate&&bookingDateNeedsReview(prior,data,directDate)){
        selectedDate=null;choosingDate=true;reviewBookingDateJump(dateJump);
        draw("#booking-specific-date",true);return;
      }
      selectedDate=directDate||preferredBookingDate(data);
      resetBookingDateJump(dateJump);
      choosingDate=!directDate;
      draw(directDate&&compactBooking.matches?"#booking-time-title":selectedDate?'[data-day="' + selectedDate + '"]':"#booking-date-title",true);
    } catch (e) {
      if (valid() && generation === revision) {
        loadingWeek=false;
        if(directDate)dateJump.notice=rlText("暂时无法加载该日期。请重试。","Could not load this date. Try again.");
        draw(requestedFocus,true);
        if(!directDate)toast(e.message);
      }
    } finally {
      if(generation===revision)loadingWeek=false;
      for(const [control,wasDisabled] of disabled) if(control.isConnected)control.disabled=wasDisabled;
      if(dateList?.isConnected)dateList.removeAttribute("aria-busy");
      if(weekStatus?.isConnected){weekStatus.hidden=true;weekStatus.textContent="";}
    }
  }
  function endDate() {
    return data.lastDate;
  }
  draw();
}
export function bookingActions(b, isGuest, now = Date.now()) {
  const confirmed = b.status === "confirmed",
    start = Date.parse(b.start),
    end = Date.parse(b.end),
    cleared = !!b.anonymizedAt;
  return {
    canMove: confirmed && !cleared && start > now,
    canCancel: confirmed && !cleared && end > now,
    canErase:
      !isGuest &&
      !cleared &&
      (b.status === "cancelled" || (confirmed && end <= now)),
    completed: confirmed && end <= now,
  };
}
function bookingStatus(b) {
  return b.status === "cancelled"
    ? rlText("已取消", "Cancelled")
    : bookingActions(b, false).completed
      ? rlText("已结束", "Completed")
      : rlText("已确认", "Confirmed");
}
export function movePayload(key, start, sequence) {
  if (
    !Number.isFinite(Date.parse(start)) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 0
  )
    throw Error(
      rlText(
        "预约时间或版本不完整，请重新加载。",
        "The booking time or version is missing. Reload the page.",
      ),
    );
  if (key && !validKey(key))
    throw Error(
      rlText(
        "预约管理链接不完整。",
        "The private booking management link is incomplete.",
      ),
    );
  return { ...(key ? { key } : {}), start, sequence };
}
function bookingTime(b) {
  return bookingRange(b.start, b.end, TZ);
}
const blankBookingFilters=()=>({typeId:"",from:"",to:""});
const bookingFilterCount=f=>Number(!!f.typeId)+Number(!!f.from&&!!f.to);
const bookingCursor=b=>String(Date.parse(b.start))+":"+b.id;
export async function renderBookings(valid = () => true) {
  const api=accountApi(valid), size=50;
  let view="upcoming", filters=blankBookingFilters(), draft=blankBookingFilters(), expanded=false,
    cursors=[null], page=0, asOf=null, items=[], types=[], more=false, working=false;
  const views=()=>[
    ["upcoming",rlText("近期","Upcoming")],
    ["past",rlText("历史","Past")],
    ["cancelled",rlText("已取消","Cancelled")],
    ["all",rlText("全部","All")],
  ];
  let guestDraft="", dismissReadError=null, reportLoadAttempt=0, dismissReportError=null;
  const bookingQuery=(nextView,nextFilters,cursor,instant,report=false)=>{
    const query=new URLSearchParams({view:nextView});
    if(!report)query.set("limit",String(size+1));
    if(nextFilters.typeId)query.set("typeId",nextFilters.typeId);
    if(nextFilters.from&&nextFilters.to){
      query.set("from",nextFilters.from);query.set("to",nextFilters.to);query.set("timezone",TZ);
    }
    if(cursor)query.set("cursor",cursor);
    if(instant!==null)query.set("asOf",String(instant));
    return "/api/bookings"+(report?"/report":"")+"?"+query;
  };
  const load=(nextView,nextFilters,cursor,instant)=>{
    const endpoint=bookingQuery(nextView,nextFilters,cursor,instant);
    return nextFilters.guestSearch ? api(endpoint,"POST",{guestSearch:nextFilters.guestSearch}) : api(endpoint);
  };
  const apply=(result,nextView,nextFilters,history,nextPage)=>{
    if(!Array.isArray(result?.bookings)||!Array.isArray(result?.bookingTypes)||!Number.isSafeInteger(result?.asOf))
      throw Error(rlText("预约资料不完整，请重试。","Booking data is incomplete. Please try again."));
    view=nextView;filters={...nextFilters};cursors=history;page=nextPage;asOf=result.asOf;
    items=result.bookings.slice(0,size);more=result.bookings.length>size;types=result.bookingTypes;
  };
  const previous=state.navigationDraft?.take("booking-list");
  if(previous){
    ({view,filters,draft,cursors,page,asOf,expanded,guestDraft=""}=previous);
  }
  const first=await load(view,filters,cursors[page],asOf);
  if(!valid())return;
  apply(first,view,filters,cursors,page);
  const labelForType=id=>types.find(t=>t.id===id)?.title||rlText("所选预约类型","Selected booking type");
  function filterSummary(){
    const parts=[];
    if(filters.typeId)parts.push(labelForType(filters.typeId));
    if(filters.from)parts.push(filters.from===filters.to?filters.from:filters.from+" — "+filters.to);
    return parts.join(" · ");
  }
  function remember(){
    const form=$("#booking-filters-form"), guest=$("#booking-guest-query");
    if(guest)guestDraft=guest.value;
    if(form){
      draft={typeId:form.elements.typeId.value,from:form.elements.from.value,to:form.elements.to.value};
      expanded=$("#booking-filters").open;
    }
  }
  function changed(){
    const pending=["typeId","from","to"].some(key=>draft[key]!==filters[key]);
    $("#booking-filter-pending").textContent=pending?rlText("筛选条件尚未应用","Filter changes not applied"):"";
  }
  function draw(){
    if(!valid())return;
    const activeFilters=bookingFilterCount(filters), options=types.map(type=>'<option value="'+esc(type.id)+'" '+(type.id===draft.typeId?"selected":"")+'>'+
      esc(type.title+(type.archived?rlText("（已归档）"," (Archived)"):""))+"</option>").join("");
    const selectedOption=draft.typeId&&!types.some(t=>t.id===draft.typeId)?
      '<option selected value="'+esc(draft.typeId)+'">'+esc(labelForType(draft.typeId))+"</option>":"";
    const hasCriteria=activeFilters||filters.guestSearch;
    const emptyTitle=hasCriteria?rlText("没有符合条件的预约","No matching bookings"):
      view==="upcoming"?rlText("没有近期预约","No upcoming bookings"):
      view==="past"?rlText("没有历史预约","No past bookings"):
      view==="cancelled"?rlText("没有已取消的预约","No cancelled bookings"):rlText("还没有预约","No bookings yet");
    const emptyMessage=page>0?rlText("此页已无记录，可返回上一页或刷新。","This page is empty. Go back or refresh the list."):
      filters.guestSearch?rlText("换个姓名或联系方式，或查看其他预约状态。","Try another name or contact detail, or choose a different booking status."):
      activeFilters?rlText("调整筛选条件，查看其他预约。","Adjust the filters to find other bookings."):
      view==="upcoming"?rlText("来宾确认预约后，尚未结束的会面会列在这里。","Confirmed meetings that have not finished will appear here."):
      view==="past"?rlText("已完成的会面会列在这里。","Completed meetings will appear here."):
      view==="cancelled"?rlText("取消的会面会列在这里。","Cancelled meetings will appear here."):
      rlText("把预约链接发给来宾。他们选好时间后，会面会列在这里。","Share a booking link with a guest. Once they choose a time, their meeting will appear here.");
    put(
      '<section class="wrap page booking-records-page"><div class="page-heading"><div>'+
      kicker(rlText("个人预约","Personal bookings"))+
      '<div class="booking-records-heading"><h1>'+esc(rlText("预约记录","Bookings"))+'</h1>'+
      linkButton("/appointment-types",rlText("预约链接","Booking links"),"right","quiet small")+
      '</div><p>'+esc(rlText("查看和管理会面，优先处理近期安排。","Manage your upcoming and past meetings."))+'</p></div></div>'+
      '<section class="booking-records-tools"><div class="tabs booking-records-tabs" role="group" aria-label="'+
      esc(rlText("预约状态","Booking status"))+'">'+views().map(([key,label])=>
        '<button type="button" data-book-status="'+key+'" aria-pressed="'+(view===key)+'">'+esc(label)+"</button>").join("")+
      '</div><form id="booking-guest-search" role="search" aria-label="'+esc(rlText("搜索预约","Search bookings"))+'">'+
      '<label for="booking-guest-query">'+esc(rlText("来宾姓名或联系方式","Guest name or contact details"))+'</label>'+
      '<div class="booking-search-fields"><input type="search" id="booking-guest-query" maxlength="128" enterkeyhint="search" autocomplete="off" placeholder="'+esc(rlText("搜索当前范围内的全部预约","Search all matching bookings"))+'" value="'+esc(guestDraft)+'">'+
      '<button type="submit" id="find-guest-bookings" class="btn quiet small">'+esc(rlText("搜索","Search"))+'</button></div></form>'+
      (filters.guestSearch?'<div class="booking-search-summary"><span>'+esc(rlText("搜索：","Search: ")+filters.guestSearch)+'</span>'+
      '<button type="button" id="clear-guest-search" class="btn quiet small">'+esc(rlText("清除搜索","Clear search"))+'</button></div>':"")+
      '<div class="booking-filter-wrap"><details id="booking-filters"'+(expanded?" open":"")+'><summary><span>'+esc(rlText("筛选预约","Filter bookings"))+
      (activeFilters?' <span class="filter-count">'+activeFilters+'</span>':"")+'</span>'+ic("chevronDown",16)+'</summary>'+
      '<form id="booking-filters-form" novalidate><div class="booking-filter-fields"><label class="booking-filter-type">'+esc(rlText("预约类型","Booking type"))+
      '<select id="booking-filter-type" name="typeId"><option value="">'+esc(rlText("所有类型","All types"))+'</option>'+selectedOption+options+'</select></label>'+
      '<label>'+esc(rlText("开始日期","From date"))+'<input id="booking-filter-from" name="from" type="date" min="1000-01-01" max="9998-12-31" value="'+esc(draft.from)+'"></label>'+
      '<label>'+esc(rlText("结束日期（含）","Through date"))+'<input id="booking-filter-to" name="to" type="date" min="1000-01-01" max="9998-12-31" value="'+esc(draft.to)+'"></label></div>'+
      '<p class="hint">'+esc(rlText("按会面开始的当地日期筛选，时区：","Filter by the local date a meeting starts, in ")+zoneLabel(TZ))+"</p>"+errbox+
      '<div class="actions booking-filter-actions"><button type="submit" id="apply-booking-filters" class="btn primary small">'+esc(rlText("应用筛选","Apply filters"))+'</button>'+
      '<button type="button" id="clear-booking-filters" class="btn quiet small">'+esc(rlText("清除筛选","Clear filters"))+'</button>'+
      '<span class="hint" id="booking-filter-pending"></span></div></form></details>'+
      '<button type="button" class="btn quiet small" id="refresh-bookings">'+esc(rlText("刷新","Refresh"))+'</button></div>'+
      (activeFilters?'<p class="booking-filter-summary">'+esc(rlText("当前筛选：","Filtered by: ")+filterSummary())+"</p>":"")+
      '<div class="booking-records-footer"><p class="booking-records-description">'+esc(view==="upcoming"?rlText("近期优先，含进行中","Soonest first, including in progress"):rlText("按时间从新到旧。","Newest first."))+
      ' · '+esc(zoneLabel(TZ))+'</p><button type="button" class="btn quiet small" id="booking-report">'+esc(rlText("统计","Report"))+'</button></div></section><span id="booking-list-status" class="sr" role="status" aria-atomic="true"></span>'+
      (items.length?'<div class="work-list">'+items.map(b=>{
        const inProgress=b.status==="confirmed"&&Date.parse(b.start)<=asOf&&Date.parse(b.end)>asOf;
        const finished=b.status==="confirmed"&&Date.parse(b.end)<=asOf;
        const label=b.status==="cancelled"?rlText("已取消","Cancelled"):inProgress?rlText("进行中","In progress"):finished?rlText("已结束","Completed"):rlText("已确认","Confirmed");
        return '<article class="work-list-row"><div><span class="row-heading">'+esc(b.title)+
        '</span><span class="row-meta">'+esc(bookingTime(b))+'</span><span class="row-meta">'+
        esc(b.anonymizedAt?rlText("来宾资料已清除","Guest details erased"):b.name)+'</span></div><div class="row-actions"><span class="pill '+
        (b.status==="confirmed"?"done":"")+'">'+label+'</span><a class="btn quiet small" href="/booking/'+encodeURIComponent(b.id)+'">'+esc(rlText("查看预约","View booking"))+"</a></div></article>";
      }).join("")+"</div>":
        '<div class="list-blank"><span class="list-blank-icon" aria-hidden="true">'+ic("calendar",23)+'</span><div><h2>'+esc(emptyTitle)+'</h2><p>'+esc(emptyMessage)+'</p></div></div>')+
      (page>0||more?'<nav class="actions booking-pages" aria-label="'+esc(rlText("预约分页","Booking pages"))+'"><button class="btn quiet small" id="prev-bookings" '+
        (page===0?"disabled":"")+'>'+esc(rlText("上一页","Previous"))+'</button><span class="meta" aria-current="page">'+
        esc(rlText("第 "+(page+1)+" 页","Page "+(page+1)))+'</span><button class="btn quiet small" id="next-bookings" '+
        (more?"":"disabled")+'>'+esc(rlText("下一页","Next"))+'</button></nav>':"")+"</section>",
      rlText("预约记录","Bookings")
    );
    changed();
    const change=async(nextView,nextFilters,history,nextPage,instant,focus,kind="read")=>{
      const trigger=$(focus), list=$(".work-list,.list-blank"), announcement=$("#booking-list-status"),
        form=$("#booking-filters-form");
      if(working||!valid()||!viewDialogReady(trigger)||trigger.disabled)return;
      remember();working=true;
      dismissReadError?.();dismissReadError=null;
      const searchField=$("#booking-guest-query"), enteredFromField=document.activeElement===searchField;
      const controls=$$("#booking-guest-search input,#booking-guest-search button,#clear-guest-search,#booking-report,[data-book-status],#prev-bookings,#next-bookings,#refresh-bookings,#booking-filters-form input,#booking-filters-form select,#booking-filters-form button").filter(x=>!x.disabled);
      const label=trigger.innerHTML, wasFocused=document.activeElement===trigger;
      const restoreFocus=()=>document.activeElement===document.body||wasFocused&&document.activeElement===trigger;
      for(const control of controls)control.disabled=true;
      trigger.textContent=rlText("加载中…","Loading…");
      form.setAttribute("aria-busy","true");list?.setAttribute("aria-busy","true");announcement.textContent=rlText("正在加载预约…","Loading bookings…");
      try{
        const result=await load(nextView,nextFilters,history[nextPage],instant);
        if(!valid())return;
        const active=document.activeElement, restore=restoreFocus(), withinList=active?.closest("main");
        const href=withinList&&active.matches("a[href]")?active.getAttribute("href"):null, activeID=withinList&&active.id;
        apply(result,nextView,nextFilters,history,nextPage);
        if(kind==="filter"||kind==="clear")draft={typeId:filters.typeId,from:filters.from,to:filters.to};
        if(kind==="search")guestDraft=filters.guestSearch||"";
        expanded=$("#booking-filters").open;
        draw();
        if((restore||withinList)&&viewDialogReady()){
          const sameLink=href?$$( "main a[href]").find(a=>a.getAttribute("href")===href):null;
          const oldControl=activeID?document.getElementById(activeID):null;
          const sameControl=oldControl&&!oldControl.disabled&&oldControl.getClientRects().length?oldControl:null;
          const target=(kind==="search"&&(enteredFromField||focus==="#clear-guest-search")?$("#booking-guest-query"):null)||sameLink||sameControl||$(focus+":not(:disabled)")||$(focus==="#next-bookings"?"#prev-bookings:not(:disabled)":"#next-bookings:not(:disabled)")||
            $('[data-book-status][aria-pressed="true"]');
          focusVisible(target,{block:"nearest",blockMargin:8});
        }
        if(kind==="search")$("#booking-list-status").textContent=items.length
          ?rlText("本页有 "+items.length+" 条预约。",items.length===1?"1 booking on this page.":items.length+" bookings on this page.")
          :rlText("没有符合条件的预约。","No matching bookings.");
      }catch(e){if(valid()&&viewDialogReady())dismissReadError=toast(e.message);}
      finally{
        working=false;
        if(trigger.isConnected){
          const restore=restoreFocus();trigger.innerHTML=label;
          for(const control of controls)if(control.isConnected)control.disabled=false;
          form.removeAttribute("aria-busy");list?.removeAttribute("aria-busy");announcement.textContent="";
          if(valid()&&restore&&viewDialogReady(trigger))focusVisible(enteredFromField?searchField:trigger,{block:"nearest",blockMargin:8});
        }
      }
    };
    const search=$("#booking-guest-search");
    for(const name of ["input","change"])search.addEventListener(name,e=>{e.stopPropagation();remember();});
    search.onsubmit=e=>{
      e.preventDefault();if(working)return;
      const guestSearch=$("#booking-guest-query").value.trim().replace(/\s+/gu," ");
      change(view,{...filters,guestSearch},[null],0,null,"#find-guest-bookings","search");
    };
    $("#clear-guest-search")?.addEventListener("click",()=>change(view,{...filters,guestSearch:""},[null],0,null,"#clear-guest-search","search"));
    $$("[data-book-status]").forEach(b=>b.onclick=()=>change(b.dataset.bookStatus,filters,[null],0,null,'[data-book-status="'+b.dataset.bookStatus+'"]'));
    const reportButton=$("#booking-report");let reportLoading=false;
    reportButton.onclick=async()=>{
      if(reportLoading||working||!valid()||reportButton.disabled||!viewDialogReady(reportButton))return;
      dismissReportError?.();dismissReportError=null;
      reportLoading=true;reportButton.setAttribute("aria-disabled","true");reportButton.setAttribute("aria-busy","true");
      let module;
      try{
        module=await (reportLoadAttempt?import("./booking-report.js?retry="+reportLoadAttempt):import("./booking-report.js"));
        if(!valid()||working||!viewDialogReady(reportButton))return;
        reportButton.removeAttribute("aria-disabled");reportButton.removeAttribute("aria-busy");
        module.openBookingReport({trigger:reportButton,api,valid,endpoint:bookingQuery(view,filters,null,asOf,true),
          guestSearch:filters.guestSearch,scope:{asOf,viewLabel:views().find(([key])=>key===view)[1],
            typeId:filters.typeId,typeLabel:filters.typeId?labelForType(filters.typeId):"",
            from:filters.from,to:filters.to,zone:TZ,hasSearch:!!filters.guestSearch}});
      }catch(e){
        if(!module)reportLoadAttempt++;
        if(valid()&&viewDialogReady(reportButton))dismissReportError=toast(module?e.message:
          rlText("暂时无法加载预约统计，请重试。","Booking reports could not load. Try again."));
      }finally{
        reportLoading=false;
        if(reportButton.isConnected){reportButton.removeAttribute("aria-disabled");reportButton.removeAttribute("aria-busy");}
      }
    };
    $("#refresh-bookings").onclick=()=>change(view,filters,[null],0,null,"#refresh-bookings");
    $("#prev-bookings")?.addEventListener("click",()=>change(view,filters,cursors.slice(0,page),page-1,asOf,"#prev-bookings"));
    $("#next-bookings")?.addEventListener("click",()=>change(view,filters,[...cursors.slice(0,page+1),bookingCursor(items.at(-1))],page+1,asOf,"#next-bookings"));
    const f=$("#booking-filters-form");
    // These are read-only query controls, not unsaved schedule edits.
    for(const name of ["input","change"])f.addEventListener(name,e=>{e.stopPropagation();remember();changed();formError(f,"");});
    f.onsubmit=e=>{
      e.preventDefault();if(working)return;remember();
      if(!!draft.from!==!!draft.to){formError(f,rlText("请填写开始和结束日期。","Enter both dates."));focusVisible(draft.from?f.elements.to:f.elements.from);return;}
      if(draft.from&&(draft.from>draft.to||!f.elements.from.validity.valid||!f.elements.to.validity.valid)){
        formError(f,rlText("日期无效，结束日期不能早于开始日期。","Enter valid dates, with the end on or after the start."));focusVisible(f.elements.to);return;
      }
      formError(f,"");change(view,{...filters,...draft},[null],0,null,"#apply-booking-filters","filter");
    };
    $("#clear-booking-filters").onclick=()=>change(view,{...filters,...blankBookingFilters()},[null],0,null,"#clear-booking-filters","clear");
  }
  draw();
  // Back from a booking detail restores the query and page, not cached
  // private records. The shared history store is bounded and account-scoped.
  state.translateVote=()=>{remember();draw();};
  state.captureDraft={owner:state.user?.id,read(){
    remember();
    return {kind:"booking-list",value:{view,filters,draft,cursors,page,asOf,expanded,guestDraft}};
  }};
}
async function downloadCalendar(id, key, download, valid) {
  const endpoint = "/api/bookings/" + encodeURIComponent(id) + "/calendar.ics";
  const blob = key
    ? await download(endpoint,"POST",{key})
    : await download(endpoint);
  if(valid())saveFileBlob(blob,key?"rendeloom.ics":"rendeloom-appointment.ics");
}
function revokedReceipt() {
  put(
    '<section class="wrap page narrow"><div class="panel">' +
      kicker(rlText("预约资料", "Booking details")) +
      rlText(
        "<h1>私人管理链接已失效</h1><p>发起人已清除本次预约的来宾资料。原链接不能再查看、改期或取消这份预约。</p>",
        "<h1>This private management link has expired</h1><p>The host has erased the guest details for this booking. The original link cannot view, reschedule or cancel it.</p>",
      ) +
      linkButton("/", rlText("返回首页", "Back to home")) +
      "</div></section>",
    rlText("私人管理链接已失效", "This private management link has expired"),
  );
}

export async function renderBookingManage(id, valid = () => true) {
  const fragment = new URLSearchParams(location.hash.slice(1)), key = fragment.get("key");
  if (fragment.has("key") && (!validKey(key) || fragment.getAll("key").length!==1))
    throw Error(
      rlText(
        "预约管理链接不完整。",
        "The private booking management link is incomplete.",
      ),
    );
  const api=key?visitorApi(valid):accountApi(valid),
    download=key?visitorDownload(valid):accountDownload(valid);
  let downloading=false;
  const base = "/api/bookings/" + encodeURIComponent(id);
  const accessBody = key ? { key } : {};
  const loadBooking = () =>
    key ? api(base + "/access", "POST", accessBody) : api(base);
  let booking;
  try {
    ({ booking } = await loadBooking());
  } catch (e) {
    if (valid() && key && e.code === "receipt_removed") {
      revokedReceipt();
      return;
    }
    throw e;
  }
  if (!valid()) return;
  const compactMove=window.matchMedia("(max-width:600px), (max-width:900px) and (max-height:500px) and (pointer:coarse)");
  let move = null,
    changing = false,
    moveError = "";
  const moveDateJump=createBookingDateJump();
  function movableSlots(data) {
    return data.slots.filter((s) => s.start !== data.booking.start);
  }
  function initialMoveDate(data) {
    return preferredBookingDate({ ...data, slots: movableSlots(data) });
  }
  function moveHTML() {
    if (move.availabilityUnknown)
      return '<section class="panel move-panel" id="move-panel"><div class="panel-heading"><div>' +
        '<h2 id="move-title" tabindex="-1">'+rlText("刷新改期时间","Refresh rescheduling availability")+'</h2></div>' +
        '<button type="button" class="icon-btn" id="close-move" aria-label="'+esc(rlText("关闭改期","Close rescheduling"))+'">'+ic("no")+'</button></div>' +
        '<p role="status">'+esc(moveError)+'</p><p id="move-availability-detail" role="status" aria-live="polite" aria-atomic="true">'+rlText(
          "最新预约和可用时间暂时无法读取，刷新后再选择新时段。",
          "Could not load the latest booking and availability. Refresh before choosing a new time.")+
        '</p><div class="actions"><button class="btn primary" type="button" id="reload-move">'+
        rlText("刷新可用时间","Refresh availability")+'</button></div></section>';
    if (move.outcomeUnknown) {
      const target=movableSlots(move.data).find(s=>s.start===move.chosen);
      return '<section class="panel move-panel" id="move-panel"><div class="panel-heading"><h2 id="move-outcome-title" tabindex="-1">'+
        rlText("核对改期结果","Check rescheduling result")+'</h2><button type="button" class="icon-btn" id="close-move" aria-label="'+
        esc(rlText("关闭改期","Close rescheduling"))+'">'+ic("no")+'</button></div><p id="move-outcome-detail" role="status" aria-live="polite" aria-atomic="true">'+
        esc(moveError)+'</p>'+(target?'<div class="move-target"><span>'+rlText("请求的新时间","Requested new time")+'</span><strong>'+
        esc(bookingRange(target.start,target.end,move.zone))+'</strong></div>':'')+
        '<div class="actions"><button type="button" class="btn primary" id="reload-move">'+rlText("刷新预约与可用时间","Refresh booking and availability")+
        '</button><button type="button" class="btn quiet" id="confirm-move"'+(target?'':' disabled')+'>'+
        rlText("再次确认同一时段","Confirm the same time again")+'</button></div></section>';
    }
    const data = move.data,
      dates = Array.from({ length: Number(data.days) }, (_, i) =>
        datePlus(data.from, i),
      ).filter((d) => d <= data.lastDate);
    const visible = movableSlots(data),
      counts = new Map(dates.map((d) => [d, 0]));
    for (const s of visible)
      if (counts.has(s.date)) counts.set(s.date, counts.get(s.date) + 1);
    const selected = visible.find((s) => s.start === move.chosen);
    return (
      '<section class="panel move-panel move-' + move.stage + '-stage" id="move-panel">' +
      rlText(
        '<div class="panel-heading"><div><h2 id="move-title" tabindex="-1">选择新的预约时间</h2><p>原预约保持占用，直到新的时间确认成功。</p></div><button type="button" class="icon-btn" id="close-move" aria-label="关闭改期">',
        '<div class="panel-heading"><div><h2 id="move-title" tabindex="-1">Choose a new booking time</h2><p>Your original time stays reserved until the new time is confirmed.</p></div><button type="button" class="icon-btn" id="close-move" aria-label="Close rescheduling">',
      ) +
      ic("no") +
      rlText(
        '</button></div><div class="move-current"><span>当前预约</span><strong>',
        '</button></div><div class="move-current"><span>Current booking</span><strong>',
      ) +
      esc(bookingRange(booking.start, booking.end, move.zone)) + '</strong></div>' +
      (moveError?'<p class="form-error" role="alert">'+esc(moveError)+'</p>':"") +
      rlText(
        '<div class="move-date-chooser"><p class="hint">日期按规则时区排列：',
        '<div class="move-date-chooser"><p class="hint">Dates follow the availability time zone: ',
      ) +
      esc(zoneLabel(data.timezone)) +
      rlText("。</p>", ".</p>") +
      rlText(
        '<div class="booking-date-nav"><button class="icon-btn" id="move-prev" aria-label="上一周" ',
        '<div class="booking-date-nav"><button class="icon-btn" id="move-prev" aria-label="Previous week" ',
      ) +
      (data.from <= data.firstDate ? "disabled" : "") +
      ">" +
      ic("back") +
      "</button>"+bookingDateToggle("move",data,dates,moveDateJump)+
      rlText(
        '<button class="icon-btn" id="move-next" aria-label="下一周" ',
        '<button class="icon-btn" id="move-next" aria-label="Next week" ',
      ) +
      (datePlus(data.from, Number(data.days)) > data.lastDate
        ? "disabled"
        : "") +
      ">" +
      ic("right") +
      '</button></div>'+bookingDateForm("move",data,moveDateJump)+
      rlText('<div class="booking-days" role="group" aria-label="改期候选日期">','<div class="booking-days" role="group" aria-label="Rescheduling dates">')+
      dates
        .map(
          (d) =>
            '<button class="date-button" type="button" data-move-day="' +
            esc(d) +
            '" aria-pressed="' +
            (move.date === d) +
            '"><span>' +
            esc(dt(d + "T12:00:00Z", "UTC", { weekday: "short" })) +
            "</span><strong>" +
            Number(d.slice(-2)) +
            "</strong><small>" +
            counts.get(d) +
            rlText(
              " 个时间</small></button>",
              counts.get(d) === 1
                ? " slot</small></button>"
                : " slots</small></button>",
            ),
        )
        .join("") +
      '</div></div><div class="move-time-chooser"><div class="booking-time-heading"><div><h3 id="move-time-title" tabindex="-1">' +
      rlText("选择新时间","Choose a new time") + '</h3><p class="hint">' + esc(chosenDateLabel(move.date,data.timezone,move.zone)) +
      '</p></div><button type="button" class="btn quiet booking-change-date" id="change-move-date">' + ic("back",16) +
      rlText(" 更改日期"," Change date") + '</button></div><label class="tz-select">' + ic("globe",16) +
      rlText(' 显示时区<select id="move-zone">',' Display time zone<select id="move-zone">') +
      zones(move.zone,{shortAlias:true}) + '</select></label><div id="move-times" class="time-picker-host"></div></div><div class="move-confirm-chooser">' +
      (selected
        ? rlText(
            '<div class="move-target"><span>新预约时间</span><strong>',
            '<div class="move-target"><span>New booking time</span><strong>',
          ) +
          esc(bookingRange(selected.start, selected.end, move.zone)) +
          '</strong></div><button type="button" class="btn quiet booking-change-time" id="change-move-time">' +
          ic("back",16) + rlText(" 更改时间"," Change time") + '</button>'
        : "") +
      '<div class="actions move-actions"><button class="btn primary" id="confirm-move" ' +
      (!selected ? "disabled" : "") +
      ">" +
      ic("check") +
      rlText(
        ' 确认改期</button></div></div><button class="btn quiet move-refresh" id="reload-move">刷新可用时间</button></section>',
        ' Confirm reschedule</button></div></div><button class="btn quiet move-refresh" id="reload-move">Refresh availability</button></section>',
      )
    );
  }
  function draw(focus = null) {
    if (!valid()) return;
    const b = booking,
      cancelled = b.status === "cancelled",
      receiptUnknown=!!move?.requiresBookingCheck,
      flags = bookingActions(b, !!key);
    put(
      '<section class="wrap page narrow booking-receipt'+(move?" is-rescheduling":"")+'"><div class="crumb"><a href="' +
        (key ? "/" : "/bookings") +
        '">' +
        (key ? rlText("首页", "Home") : rlText("预约记录", "Bookings")) +
        rlText(
          '</a> / 预约详情</div><section class="panel receipt-panel">',
          '</a>  / Booking details</div><section class="panel receipt-panel">',
        ) +
        (receiptUnknown ? "" : '<span class="receipt-mark ' +
          (cancelled ? "cancelled" : "") + '">' + ic(cancelled ? "no" : "check", 34) + "</span>") +
        kicker(
          receiptUnknown ? rlText("上次查看的预约","Last viewed booking") :
          cancelled
            ? rlText("预约已取消", "Booking cancelled")
            : flags.completed
              ? rlText("预约已结束", "Booking completed")
              : rlText("预约已确认", "Booking confirmed"),
        ) +
        "<h1>" +
        esc(b.title) +
        rlText(
          '</h1><div class="receipt-facts"><div><span>预约时间</span><strong>',
          '</h1><div class="receipt-facts"><div><span>Booking time</span><strong>',
        ) +
        esc(bookingRange(b.start, b.end, TZ) + " · " + zoneLabel(TZ)) +
        rlText(
          "</strong></div><div><span>时长</span><strong>",
          "</strong></div><div><span>Duration</span><strong>",
        ) +
        esc(
          durationLabel(
            Math.round((Date.parse(b.end) - Date.parse(b.start)) / 60000),
          ),
        ) +
        "</strong></div>" +
        (b.location
          ? rlText(
              "<div><span>地点</span><strong>",
              "<div><span>Location</span><strong>",
            ) +
            esc(b.location) +
            "</strong></div>"
          : "") +
        (b.anonymizedAt
          ? rlText(
              "<div><span>来宾资料</span><strong>已清除</strong></div>",
              "<div><span>Guest details</span><strong>Erased</strong></div>",
            )
          : rlText(
              "<div><span>预约人</span><strong>",
              "<div><span>Guest</span><strong>",
            ) +
            esc(b.name) +
            rlText(
              "</strong></div><div><span>联系方式</span><strong>",
              "</strong></div><div><span>Contact</span><strong>",
            ) +
            esc(b.contact) +
            "</strong></div>" +
            (b.note
              ? rlText(
                  '<div><span>留言</span><strong class="pre">',
                  '<div><span>Message</span><strong class="pre">',
                ) +
                esc(b.note) +
                "</strong></div>"
              : "")) +
        '</div><div class="actions"><button class="btn primary" type="button" id="download-booking"'+
        (receiptUnknown?' disabled':downloading?' aria-busy="true" aria-disabled="true"':'')+'>' +
        ic("save") +
        " " +
        (cancelled
          ? rlText("下载取消记录", "Download cancellation")
          : rlText("加入日历", "Add to calendar")) +
        "</button>" +
        (key
          ? '<button class="btn quiet" id="copy-management">' +
            ic("link") +
            rlText(
              " 复制私人管理链接</button>",
              " Copy private management link</button>",
            )
          : "") +
        "</div>" +
        (key
          ? rlText(
              '<p class="hint">请妥善保存私人管理链接。持有此链接的人可以查看、改期或取消本次预约。</p>',
              '<p class="hint">Keep this private management link secure. Anyone with it can view, reschedule or cancel this booking.</p>',
            )
          : "") +
        "</section>" +
        (move
          ? moveHTML()
          : flags.canMove || flags.canCancel
            ? rlText(
                '<section class="panel"><h2>调整预约</h2><p>',
                '<section class="panel"><h2>Manage booking</h2><p>',
              ) +
              (flags.canMove
                ? rlText(
                    "直接改期可以保留原预约资料、管理链接和已占用时间，直到新时段确认成功。",
                    "Rescheduling keeps your details, management link and reserved original time until the new time is confirmed.",
                  )
                : rlText(
                    "如果情况改变，可以取消这次预约。",
                    "If your plans change, you can cancel this booking.",
                  )) +
              rlText(
                '请告知另一方，并重新下载日历。</p><div class="actions">',
                ' Let the other person know and download the calendar again.</p><div class="actions">',
              ) +
              (flags.canMove
                ? '<button class="btn primary" id="reschedule-booking">' +
                  ic("calendar") +
                  rlText(" 改期</button>", " Reschedule</button>")
                : "") +
              (flags.canCancel
                ? rlText(
                    '<button class="btn danger-btn" id="cancel-booking">取消这次预约</button>',
                    '<button class="btn danger-btn" id="cancel-booking">Cancel this booking</button>',
                  )
                : "") +
              "</div></section>"
            : cancelled && key
              ? '<div class="actions">' +
                linkButton(
                  path(b.typeId),
                  rlText("重新选择时间", "Choose another time"),
                ) +
                "</div>"
              : "") +
        (key && !cancelled && !move
          ? '<div class="hint"><a class="notice-link" href="/appointment-types">' +
            rlText(
              "也想安排自己的预约？创建个人预约链接",
              "Want to take bookings too? Create your own booking link",
            ) +
            "</a></div>"
          : "") +
        (flags.canErase && !receiptUnknown
          ? rlText(
              '<details class="panel danger"><summary>清除来宾资料</summary><p>永久清除这份预约中的来宾称呼、联系方式及留言。预约的非个人历史和日历记录将保留，原来宾的私人管理链接会失效。</p><button class="btn danger-btn" id="erase-guest">清除来宾资料</button></details>',
              '<details class="panel danger"><summary>Erase guest details</summary><p>Permanently erase the guest\'s name, contact and message. Non-personal history and the calendar record remain, but the guest\'s private management link stops working.</p><button class="btn danger-btn" id="erase-guest">Erase guest details</button></details>',
            )
          : "") +
        "</section>",
      cancelled
        ? rlText("预约已取消", "Booking cancelled")
        : rlText("预约详情", "Booking details"),
    );
    $("#download-booking").onclick = async () => {
      if(downloading||receiptUnknown||!valid())return;
      downloading=true;
      const control=$("#download-booking");
      control.setAttribute("aria-busy","true");control.setAttribute("aria-disabled","true");
      try {
        await downloadCalendar(id, key, download, valid);
      } catch (e) {
        if(valid())toast(e.message);
      } finally {
        downloading=false;
        if(valid()){
          const current=$("#download-booking");
          current?.removeAttribute("aria-busy");current?.removeAttribute("aria-disabled");
        }
      }
    };
    if ($("#copy-management"))
      $("#copy-management").onclick = () =>
        copy(publicLink("/booking/" + encodeURIComponent(id) + "#key=" + key));
    if ($("#reschedule-booking"))
      $("#reschedule-booking").onclick = () => loadMove();
    if ($("#cancel-booking"))
      $("#cancel-booking").onclick = async () => {
        if (
          changing ||
          !(await confirmAction(
            rlText("取消这次预约？", "Cancel this booking?"),
            rlText(
              "取消后该时段将重新开放，已下载的日历不会自动改变。",
              "Cancellation makes this time available again. Calendars already downloaded won't change automatically.",
            ),
            rlText("取消预约", "Cancel booking"),
          )) ||
          !valid()
        )
          return;
        changing = true;
        try {
          const res = await api(base + "/cancel", "POST", accessBody);
          if (valid()) {
            booking = res.booking;
            draw();
            reveal($(".receipt-mark"), { kind: "selection" });
            toast(rlText("预约已取消", "Booking cancelled"));
          }
        } catch (e) {
          if (!valid() || removed(e)) return;
          if (e.code === "booking_not_cancellable") {
            try {
              const latest = await loadBooking();
              if (!valid()) return;
              booking = latest.booking;
              move = null;
              draw("#download-booking");
              toast(e.message);
            } catch (err) {
              if (valid() && !removed(err)) toast(err.message);
            }
          } else toast(e.message);
        } finally {
          changing = false;
        }
      };
    if ($("#erase-guest"))
      $("#erase-guest").onclick = async () => {
        if (
          changing ||
          !(await confirmAction(
            rlText("永久清除来宾资料？", "Permanently erase guest details?"),
            rlText(
              "来宾称呼、联系方式和留言将被永久清除，原私人管理链接也会失效。预约的非个人历史保留，本操作不能撤销。",
              "The guest's name, contact and message will be permanently erased, and the private management link will stop working. Non-personal booking history remains. This action cannot be undone.",
            ),
            rlText("清除资料", "Erase details"),
          )) ||
          !valid()
        )
          return;
        changing = true;
        try {
          const res = await api(base + "/guest", "DELETE", {});
          if (valid()) {
            booking = res.booking;
            move = null;
            draw();
            toast(rlText("来宾资料已清除", "Guest details erased"));
          }
        } catch (e) {
          toast(e.message);
        } finally {
          changing = false;
        }
      };
    if (move?.availabilityUnknown || move?.outcomeUnknown) {
      $("#reload-move").onclick = () => loadMove(move.data.from,move.date,"#move-title",move.outcomeUnknown?"":moveError);
      $("#close-move").onclick=closeMove;
      if(move.outcomeUnknown)$("#confirm-move").onclick=confirmMove;
    } else if (move) {
      const {commonOffset,options}=describeBookingSlots(movableSlots(move.data).filter(s=>s.date===move.date),move.zone);
      mountTimePicker($("#move-times"),{options,zone:move.zone,commonOffset,chosen:move.chosen,state:move.picker,slotAttribute:"data-move-slot",disabled:()=>changing,
        emptyTitle:rlText("这一天暂时没有其他可约时段","No other times available on this date"),
        emptyDescription:rlText("选择其他日期，或者保留原预约。","Choose another date or keep your original booking."),
        onSelect:(start)=>{
          if(changing)return;
          move.chosen=start;moveError="";move.stage="confirm";
          draw(compactMove.matches?"#confirm-move":'[data-move-slot="'+start+'"]');
          if(compactMove.matches)revealSequence([$(".move-target span"),$(".move-target strong")],{kind:"step"});
        }});
      $("#change-move-date").onclick=()=>{
        if(changing)return;
        move.stage="date";draw(move.date?'[data-move-day="'+move.date+'"]':"#move-title");
      };
      const changeMoveTime=$("#change-move-time");
      if(changeMoveTime)changeMoveTime.onclick=()=>{
        if(changing)return;
        move.stage="time";draw('[data-move-slot="'+move.chosen+'"]');
      };
      $("#close-move").onclick=closeMove;
      $("#move-prev").onclick = () =>
        loadMove(
          datePlus(move.data.from, -Number(move.data.days)),
          null,
          "#move-prev",
        );
      $("#move-next").onclick = () =>
        loadMove(
          datePlus(move.data.from, Number(move.data.days)),
          null,
          "#move-next",
        );
      $("#reload-move").onclick = () =>
        loadMove(move.data.from, move.date, "#reload-move");
      bindBookingDateJump("move",move.data,moveDateJump,{selected:move.date,busy:()=>changing,
        navigate:target=>loadMove(target,target,"#move-specific-date","",true)});
      $("#move-zone").onchange = (e) => {
        if (changing) {
          e.target.value = move.zone;
          return;
        }
        move.zone = e.target.value;
        draw("#move-zone");
      };
      $$("[data-move-day]").forEach(
        (b) =>
          (b.onclick = () => {
            if (changing) return;
            move.date = b.dataset.moveDay;
            resetBookingDateJump(moveDateJump);
            move.chosen = "";
            move.picker.groupKey="";
            move.stage="time";
            moveError = "";
            draw(compactMove.matches?"#move-time-title":'[data-move-day="' + b.dataset.moveDay + '"]');
          }),
      );
      $("#confirm-move").onclick=confirmMove;
      $("#move-panel").addEventListener("focusin",event=>{
        if(compactMove.matches||!move)return;
        const stage=event.target.closest(".move-date-chooser")?"date":event.target.closest(".move-time-chooser")?"time":event.target.closest(".move-confirm-chooser")&&move.chosen?"confirm":move.stage;
        move.stage=stage;const panel=$("#move-panel");
        for(const item of ["date","time","confirm"])panel.classList.toggle("move-"+item+"-stage",item===stage);
      });
      const strip = $(".move-panel .booking-days"),
        active = $(".move-panel .booking-days [aria-pressed=true]");
      keepDateStripFocus(strip);
      if (strip && active && strip.scrollWidth > strip.clientWidth)
        strip.scrollLeft = Math.max(
          0,
          active.offsetLeft -
            strip.offsetLeft -
            (strip.clientWidth - active.offsetWidth) / 2,
        );
    }
    if(focus){
      const field=$(focus);
      if(move?.availabilityUnknown || move?.outcomeUnknown || (compactMove.matches&&focus!=="#download-booking"))focusVisible(field);
      else field?.focus({preventScroll:focus!=="#move-title"});
    }
  }
  async function closeMove() {
    if(changing||!valid()||!move)return;
    if(move.requiresBookingCheck){
      changing=true;setMoveBusy(true);
      try {
        const latest=await loadBooking();
        if(!valid())return;
        booking=checkedBookingSnapshot(latest?.booking,id);
      } catch(e) {
        if(valid()&&!removed(e)){
          toast(e.message);
          changing=false;setMoveBusy(false);focusVisible($("#reload-move"));
        }
        return;
      } finally {changing=false;setMoveBusy(false);}
    }
    if(!valid())return;
    move=null;moveError="";resetBookingDateJump(moveDateJump);
    draw(bookingActions(booking,!!key).canMove?"#reschedule-booking":"#download-booking");
  }
  async function confirmMove() {
    if (!valid() || changing || !move?.chosen || move.availabilityUnknown) return;
    const slot = movableSlots(move.data).find(
      (s) => s.start === move.chosen,
    );
    if (!slot) return;
    const sequence = move.data.booking.sequence,
      zone = move.zone;
    if (
      !(await confirmAction(
        rlText("确认改期？", "Confirm reschedule?"),
        rlText("新的预约时间：", "New booking time: ") +
          bookingRange(slot.start, slot.end, zone) +
          rlText(
            "。只有新时段确认成功后才会释放原时间。",
            ". The original time will only be released once the new time is confirmed.",
          ),
        rlText("确认改期", "Confirm reschedule"),
      )) ||
      !valid()
    )
      return;
    changing = true;
    setMoveBusy(true);
    try {
      const res = await api(
        base + "/reschedule",
        "POST",
        movePayload(key, slot.start, sequence),
      );
      if (!valid()) return;
      const updated=checkedBookingSnapshot(res?.booking,id);
      if(res.ok!==true || typeof res.changed!=="boolean" || updated.status!=="confirmed" ||
        Date.parse(updated.start)!==Date.parse(slot.start) || updated.sequence<sequence)
        throw Error(rlText("暂时无法核对改期结果。","Could not check the rescheduling result."));
      booking = updated;
      move = null;
      moveError = "";
      draw("#download-booking");
      reveal($(".receipt-mark"), { kind: "confirmation" });
      toast(
        rlText(
          "预约已改期，请通知对方并重新下载日历",
          "Booking rescheduled. Notify the other person and download the calendar again.",
        ),
      );
    } catch (e) {
      if (!valid() || removed(e)) return;
      // A known rejection is safe to reload. An interrupted write stays uncertain:
      // preserve the selected slot for a same-target retry or explicit refresh.
      if (
        e.code === "slot_unavailable" ||
        e.code === "update_conflict" ||
        e.code === "booking_not_movable"
      ) {
        const message =
          e.code === "slot_unavailable"
            ? rlText(
                "新时段已不可约，这次改期没有改变原预约。",
                "The new time is no longer available. This rescheduling attempt did not change the original booking.",
              )
            : e.code === "update_conflict"
              ? rlText(
                  "这份预约已在其他设备更新，请核对最新时间。",
                  "This booking was updated on another device. Check the latest time.",
                )
              : e.message;
        // The rejected selection cannot remain actionable if refreshing
        // fails. Do not reuse any dates or slots from that old snapshot.
        const from=move.data.from, wanted=move.date;
        move={...move,data:{...move.data,slots:[]},chosen:"",stage:"time",availabilityUnknown:true,
          requiresBookingCheck:e.code!=="slot_unavailable",outcomeUnknown:false};
        moveError=message;
        changing = false;
        draw("#move-title");
        await loadMove(from,wanted,"#move-title",message);
      } else {
        move.outcomeUnknown=true;move.requiresBookingCheck=true;
        moveError =
          e.message +
          rlText(
            " 可刷新预约核对，或确认同一新时段。",
            " Refresh to check the booking, or confirm the same new time again.",
          );
        changing=false;
        draw("#move-outcome-title");
      }
    } finally {
      changing = false;
      setMoveBusy(false);
    }
  }
  function removed(e) {
    if (key && e.code === "receipt_removed" && valid()) {
      move = null;
      revokedReceipt();
      return true;
    }
    return false;
  }
  function setMoveBusy(active) {
    if (!valid()) return;
    const panel = $("#move-panel");
    if (panel) {
      // Keep the recovery status outside its busy control group so assistive
      // technology can announce the pending read rather than waiting for it.
      const busyRegion=move?.availabilityUnknown||move?.outcomeUnknown?$(".actions",panel):panel;
      busyRegion?.setAttribute("aria-busy", String(active));
      if (active) {
        for (const b of $$("button,select,input", panel)) {
          b.dataset.priorDisabled = b.disabled ? "1" : "0";
          b.disabled = true;
        }
      } else {
        for (const b of $$("[data-prior-disabled]", panel)) {
          b.disabled = b.dataset.priorDisabled === "1";
          delete b.dataset.priorDisabled;
        }
      }
    }
    const status=$("#move-availability-detail");
    if(status)status.textContent=active?rlText("正在刷新预约和可用时间…","Refreshing booking and availability…"):rlText(
      "最新预约和可用时间暂时无法读取，刷新后再选择新时段。",
      "Could not load the latest booking and availability. Refresh before choosing a new time.");
    const outcomeStatus=$("#move-outcome-detail");
    if(outcomeStatus)outcomeStatus.textContent=active?rlText("正在核对改期结果…","Checking the rescheduling result…"):moveError;
    const open = $("#reschedule-booking");
    if (open) open.disabled = active;
  }
  async function loadMove(
    from,
    wanted = null,
    focus = "#move-title",
    message = "",
    direct = false,
  ) {
    if (changing) return;
    changing = true;
    setMoveBusy(true);
    const priorZone = move?.zone || TZ,priorData=move?.data;
    const query = { ...accessBody, days: 7 };
    if (from) query.from = from;
    try {
      const result = await api(base + "/options", "POST", query);
      if (!valid()) return;
      const data=move?.availabilityUnknown||move?.outcomeUnknown?checkedAvailabilityPage(result,id):result;
      booking = data.booking;
      const dates = Array.from({ length: Number(data.days) }, (_, i) =>
        datePlus(data.from, i),
      ).filter((d) => d <= data.lastDate);
      const requiresReview=direct&&bookingDateNeedsReview(priorData,data,wanted);
      if(requiresReview)reviewBookingDateJump(moveDateJump);else resetBookingDateJump(moveDateJump);
      move = {
        data,
        zone: priorZone,
        date: requiresReview?null:wanted && dates.includes(wanted) ? wanted : initialMoveDate(data),
        chosen: "",
        stage: message||direct&&!requiresReview ? "time" : "date",
        picker:createTimePickerState(),
      };
      moveError = message;
      changing=false;
      draw(direct&&!requiresReview?(compactMove.matches?"#move-time-title":'[data-move-day="'+move.date+'"]'):focus);
    } catch (e) {
      if (!valid() || removed(e)) return;
      if (e.code === "booking_not_movable") {
        // The first options request can itself reveal that a previously
        // confirmed receipt is outdated. Even with no open picker yet, hide
        // the obsolete actions until the actual current booking is received.
        move={...move,data:{...move?.data,slots:[]},zone:priorZone,date:wanted||move?.date||null,
          chosen:"",stage:"time",availabilityUnknown:true,requiresBookingCheck:true,outcomeUnknown:false};
        moveError=e.message;
        draw("#move-title");
        setMoveBusy(true);
        try {
          const latest=await loadBooking();
          if(!valid())return;
          booking = checkedBookingSnapshot(latest?.booking,id);
          move = null;moveError="";
          draw("#download-booking");
          toast(e.message);
        } catch (err) {
          if (!valid() || removed(err))return;
          if(move?.availabilityUnknown){changing=false;draw("#reload-move");}
          toast(err.message);
        }
      } else if (move) {
        if(direct)moveDateJump.notice=rlText("暂时无法加载该日期。请重试。","Could not load this date. Try again.");
        else if(move.outcomeUnknown)moveError=rlText("暂时无法核对改期结果。可再次刷新，或确认同一新时段。",
          "Could not check the rescheduling result. Refresh again, or confirm the same new time.");
        else moveError = message || e.message;
        changing=false;
        draw(direct?"#move-specific-date":"#reload-move");
      } else toast(e.message);
    } finally {
      changing = false;
      setMoveBusy(false);
    }
  }
  draw();
}

import { cancelMotion, reveal, revealSequence } from "./motion.js";

// Responsive disclosure keeps one set of controls in the document. A compact
// choice belongs to the current view and survives DOM refreshes and rotation.
const compact = globalThis.matchMedia?.("(max-width: 600px)");
const bindings = new WeakMap();
const isCompact = () => !!compact?.matches;
export const compactDisclosureOpen = (state = {}) =>
  !isCompact() || !!state.compactOpen;

export function rememberCompactDisclosure(details, state) {
  if (details && bindings.get(details)?.compact && isCompact())
    state.compactOpen = details.open;
}

function syncDisclosure(details, record) {
  const nextCompact = isCompact();
  // A user can change the native disclosure before the queued toggle event.
  if (record.compact && details.open !== record.expectedOpen)
    record.state.compactOpen = details.open;
  if (nextCompact && !record.compact) {
    const focus = document.activeElement;
    if (focus && details.contains(focus) && !focus.closest("summary"))
      record.state.compactOpen = true;
  }
  record.compact = nextCompact;
  record.expectedOpen = compactDisclosureOpen(record.state);
  if (details.open !== record.expectedOpen) {
    if (!record.expectedOpen) cancelMotion(details);
    details.open = record.expectedOpen;
  }
}

function syncAll() {
  for (const details of document.querySelectorAll("details[data-compact-disclosure]")) {
    const record = bindings.get(details);
    if (record) syncDisclosure(details, record);
  }
}
if (compact?.addEventListener) compact.addEventListener("change", syncAll);
else compact?.addListener?.(syncAll);

export function bindCompactDisclosure(details, state, { motionSelector = "" } = {}) {
  if (!details || bindings.has(details)) return;
  const summary = details.querySelector(":scope > summary");
  if (!summary) return;
  details.dataset.compactDisclosure = "";
  let indicator = summary.querySelector(".disclosure-indicator");
  if (!indicator) {
    indicator = document.createElement("span");
    indicator.className = "disclosure-indicator";
    indicator.setAttribute("aria-hidden", "true");
    summary.append(indicator);
  }
  const record = { state, compact: isCompact(), expectedOpen: compactDisclosureOpen(state) };
  bindings.set(details, record);
  syncDisclosure(details, record);
  details.addEventListener("toggle", () => {
    if (!details.isConnected) return;
    const userChanged = details.open !== record.expectedOpen;
    record.expectedOpen = details.open;
    if (!record.compact) {
      // The wide layout presents supplementary fields directly.
      if (!details.open) syncDisclosure(details, record);
      return;
    }
    record.state.compactOpen = details.open;
    if (!details.open) { cancelMotion(details); return; }
    if (userChanged) {
      const context = motionSelector ? [...details.querySelectorAll(motionSelector)].slice(0, 2) : [];
      if (context.length) revealSequence([indicator, ...context], { kind: "disclosure" });
      else reveal(indicator, { kind: "disclosure" });
    }
  });
}

// Native focus scrolling can leave an already partially visible date at
// the extreme edge of an overflow strip. Move only that strip, never the
// page or the selected date, and do so immediately for keyboard users.
export function keepDateStripFocus(strip){
  if(!strip)return;
  strip.addEventListener("focusin",event=>{
    const day=event.target.closest?.("button.date-button");
    if(!day||!day.matches(":focus-visible")||strip.scrollWidth<=strip.clientWidth)return;
    const bounds=strip.getBoundingClientRect(),r=day.getBoundingClientRect();
    const left=bounds.left+strip.clientLeft,right=left+strip.clientWidth,margin=4;
    const delta=r.left<left+margin?r.left-left-margin:r.right>right-margin?r.right-right+margin:0;
    if(!delta)return;
    const next=Math.max(0,Math.min(strip.scrollWidth-strip.clientWidth,strip.scrollLeft+delta));
    if(next!==strip.scrollLeft)strip.scrollTo({left:next,behavior:"instant"});
  });
}

export function focusVisible(element, { block = "center", blockMargin = 0 } = {}) {
  if (!element?.isConnected || typeof element.focus !== "function") return false;
  if (element.tabIndex < 0 && !element.hasAttribute("tabindex"))
    element.setAttribute("tabindex", "-1");
  element.focus({ preventScroll: true });
  const rect = element.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
  const width = viewport?.width || window.innerWidth, height = viewport?.height || window.innerHeight;
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const within = rect.left >= left && rect.right <= left + width &&
    rect.top >= top + blockMargin && rect.bottom <= top + height - blockMargin;
  const hit = within ? document.elementFromPoint(x, y) : null;
  if (!within || (hit !== element && !element.contains(hit))) {
    // Only call from explicit navigation or completed user actions.
    // A restored keyboard focus can require space for its outline as well as
    // the element. Keep that margin local to this scroll, not every focus.
    const marginProperties = blockMargin > 0
      ? ["scroll-margin-top", "scroll-margin-bottom"]
      : [];
    const saved = marginProperties.map(name => ({
      name, value: element.style.getPropertyValue(name),
      priority: element.style.getPropertyPriority(name),
      computed: parseFloat(getComputedStyle(element).getPropertyValue(name)) || 0,
    })).filter(property => property.computed < blockMargin);
    try {
      for (const { name } of saved)
        element.style.setProperty(name, `${blockMargin}px`);
      element.scrollIntoView({ block, inline: "nearest", behavior: "instant" });
    } finally {
      for (const { name, value, priority } of saved) {
        if (value) element.style.setProperty(name, value, priority);
        else element.style.removeProperty(name);
      }
    }
  }
  return document.activeElement === element;
}

export function revealRecordedResponse(scope = document) {
  const status = scope?.querySelector("[data-recorded-response]");
  if (!status?.isConnected) return false;
  const focused = focusVisible(status);
  reveal(status.querySelector(".recorded-response-icon"), { kind: "confirmation" });
  return focused;
}

// Browser Tab scrolling can leave a focused control behind the compact
// sticky workspace navigation. Correct only a real overlap in these forms.
export function bindCandidateFormFocus(form){
  form.addEventListener("focusin",event=>{
    const target=event.target;
    if(!(target instanceof HTMLElement)||target.closest("dialog[open]"))return;
    requestAnimationFrame(()=>{
      if(document.activeElement!==target||!target.isConnected)return;
      const nav=document.querySelector("#app-navigation");
      if(!nav||getComputedStyle(nav).position!=="sticky")return;
      const rect=target.getBoundingClientRect(),bar=nav.getBoundingClientRect();
      const x=rect.left+rect.width/2;
      const y=Math.max(0,bar.top+1,rect.top+1);
      if(x<bar.left||x>bar.right||y>=Math.min(rect.bottom,bar.bottom,innerHeight))return;
      const hit=document.elementFromPoint(x,y);
      if(hit&&nav.contains(hit))
        window.scrollBy({top:rect.top-bar.bottom-8,behavior:"instant"});
    });
  });
}

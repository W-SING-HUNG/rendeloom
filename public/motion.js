// Motion is an enhancement of the already committed interface, never a gate
// for focus, navigation, form submission, data changes, or status messages.
const EASE = [.22, 1, .36, 1];
const CSS_EASE = "cubic-bezier(.22,1,.36,1)";
const PRESETS = {
  panel: { duration: 220, offset: 5, opacity: .94 },
  switch: { duration: 180, offset: 4, opacity: .92 },
  confirmation: { duration: 240, offset: 5, opacity: .92 },
  selection: { duration: 125, offset: 2, opacity: .96 },
  illustration: { duration: 240, offset: 0, opacity: .72 },
  menu: { duration: 180, offset: 0, opacity: .92 },
  disclosure: { duration: 180, offset: 2, opacity: .94 },
  step: { duration: 200, offset: 3, opacity: .94 },
};
const LIBRARY_KINDS = new Set(["confirmation", "illustration", "menu", "disclosure", "step"]);
const MAX_ACTIVE_ELEMENTS = 12;
const MAX_GROUP_ELEMENTS = 6;
const PROPS = ["opacity", "translate"];
const clamp = (n, min, max, fallback) =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;

// The vendor file is the upstream, byte-identical Motion mini UMD distribution.
// It is loaded on demand from this origin. Do not await it in an interaction.
async function loadMini() {
  await import("./vendor/motion-mini-15.0.3.js");
  const { animate, animateSequence } = globalThis.Motion || {};
  if (typeof animate !== "function") throw new Error("Motion mini unavailable");
  return { animate, animateSequence };
}

export function createMotionLayer({
  host = globalThis,
  load = loadMini,
  maxActive = MAX_ACTIVE_ELEMENTS,
} = {}) {
  const live = new Set();
  const observers = new Set();
  const byElement = new WeakMap();
  const document = host.document;
  const preference = host.matchMedia?.("(prefers-reduced-motion: reduce)");
  let mini = null;
  let miniSequence = null;
  let pending = false;
  let loadTried = false;
  let idleId = null;
  let disposed = false;

  const allowed = () => !disposed && !preference?.matches &&
    (!document || document.visibilityState !== "hidden");
  const startLoading = () => {
    if (!document || loadTried || pending || !allowed()) return;
    pending = true;
    const begin = () => {
      idleId = null;
      if (!allowed()) { pending = false; return; }
      loadTried = true;
      Promise.resolve().then(load).then(
        (module) => {
          if (disposed) return;
          if (typeof module === "function") mini = module;
          else if (typeof module?.animate === "function") {
            mini = module.animate;
            if (typeof module.animateSequence === "function") miniSequence = module.animateSequence;
          }
        },
        () => {},
      ).finally(() => { pending = false; });
    };
    if (typeof host.requestIdleCallback === "function")
      idleId = host.requestIdleCallback(begin, { timeout: 1500 });
    else Promise.resolve().then(begin);
  };

  function ownedInlineStyles(element) {
    return PROPS.every((name) => !element.style?.getPropertyValue(name));
  }
  function restore(element, record) {
    if (record.engine !== "motion" || !element.style) return;
    // Motion commits its final CSS value. Remove only those values that this
    // layer supplied. Never rewrite a different inline value set by the app.
    const opacity = element.style.getPropertyValue("opacity").trim();
    const translate = element.style.getPropertyValue("translate").trim();
    if (opacity === "1") element.style.removeProperty("opacity");
    if (record.moving.has(element) && /^0(?:px)?(?:\s+0(?:px)?){0,2}$/.test(translate))
      element.style.removeProperty("translate");
  }

  function finish(record, interrupt = false) {
    if (!live.delete(record)) return;
    if (record.timer != null) host.clearTimeout?.(record.timer);
    if (interrupt) for (const control of record.controls) {
      // cancel, not stop: stop may persist an intermediate transform.
      try { control.cancel?.(); } catch {}
    }
    for (const element of record.elements) {
      if (byElement.get(element) !== record) continue;
      byElement.delete(element);
      restore(element, record);
    }
  }

  function stopWatching(watch) {
    if (observers.delete(watch)) watch.observer.disconnect();
  }
  function cancel(scope) {
    for (const record of [...live]) {
      if (!scope || record.elements.some((element) =>
        scope === element || scope.contains?.(element))) finish(record, true);
    }
    for (const watch of [...observers]) {
      if (!scope || scope === watch.element || scope.contains?.(watch.element))
        stopWatching(watch);
    }
  }
  function whenVisible(element, elements, options = {}, onSeen = () => {}) {
    if (!element || !allowed() || element.isConnected === false ||
      typeof host.IntersectionObserver !== "function") return null;
    const watch = { element, observer: null };
    try {
      watch.observer = new host.IntersectionObserver((entries) => {
        if (!observers.has(watch) ||
          !entries.some((entry) => entry.target === element && entry.isIntersecting && entry.intersectionRatio >= .2)) return;
        stopWatching(watch);
        if (element.isConnected === false || !allowed()) return;
        onSeen();
        group(elements, options);
      }, { threshold: .2 });
      observers.add(watch);
      watch.observer.observe(element);
      return { cancel: () => stopWatching(watch) };
    } catch {
      if (watch.observer) stopWatching(watch);
      return null;
    }
  }
  function pruning() {
    for (const record of [...live])
      if (record.elements.some((element) => element.isConnected === false))
        finish(record, true);
  }
  function focused(element) {
    const el = document?.activeElement;
    return !!el && (el === element || element.contains?.(el));
  }

  function group(iterable, options = {}) {
    const preset = PRESETS[options.kind] || PRESETS.panel;
    const duration = clamp(options.duration, 80, 300, preset.duration);
    const stagger = clamp(options.stagger, 0, 30, 14);
    const delay = clamp(options.delay, 0, 75, 0);
    const candidates = [];
    for (const el of iterable || []) {
      if (el && typeof el.animate === "function" && el.isConnected !== false &&
        !candidates.includes(el)) candidates.push(el);
      if (candidates.length === Math.min(MAX_GROUP_ELEMENTS, Math.max(1, maxActive))) break;
    }
    pruning();
    for (const element of candidates) {
      const previous = byElement.get(element);
      if (previous) finish(previous, true);
    }
    if (!allowed()) { cancel(); return null; }
    const elements = candidates.filter((element) => !focused(element) && ownedInlineStyles(element));
    if (!elements.length) return null;
    while (live.size &&
      [...live].reduce((sum, record) => sum + record.elements.length, 0) +
        elements.length > maxActive) finish(live.values().next().value, true);

    startLoading();
    const end = "0px 0px";
    const start = "0px " + preset.offset + "px";
    // Keep frequent navigation and selection updates native. The library is
    // reserved for bounded state confirmations and explicit disclosures.
    const wantsSequence = options.sequence === true;
    const canUseMini = LIBRARY_KINDS.has(options.kind) && mini &&
      elements.every((element) => typeof element.getAnimations === "function");
    const useSequence = wantsSequence && canUseMini && miniSequence;
    const useMini = canUseMini && (!wantsSequence || useSequence);
    const movesAt = (i) => preset.offset > 0 && (!wantsSequence || i === 0);
    const durationAt = (i) => wantsSequence && i > 0 ? Math.max(80, duration - 20) : duration;
    const keyframesAt = (i) => ({
      opacity: [preset.opacity, 1], ...(movesAt(i) ? { translate: [start, end] } : {}),
    });
    const record = {
      engine: useMini ? "motion" : "native", sequence: !!useSequence, elements, controls: [], timer: null,
      moving: new Set(elements.filter((_, i) => movesAt(i))),
    };
    live.add(record);
    for (const element of elements) byElement.set(element, record);
    function native() {
      record.engine = "native";
      record.sequence = false;
      elements.forEach((element, i) => {
        const control = element.animate([
          { opacity: preset.opacity, ...(movesAt(i) ? { translate: start } : {}) },
          { opacity: 1, ...(movesAt(i) ? { translate: end } : {}) },
        ], {
          duration: durationAt(i), delay: delay + stagger * i, easing: CSS_EASE,
          fill: "backwards",
        });
        record.controls.push(control);
      });
    }
    try {
      if (useMini) {
        const preexisting = elements.map((element) => new Set(element.getAnimations()));
        try {
          // Motion 15's mini distribution exports animateSequence; each
          // segment has explicit absolute start and duration in seconds.
          // The DOM and all controls are already visible and operable.
          const control = useSequence
            ? miniSequence(elements.map((element, i) => [
                element, keyframesAt(i), {
                  at: (delay + stagger * i) / 1000,
                  duration: durationAt(i) / 1000,
                  ease: EASE,
                },
              ]), { defaultTransition: { ease: EASE } })
            : mini(elements, keyframesAt(0), {
                duration: duration / 1000,
                delay: (i) => (delay + stagger * i) / 1000,
                ease: EASE,
              });
          if (!control || typeof control.cancel !== "function") throw Error("Motion unavailable");
          record.controls.push(control);
        } catch {
          // Guard against partial vendor initialization without touching
          // unrelated animations that predated this call.
          elements.forEach((element, i) => {
            for (const animation of element.getAnimations())
              if (!preexisting[i].has(animation)) {
                try { animation.cancel(); } catch {}
              }
            restore(element, record);
          });
          if (useSequence) miniSequence = null;
          else { mini = null; miniSequence = null; }
          native();
        }
      } else native();
      const done = record.controls.map((control) => control.finished);
      if (done.every((p) => p && typeof p.then === "function"))
        Promise.all(done).then(() => finish(record), () => finish(record, true));
    } catch {
      // Animations may be unavailable or a property unsupported. The
      // underlying screen is already correct. Stop partial effects.
      finish(record, true);
      return null;
    }
    // Some engines do not settle their completion promise after cancellation.
    // Bound references even if a browser interrupts completion notifications.
    record.timer = host.setTimeout?.(() => finish(record, true),
      duration + delay + stagger * (elements.length - 1) + 200);
    return { engine: record.engine, sequence: record.sequence, cancel: () => finish(record, true) };
  }

  function reveal(element, options = {}) {
    const normalized = { ...options, stagger: 0 };
    return group(element ? [element] : [], normalized);
  }

  function onPreference() { if (!allowed()) cancel(); }
  function onFocus(event) {
    for (const record of [...live])
      if (record.elements.some((element) =>
        element === event.target || element.contains?.(event.target)))
        finish(record, true);
  }
  if (preference?.addEventListener) preference.addEventListener("change", onPreference);
  else preference?.addListener?.(onPreference);
  document?.addEventListener("visibilitychange", onPreference);
  document?.addEventListener("focusin", onFocus);
  host.addEventListener?.("pagehide", onPreferenceForPageHide);
  function onPreferenceForPageHide() { cancel(); }

  return {
    reveal,
    revealGroup: group,
    revealSequence: (elements, options = {}) =>
      group(elements, { kind: "disclosure", ...options, sequence: true }),
    revealWhenVisible: whenVisible,
    cancel,
    active: () => [...live].reduce((n, record) => n + record.elements.length, 0),
    dispose: () => {
      disposed = true;
      if (idleId != null) host.cancelIdleCallback?.(idleId);
      idleId = null;
      cancel();
      if (preference?.removeEventListener) preference.removeEventListener("change", onPreference);
      else preference?.removeListener?.(onPreference);
      document?.removeEventListener("visibilitychange", onPreference);
      document?.removeEventListener("focusin", onFocus);
      host.removeEventListener?.("pagehide", onPreferenceForPageHide);
    },
  };
}

const layer = createMotionLayer();
export const reveal = layer.reveal;
export const revealGroup = layer.revealGroup;
export const revealSequence = layer.revealSequence;
export const cancelMotion = layer.cancel;
export const revealWhenVisible = layer.revealWhenVisible;

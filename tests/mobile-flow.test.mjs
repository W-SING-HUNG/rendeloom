import test from "node:test";
import assert from "node:assert/strict";

function media(matches) {
  const listeners = new Set();
  return {
    matches,
    addEventListener(_event, fn) { listeners.add(fn); },
    removeEventListener(_event, fn) { listeners.delete(fn); },
    change(value) {
      this.matches = value;
      for (const callback of listeners) callback({ matches: value });
    },
  };
}
const compact = media(false);
const reduced = media(true);
const live = [];
const document = {
  activeElement: null,
  visibilityState: "visible",
  hit: null,
  addEventListener() {},
  removeEventListener() {},
  querySelectorAll() { return live; },
  createElement() {
    return { className: "", setAttribute() {} };
  },
  elementFromPoint() { return this.hit; },
};
globalThis.document = document;
globalThis.window = { innerWidth: 320, innerHeight: 720, visualViewport: { width: 320, height: 720, offsetLeft: 0, offsetTop: 0 } };
globalThis.matchMedia = (query) => query.includes("600px") ? compact : reduced;
const { compactDisclosureOpen, bindCompactDisclosure, rememberCompactDisclosure, focusVisible, revealRecordedResponse } =
  await import("../public/mobile-flow.js");

function disclosure(initial) {
  const events = new Map();
  let indicator = null;
  const summary = {
    querySelector() { return indicator; },
    append(item) { indicator = item; },
  };
  return {
    open: initial, isConnected: true, dataset: {},
    child: { closest: () => null },
    querySelector(selector) { return selector === ":scope > summary" ? summary : null; },
    querySelectorAll() { return []; },
    contains(element) { return element === this.child; },
    addEventListener(name, fn) { events.set(name, fn); },
    toggle(value) { this.open = value; events.get("toggle")?.(); },
  };
}
function target(rect, { semantic = true, connected = true } = {}) {
  const attrs = new Map();
  const el = {
    isConnected: connected,
    tabIndex: semantic ? -1 : 0,
    scrolls: [], focused: 0,
    hasAttribute(name) { return attrs.has(name); },
    setAttribute(name, value) { attrs.set(name, value); },
    getBoundingClientRect() { return rect; },
    focus(options) { assert.equal(options.preventScroll, true); this.focused++; document.activeElement = this; },
    contains(hit) { return hit === this; },
    scrollIntoView(options) { this.scrolls.push(options); },
    querySelector() { return null; },
  };
  return el;
}
function reset() {
  live.length = 0;
  document.activeElement = null;
  document.hit = null;
  compact.change(false);
}

test("native disclosure keeps its explicit compact preference through viewport changes", () => {
  reset();
  const state = { compactOpen: false }, section = disclosure(compactDisclosureOpen(state));
  live.push(section);
  bindCompactDisclosure(section, state);
  assert.equal(section.open, true);
  compact.change(true);
  assert.equal(section.open, false);
  section.toggle(true);
  assert.equal(state.compactOpen, true);
  compact.change(false);
  assert.equal(section.open, true);
  compact.change(true);
  assert.equal(section.open, true);
  section.toggle(false);
  compact.change(false);
  assert.equal(section.open, true);
  compact.change(true);
  assert.equal(section.open, false);
  reset();
});

test("a focused field is not hidden by rotation and a redraw remembers a native change", () => {
  reset();
  const state = { compactOpen: false }, section = disclosure(compactDisclosureOpen(state));
  live.push(section);
  bindCompactDisclosure(section, state);
  document.activeElement = section.child;
  compact.change(true);
  assert.equal(section.open, true);
  assert.equal(state.compactOpen, true);
  document.activeElement = null;
  // A component can redraw before the browser dispatches its queued toggle.
  section.open = false;
  rememberCompactDisclosure(section, state);
  assert.equal(compactDisclosureOpen(state), false);
  section.isConnected = false;
  const replacement = disclosure(compactDisclosureOpen(state));
  live.splice(0, 1, replacement);
  bindCompactDisclosure(replacement, state);
  assert.equal(replacement.open, false);
  reset();
});

test("explicit focus only scrolls when needed and handles a sticky overlay", () => {
  reset();
  const visible = target({ left: 20, right: 300, top: 80, bottom: 120, width: 280, height: 40 });
  document.hit = visible;
  assert.equal(focusVisible(visible), true);
  assert.equal(visible.hasAttribute("tabindex"), true);
  assert.equal(visible.scrolls.length, 0);
  document.hit = {}; // A separate overlay intercepts the center hit.
  focusVisible(visible);
  assert.deepEqual(visible.scrolls, [{ block: "center", inline: "nearest", behavior: "instant" }]);
  const below = target({ left: 20, right: 300, top: 1000, bottom: 1040, width: 280, height: 40 });
  assert.equal(focusVisible(below, { block: "start" }), true);
  assert.deepEqual(below.scrolls, [{ block: "start", inline: "nearest", behavior: "instant" }]);
  reset();
});

test("explicit outline margin preserves existing scroll margins and leaves already safe controls alone", () => {
  reset();
  const visible = target({ left: 20, right: 300, top: 80, bottom: 120, width: 280, height: 40 });
  document.hit = visible;
  assert.equal(focusVisible(visible,{block:"nearest",blockMargin:8}),true);
  assert.equal(visible.scrolls.length,0);
  const edge = target({ left: 20, right: 300, top: 677, bottom: 717, width: 280, height: 40 });
  const styles = new Map([["scroll-margin-top",["10px",""]],["scroll-margin-bottom",["3px","important"]]]);
  edge.style = {
    getPropertyValue: name => styles.get(name)?.[0] || "",
    getPropertyPriority: name => styles.get(name)?.[1] || "",
    setProperty(name,value,priority=""){styles.set(name,[value,priority]);},
    removeProperty(name){styles.delete(name);},
  };
  const previousComputed = globalThis.getComputedStyle;
  globalThis.getComputedStyle = element => ({getPropertyValue:name=>element.style.getPropertyValue(name)});
  const scroll = edge.scrollIntoView.bind(edge);
  edge.scrollIntoView = options => {
    assert.equal(styles.get("scroll-margin-top")[0],"10px");
    assert.equal(styles.get("scroll-margin-bottom")[0],"8px");
    scroll(options);
  };
  try {
    document.hit=edge;
    assert.equal(focusVisible(edge,{block:"nearest",blockMargin:8}),true);
    assert.deepEqual(edge.scrolls,[{block:"nearest",inline:"nearest",behavior:"instant"}]);
    assert.deepEqual(styles.get("scroll-margin-bottom"),["3px","important"]);
    assert.deepEqual(styles.get("scroll-margin-top"),["10px",""]);
  } finally {
    if(previousComputed===undefined)delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle=previousComputed;
    reset();
  }
});

test("a real connected recorded-response target gets focus; no absent or stale target moves the view", () => {
  reset();
  const gone = target({ left: 10, right: 300, top: 10, bottom: 60, width: 290, height: 50 }, { connected: false });
  assert.equal(revealRecordedResponse({ querySelector: () => gone }), false);
  assert.equal(gone.focused, 0);
  assert.equal(revealRecordedResponse({ querySelector: () => null }), false);
  const current = target({ left: 15, right: 305, top: 40, bottom: 220, width: 290, height: 180 });
  document.hit = current;
  assert.equal(revealRecordedResponse({ querySelector: () => current }), true);
  assert.equal(current.focused, 1);
  assert.equal(current.scrolls.length, 0);
  reset();
});

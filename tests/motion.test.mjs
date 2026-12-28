import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createMotionLayer } from "../public/motion.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));
function events() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    emit(type, value = {}) { for (const fn of listeners.get(type) || []) fn(value); },
    count(type) { return listeners.get(type)?.size || 0; },
  };
}
function fixture() {
  const document = { ...events(), visibilityState: "visible", activeElement: null };
  const motion = { ...events(), matches: false };
  const timers = new Map();let timerId = 0;
  const host = {
    ...events(), document, matchMedia: () => motion,
    setTimeout(fn) { timers.set(++timerId, fn);return timerId; },
    clearTimeout(id) { timers.delete(id); },
  };
  return { host, document, motion, timers };
}
function element() {
  const properties = new Map(), animations = [];
  return {
    isConnected: true,
    properties, animations,
    style: {
      getPropertyValue: (key) => properties.get(key) || "",
      removeProperty: (key) => properties.delete(key),
    },
    contains: () => false,
    getAnimations: () => animations.filter((a) => !a.cancelled),
    animate(frames, options) {
      let release, reject;
      const animation = {
        frames, options, cancelled: false,
        finished: new Promise((yes, no) => { release = yes; reject = no; }),
        cancel() { if (this.cancelled) return; this.cancelled = true; reject(Error("cancelled")); },
        complete() { release(); },
      };
      // Some UA engines reject on cancel; avoid incidental test-only unhandled rejection.
      animation.finished.catch(() => {});
      animations.push(animation);
      return animation;
    },
  };
}

test("native fallback starts synchronously, repeated switch cancels only the old effect", async () => {
  const {host, timers}=fixture();let resolveLoad, loadCount=0;
  const layer=createMotionLayer({host,load:()=>{loadCount++;return new Promise(r=>resolveLoad=r);}});
  const e=element();
  const first=layer.reveal(e,{kind:"switch"});
  assert.equal(first.engine,"native");assert.equal(e.animations.length,1);assert.equal(layer.active(),1);
  const second=layer.reveal(e,{kind:"switch"});
  assert.equal(second.engine,"native");assert.equal(e.animations[0].cancelled,true);
  assert.equal(e.animations[1].cancelled,false);assert.equal(layer.active(),1);assert.equal(timers.size,1);
  await flush();assert.equal(loadCount,1);resolveLoad(()=>{throw Error("unexpected call")});
  e.animations[1].complete();await flush();
  assert.equal(layer.active(),0);assert.equal(timers.size,0);
  layer.dispose();
});

test("the loaded local mini handles a bounded stagger group; dynamic reduce cancels all and removes only owned styles",async ()=>{
  const {host,motion,timers}=fixture(),calls=[];let finishGroup,cancelCount=0;
  const layer=createMotionLayer({host,load:async()=> (elements,frames,options)=>{
    calls.push({elements,frames,options});
    return {finished:new Promise(r=>finishGroup=r),cancel(){cancelCount++;}};
  }});
  const warming=element();layer.reveal(warming);warming.animations[0].complete();await flush();
  const frequent=element();assert.equal(layer.reveal(frequent,{kind:"switch"}).engine,"native");
  assert.equal(layer.reveal(frequent,{kind:"selection"}).engine,"native");
  frequent.animations.at(-1).complete();await flush();
  const es=Array.from({length:9},()=>element());
  const handle=layer.revealGroup(es,{kind:"confirmation",duration:240,stagger:14});
  assert.equal(handle.engine,"motion");assert.equal(calls.length,1);assert.equal(calls[0].elements.length,6);
  assert.equal(calls[0].options.duration,.24);assert.equal(calls[0].options.delay(5),.07);
  assert.deepEqual(Object.keys(calls[0].frames).sort(),["opacity","translate"]);
  es[0].properties.set("opacity","1");es[0].properties.set("translate","0px 0px");
  es[1].properties.set("color","red");es[2].properties.set("opacity",".5");
  motion.matches=true;motion.emit("change");
  assert.equal(cancelCount,1);assert.equal(layer.active(),0);assert.equal(timers.size,0);
  assert.equal(es[0].properties.size,0);
  assert.equal(es[1].properties.get("color"),"red");
  assert.equal(es[2].properties.get("opacity"),".5");
  assert.equal(layer.reveal(es[0]),null);
  finishGroup();await flush();assert.equal(layer.active(),0);
  layer.dispose();assert.equal(motion.count("change"),0);
});

test("late module failure never blocks the native UI; authored inline state and focused content are left untouched",async ()=>{
  const {host,document}=fixture();let attempts=0;
  const layer=createMotionLayer({host,load:async()=>{attempts++;throw Error("offline");}});
  const e=element();assert.equal(layer.reveal(e).engine,"native");await flush();
  assert.equal(layer.reveal(e).engine,"native");await flush();assert.equal(attempts,1);
  const focusedChild={},focusParent=element();focusParent.contains=(child)=>child===focusedChild;
  document.activeElement=focusedChild;
  assert.equal(layer.reveal(focusParent),null);
  document.activeElement=null;const actual=element();
  actual.properties.set("translate","5px 0px");assert.equal(layer.reveal(actual),null);
  layer.dispose();
});

test("library partial failure cancels only newly created effects and safely falls back",async ()=>{
  const {host}=fixture(),layer=createMotionLayer({host,load:async()=>(elements)=>{
    elements[0].animate([],{});throw Error("unsupported motion");
  }});
  const warm=element();layer.reveal(warm);warm.animations[0].complete();await flush();
  const e=element(),unrelated=e.animate([],{}),result=layer.reveal(e,{kind:"confirmation"});
  assert.equal(result.engine,"native");assert.equal(e.animations.length,3);
  assert.equal(unrelated.cancelled,false);assert.equal(e.animations[1].cancelled,true);
  assert.equal(e.animations[2].cancelled,false);layer.dispose();assert.equal(unrelated.cancelled,false);
});

test("focus, route removal, visibility, bounded workload, and missing completion leave no stale effects",async ()=>{
  const {host,document,timers}=fixture(),layer=createMotionLayer({host,maxActive:3,load:async()=>null});
  const es=Array.from({length:7},()=>element());
  const one=layer.revealGroup(es);assert.equal(one.engine,"native");
  assert.equal(layer.active(),3);assert.equal(es[3].animations.length,0);
  layer.reveal(es[3]);assert.equal(es[0].animations[0].cancelled,true);assert.equal(layer.active(),1);
  document.emit("focusin",{target:es[3]});assert.equal(layer.active(),0);
  layer.reveal(es[4]);es[4].isConnected=false;layer.reveal(es[5]);
  assert.equal(es[4].animations[0].cancelled,true);
  const scope={contains:e=>e===es[5]};layer.cancel(scope);assert.equal(layer.active(),0);
  layer.reveal(es[6]);document.visibilityState="hidden";document.emit("visibilitychange");
  assert.equal(layer.active(),0);assert.equal(timers.size,0);
  assert.equal(layer.reveal(es[6]),null);
  document.visibilityState="visible";
  layer.reveal(es[6]);const timeout=[...timers.values()][0];timeout();assert.equal(layer.active(),0);
  await flush();layer.dispose();assert.equal(document.count("visibilitychange"),0);
});

test("vendored mini matches pinned official bytes and complete MIT notices",async ()=>{
  const path=new URL("../public/vendor/",import.meta.url);
  const manifest=JSON.parse(await readFile(new URL("motion-mini.json",path),"utf8"));
  const bytes=await readFile(new URL("motion-mini-15.0.3.js",path));
  assert.equal(bytes.length,13184);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),manifest.sha256);
  assert.equal(manifest.sha256,"e0b3c548605dc9636334475ee390505672fe854dced88c819a1434083530dfd7");
  assert.equal(manifest.packages.length,4);
  const notice=await readFile(new URL("LICENSE-motion-mini.txt",path),"utf8");
  for(const x of manifest.packages){
    assert.equal(x.license,"MIT");assert.match(x.integrity,/^sha512-/);
    assert.match(x.resolved,/^https:\/\/registry\.npmjs\.org\//);
    assert.ok(notice.includes(x.name+" "+x.version));
  }
});

test("in-view illustration is progressive, opacity-only, one-shot, and disconnects on route departure",async ()=>{
  const {host,motion}=fixture();const watches=[];
  host.IntersectionObserver=class {
    constructor(callback,opts){this.callback=callback;this.opts=opts;this.disconnected=false;watches.push(this);}
    observe(el){this.target=el;}
    disconnect(){this.disconnected=true;}
    enter(ratio){this.callback([{target:this.target,isIntersecting:ratio>0,intersectionRatio:ratio}]);}
  };
  const layer=createMotionLayer({host,load:async()=>null});
  const scene=element(),bars=[element(),element(),element(),element()];
  scene.contains=e=>bars.includes(e);
  let seen=0;
  layer.revealWhenVisible(scene,bars,{kind:"illustration",duration:240,stagger:26},()=>seen++);
  assert.equal(seen,0);assert.equal(bars.every(e=>e.animations.length===0),true);
  assert.equal(watches[0].opts.threshold,.2);
  watches[0].enter(.1);assert.equal(seen,0);
  watches[0].enter(.35);assert.equal(seen,1);
  assert.equal(watches[0].disconnected,true);
  assert.equal(bars.length,4);
  assert.ok(bars.every(e=>e.animations.length===1&&Object.keys(e.animations[0].frames[0]).join()==="opacity"));
  assert.equal(bars[3].animations[0].options.delay,78);
  watches[0].enter(.8);assert.equal(seen,1);
  layer.cancel(scene);assert.equal(layer.active(),0);
  layer.revealWhenVisible(scene,bars,{kind:"illustration"},()=>seen++);
  layer.cancel(scene);watches[1].enter(.5);assert.equal(watches[1].disconnected,true);assert.equal(seen,1);
  motion.matches=true;motion.emit("change");
  assert.equal(layer.revealWhenVisible(scene,bars,{kind:"illustration"}),null);
  await flush();layer.dispose();
});

test("Mini sequence is reserved for bounded explicit disclosures, uses real offsets, and skips the focused group's ancestor",async()=>{
  const {host,document,motion}=fixture(),calls=[];
  let cancelled=0,completed;
  const layer=createMotionLayer({host,load:async()=>({
    animate(){throw Error("ordinary mini must not handle this explicit sequence");},
    animateSequence(segments,options){
      calls.push({segments,options});
      return {finished:new Promise(r=>completed=r),cancel(){cancelled++;}};
    },
  })});
  const warming=element();
  layer.reveal(warming);warming.animations[0].complete();await flush();
  const current={},es=Array.from({length:7},()=>element());
  es[1].contains=x=>x===current;
  document.activeElement=current;
  const menu=layer.revealSequence(es,{kind:"menu",duration:180,stagger:22});
  assert.equal(menu.engine,"motion");assert.equal(menu.sequence,true);
  assert.equal(calls[0].segments.length,5);
  assert.deepEqual(calls[0].segments.map(s=>s[0]),[es[0],es[2],es[3],es[4],es[5]]);
  assert.deepEqual(calls[0].segments.map(s=>Math.round(s[2].at*1000)),[0,22,44,66,88]);
  assert.deepEqual(calls[0].segments.map(s=>s[2].duration),[.18,.16,.16,.16,.16]);
  assert.ok(calls[0].segments.every(s=>Object.keys(s[1]).join()==="opacity"));
  document.emit("focusin",{target:es[3]});
  assert.equal(cancelled,1);assert.equal(layer.active(),0);
  completed();await flush();
  const two=[element(),element()];document.activeElement=null;
  assert.equal(layer.revealSequence(two,{kind:"step",duration:200}).engine,"motion");
  assert.deepEqual(Object.keys(calls[1].segments[0][1]),["opacity","translate"]);
  assert.deepEqual(Object.keys(calls[1].segments[1][1]),["opacity"]);
  motion.matches=true;motion.emit("change");
  assert.equal(cancelled,2);assert.equal(layer.active(),0);
  assert.equal(layer.revealSequence(two,{kind:"step"}),null);
  layer.dispose();
});

test("a failed Mini sequence clears only its new effects, falls back now, and retains the ordinary library capability",async()=>{
  const {host}=fixture();let ordinary=0,seq=0;
  const layer=createMotionLayer({host,load:async()=>({
    animate(elements){ordinary++;return {finished:new Promise(()=>{}),cancel(){}};},
    animateSequence(segments){
      seq++;segments[0][0].animate([],{});throw Error("unsupported sequence");
    },
  })});
  const warm=element();layer.reveal(warm);warm.animations[0].complete();await flush();
  const es=[element(),element()],unrelated=es[0].animate([],{});
  const fallback=layer.revealSequence(es,{kind:"step",duration:200,stagger:22});
  assert.equal(fallback.engine,"native");assert.equal(fallback.sequence,false);
  assert.equal(seq,1);assert.equal(unrelated.cancelled,false);
  assert.equal(es[0].animations[1].cancelled,true);
  assert.equal(es[0].animations[2].options.duration,200);
  assert.equal(es[1].animations[0].options.duration,180);
  assert.equal(es[1].animations[0].options.delay,22);
  assert.equal(layer.revealSequence(es,{kind:"disclosure"}).engine,"native");
  assert.equal(seq,1);
  assert.equal(layer.reveal(element(),{kind:"disclosure"}).engine,"motion");assert.equal(ordinary,1);
  layer.dispose();assert.equal(unrelated.cancelled,false);
});

test("idle Mini loading never defers, replays, or accumulates an already completed native disclosure",async()=>{
  const {host,motion}=fixture();let idle,loads=0,cancelledIdle=0;
  host.requestIdleCallback=(fn)=>{idle=fn;return 7;};
  host.cancelIdleCallback=(n)=>{assert.equal(n,7);cancelledIdle++;};
  const calls=[];const layer=createMotionLayer({host,load:async()=>{
    loads++;return {animate:()=>{throw Error("unexpected")},animateSequence(segments){calls.push(segments);return {cancel(){},finished:new Promise(()=>{})}}};
  }});
  const e=element();
  assert.equal(layer.revealSequence([e],{kind:"disclosure"}).engine,"native");
  assert.equal(loads,0);layer.cancel(e);
  idle();await flush();assert.equal(loads,1);assert.equal(calls.length,0);
  assert.equal(layer.active(),0);assert.equal(e.animations[0].cancelled,true);
  assert.equal(layer.revealSequence([e],{kind:"disclosure"}).engine,"motion");
  motion.matches=true;motion.emit("change");assert.equal(layer.active(),0);
  layer.dispose();assert.equal(cancelledIdle,0);
});

import test from "node:test";
import assert from "node:assert/strict";
import { withSessionMutation } from "../public/account-session.js";

test("a cooperating tab rechecks the page after waiting for its exclusive session lock",async()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  let tail=Promise.resolve(),release,valid=true,actions=[],options=[];
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{locks:{request(name,option,callback){
    options.push({name,option});
    const next=tail.then(()=>callback());tail=next.catch(()=>{});return next;
  }}}});
  try{
    const first=withSessionMutation(()=>true,async()=>{actions.push("first");await new Promise(resolve=>release=resolve);});
    const second=withSessionMutation(()=>valid,()=>actions.push("obsolete"));
    await Promise.resolve();assert.deepEqual(actions,["first"]);
    valid=false;release();await first;
    await assert.rejects(second,error=>error.code==="stale_context");
    assert.deepEqual(actions,["first"]);
    assert.equal(options[0].name,options[1].name);
    assert.equal(options[0].option.mode,"exclusive");
    assert.ok(options[0].option.signal instanceof AbortSignal);
    assert.equal(Object.hasOwn(options[0].option,"steal"),false);
  }finally{
    if(previous)Object.defineProperty(globalThis,"navigator",previous);else delete globalThis.navigator;
  }
});

test("without Web Locks, a rejected session action does not block the next action in this document",async()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  let release,actions=[];
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{}});
  try{
    const first=withSessionMutation(()=>true,async()=>{actions.push(1);await new Promise(resolve=>release=resolve);throw Error("request interrupted");});
    const second=withSessionMutation(()=>true,()=>{actions.push(2);return "confirmed";});
    await Promise.resolve();assert.deepEqual(actions,[1]);
    release();await assert.rejects(first,/request interrupted/);
    assert.equal(await second,"confirmed");assert.deepEqual(actions,[1,2]);
  }finally{
    if(previous)Object.defineProperty(globalThis,"navigator",previous);else delete globalThis.navigator;
  }
});

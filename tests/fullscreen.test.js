import test from 'node:test';
import assert from 'node:assert/strict';
import { FullscreenController } from '../src/ui/fullscreen.js';

function environment({ supported = true, touch = true, canLock = true, deferredLock = false } = {}) {
  const original = new Map(['document','window','navigator','matchMedia'].map(key => [key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const classes = new Set();
  const doc = new EventTarget();
  doc.body = { classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } } };
  doc.fullscreenElement = null;
  doc.documentElement = { async requestFullscreen() {
    if (!supported) throw Error('Fullscreen unavailable');
    doc.fullscreenElement = doc.documentElement; doc.dispatchEvent(new Event('fullscreenchange'));
  } };
  doc.exitFullscreen = async () => { doc.fullscreenElement = null; doc.dispatchEvent(new Event('fullscreenchange')); };
  const win = new EventTarget();
  let locks = 0, unlocks = 0, resolveLock;
  win.screen = { orientation: { async lock(value) {
    assert.equal(value,'landscape'); locks++;
    if (!canLock) throw Error('Orientation unsupported');
    if (deferredLock) await new Promise(resolve => { resolveLock=resolve; });
  }, unlock() { unlocks++; } } };
  const portrait = Object.assign(new EventTarget(),{matches:true});
  const mobile = Object.assign(new EventTarget(),{matches:touch});
  for (const [key,value] of Object.entries({document:doc,window:win,navigator:{maxTouchPoints:touch?5:0},matchMedia:query=>query.includes('portrait')?portrait:mobile})) {
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  const button=Object.assign(new EventTarget(),{setAttribute(name,value){this[name]=value;}});
  const hint={hidden:true};
  const mode=new FullscreenController(button,hint,()=>{});
  return {mode,doc,button,hint,portrait,classes,counts:()=>[locks,unlocks],resolve:()=>resolveLock?.(),restore(){for(const [key,desc] of original){if(desc) Object.defineProperty(globalThis,key,desc);else delete globalThis[key];}}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('mobile native fullscreen requests landscape and releases it on browser exit', async () => {
  const e=environment();
  try {
    await e.mode.toggle();await settle();assert.deepEqual(e.counts(),[1,0]);assert.equal(e.mode.mode,'native');
    e.portrait.matches=false;e.portrait.dispatchEvent(new Event('change'));assert.equal(e.hint.hidden,true);
    await e.doc.exitFullscreen();assert.equal(e.mode.active,false);assert.deepEqual(e.counts(),[1,1]);assert.equal(e.button['aria-pressed'],'false');
  } finally { e.restore(); }
});

test('denied fullscreen and orientation use an in-page mode with rotate hint', async () => {
  const e=environment({supported:false,canLock:false});
  try {
    await e.mode.toggle();await settle();assert.equal(e.mode.mode,'fallback');assert.ok(e.classes.has('fullscreen-fallback'));assert.equal(e.hint.hidden,false);
    e.portrait.matches=false;e.portrait.dispatchEvent(new Event('change'));assert.equal(e.hint.hidden,true);
    await e.mode.toggle();assert.equal(e.mode.active,false);assert.equal(e.classes.has('fullscreen-fallback'),false);
  } finally { e.restore(); }
});

test('desktop fullscreen does not request a mobile orientation lock', async () => {
  const e=environment({touch:false});
  try { await e.mode.toggle();assert.deepEqual(e.counts(),[0,0]);assert.equal(e.hint.hidden,true);await e.mode.exit();assert.equal(e.mode.active,false); }
  finally {e.restore();}
});

test('an orientation lock completed after exit is immediately released', async () => {
  const e=environment({deferredLock:true});
  try {await e.mode.toggle();await settle();await e.mode.exit();e.resolve();await settle();assert.deepEqual(e.counts(),[1,1]);assert.equal(e.mode.active,false);}
  finally {e.restore();}
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POS_IDLE_MS, createPosIdleMonitor, posSessionId } from "../src/security/posIdleSession.js";

const id="10000000-0000-4000-8000-000000000001", other="20000000-0000-4000-8000-000000000002";
const token=(sid,iat)=>"x."+Buffer.from(JSON.stringify({session_id:sid,iat})).toString("base64url")+".x";
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)}};
const setup=()=>{let time=1000000000,expires=0;const store=storage();const make=(sid=id)=>createPosIdleMonitor({sessionId:sid,storage:store,now:()=>time,onExpire:()=>expires++});
return {make,store,advance:(ms)=>time+=ms,expirations:()=>expires}};
test("mantiene la identidad de sesión entre renovaciones del JWT",()=>{
  assert.equal(posSessionId(token(id,1)),id);
  assert.equal(posSessionId(token(id,2)),id);
  assert.notEqual(posSessionId(token(other,2)),id);
  assert.equal(posSessionId("bad-token"),null);
  assert.equal(posSessionId(token("invalid",1)),null);
});
test("30 minutos de inactividad y el primer clic tardío no desbloquean",()=>{
  const f=setup(), m=f.make();
  f.advance(POS_IDLE_MS);
  assert.equal(m.activity(),0);
  assert.equal(m.check(),0);
  assert.equal(f.expirations(),1);
});
test("la interacción mantiene la sesión únicamente antes de vencer",()=>{
  const f=setup(),m=f.make();
  f.advance(POS_IDLE_MS-1000);
  assert.equal(m.activity(),POS_IDLE_MS);
  f.advance(POS_IDLE_MS-1);
  assert.equal(m.check(),1);
  f.advance(1);
  assert.equal(m.check(),0);
});
test("recargar o renovar no extiende por sí solo la sesión; el bloqueo sobrevive recarga",()=>{
  const f=setup();f.make();f.advance(POS_IDLE_MS-100);
  const m=f.make();
  assert.equal(m.check(),100);
  f.advance(100);
  assert.equal(m.check(),0);
  assert.equal(f.make().activity(),0);
});
test("la actividad compartida no cierra la caja en otra pestaña y el cierre se propaga",()=>{
  const f=setup(),a=f.make(),b=f.make();
  f.advance(1000);a.activity();
  f.advance(POS_IDLE_MS-1000);
  assert.equal(b.check(),1000);
  f.advance(1000);
  assert.equal(a.check(),0);
  assert.equal(b.activity(),0);
});
test("una sesión nueva no hereda el bloqueo anterior",()=>{
  const f=setup(),a=f.make();f.advance(POS_IDLE_MS);a.check();
  assert.equal(f.make(other).check(),POS_IDLE_MS);
});
test("sin almacenamiento funciona el temporizador local",()=>{
  let t=1000,count=0;const m=createPosIdleMonitor({sessionId:id,storage:{getItem(){throw Error()},setItem(){throw Error()}},now:()=>t,onExpire:()=>count++});
  t+=POS_IDLE_MS;assert.equal(m.check(),0);assert.equal(count,1);
});
test("integración del POS usa cierre local, mantiene el bloqueo offline y conserva borradores",()=>{
  const src=readFileSync(new URL("../src/App.jsx",import.meta.url),"utf8");
  const idle=src.slice(src.indexOf("async function closeIdleSession"),src.indexOf("// The same authenticated POS session"));
  assert.match(idle,/signOut\(\{scope:"local"\}\)/);
  assert.match(idle,/setLockedIdleSession\(key\)/);
  assert.match(idle,/visibilitychange/);
  assert.match(idle,/\[idleSessionKey\]/);
  assert.doesNotMatch(idle,/forgetCashierDraft|clearPendingCheckoutId|sessionStorage\.clear|scope:"global"/);
  assert.match(src,/mfaGate\.state === "allowed" && !idleLocked/);
});

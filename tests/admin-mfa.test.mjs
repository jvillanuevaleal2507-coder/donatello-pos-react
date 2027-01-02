import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateAdminMfa, validTotp, shouldCheckAdminMfa, readTotpEnrollment, optionalTotpQr, newTotpEnrollmentOptions, normalizeTotpCode, shouldAutoSubmitTotp, lockTotpVerification } from "../src/security/adminMfa.js";
const session={access_token:"synthetic",user:{id:"admin-id"}};
function client({role="admin",active=true,memberError=null,currentLevel="aal1",nextLevel="aal1",factors=[],identity="admin-id",mfaError=null}={}){
  return {auth:{getUser:async()=>({data:{user:{id:identity}},error:null}),
    mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel,nextLevel},error:mfaError}),
      listFactors:async()=>({data:{all:factors,totp:factors.filter(f=>f.factor_type==="totp"&&f.status==="verified")},error:null})}},
    from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:role?{role,active}:null,error:memberError})})})})};
}
test("admin con AAL1 sin factor debe enrolar antes de ingresar",async()=>{
  assert.deepEqual(await evaluateAdminMfa(client(),session),{state:"enroll"});
});
test("admin con factor verificado debe challenge; no puede volver a enrolar",async()=>{
  const factors=[{id:"synthetic-factor",factor_type:"totp",status:"verified"}];
  assert.deepEqual(await evaluateAdminMfa(client({nextLevel:"aal2",factors}),session),{state:"verify",factors:[{id:"synthetic-factor",name:"Autenticador"}]});
});
test("admin AAL2 ingresa; operador conserva permisos preexistentes",async()=>{
  assert.deepEqual(await evaluateAdminMfa(client({currentLevel:"aal2"}),session),{state:"allowed"});
  assert.deepEqual(await evaluateAdminMfa(client({role:"operador"}),session),{state:"allowed"});
});
test("identidad inválida, error de membresía o MFA cierran acceso",async()=>{
  for(const custom of [{identity:"another-id"},{memberError:true},{mfaError:true},{currentLevel:null}]){
    assert.equal((await evaluateAdminMfa(client(custom),session)).state,"error");
  }
  assert.equal((await evaluateAdminMfa(client(),null)).state,"error");
});
test("no convierte otro factor verificado en acceso alternativo",async()=>{
  assert.equal((await evaluateAdminMfa(client({nextLevel:"aal2",factors:[{id:"other",factor_type:"phone",status:"verified"}]}),session)).state,"recovery");
});
test("sólo código de seis dígitos",()=>{assert.equal(validTotp("012345"),true);for(const bad of ["12345","abcdef","1234567","1 2 3 4 5 6"])assert.equal(validTotp(bad),false);});
test("guard SQL explícito en ocho RPC, RLS restrictiva y sin tocar lectura pública ni membresía",()=>{
  const sql=readFileSync(new URL("../supabase/staged/pos_admin_mfa_cutover.sql",import.meta.url),"utf8");
  assert.match(sql,/Segundo factor POS requerido/);
  assert.equal((sql.match(/\('public\.donatello_[^']+','[0-9a-f]{32}'\)/g)||[]).length,8);
  assert.match(sql,/AS RESTRICTIVE FOR ALL TO authenticated/);
  assert.match(sql,/auth\.mfa_factors/);
  assert.doesNotMatch(sql,/CREATE POLICY[^;]+ON public\.pos_authorized_users/);
  assert.doesNotMatch(sql,/CREATE POLICY[^;]+ TO anon/);
});
test("interfaz no carga información hasta decidir acceso, flag apagado por defecto",()=>{
  const source=readFileSync(new URL("../src/App.jsx",import.meta.url),"utf8");
  assert.match(source,/VITE_POS_REQUIRE_ADMIN_MFA === "true"/);
  assert.match(source,/const session = mfaGate\.state === "allowed" && !idleLocked \? rawSession : null/);
  assert.match(source,/rawSession && mfaGate\.state !== "allowed"/);
});

test("enrolamiento opt-in en el POS habitual sin imponerlo al cajero; flag obligatorio no se puede omitir",()=>{
  assert.equal(shouldCheckAdminMfa(false, ""),false);
  assert.equal(shouldCheckAdminMfa(false, "?activar-mfa=1"),true);
  assert.equal(shouldCheckAdminMfa(false, "?activar-mfa=0"),false);
  assert.equal(shouldCheckAdminMfa(false, "?other=1"),false);
  assert.equal(shouldCheckAdminMfa(true, "?activar-mfa=0"),true);
  assert.equal(shouldCheckAdminMfa(true, ""),true);
});

// Deliberately synthetic values, no real TOTP material.
test("clave manual disponible aunque falte URI o falle el QR del navegador",async()=>{
  const enrollment=readTotpEnrollment({id:"synthetic-factor",totp:{secret:"SYNTHETICKEY"}});
  assert.deepEqual(enrollment,{id:"synthetic-factor",secret:"SYNTHETICKEY",uri:null});
  assert.equal(await optionalTotpQr(enrollment.uri,()=>{throw Error("unavailable")}),null);
  assert.equal(await optionalTotpQr("otpauth://totp/synthetic",()=>{throw Error("canvas blocked")}),null);
  assert.match(await optionalTotpQr("otpauth://totp/synthetic",async()=>"<svg></svg>"),/^data:image\/svg\+xml/);
  assert.throws(()=>readTotpEnrollment({id:"synthetic-factor",totp:{uri:"otpauth://totp/synthetic"}}));
});

test("reintentar enrolamiento genera un nombre distinto sin borrar factores previos",()=>{
  const first=newTotpEnrollmentOptions(),second=newTotpEnrollmentOptions();
  assert.equal(first.factorType,"totp");
  assert.equal(first.issuer,"Ventas Donatello");
  assert.match(first.friendlyName,/^Donatello POS /);
  assert.notEqual(first.friendlyName,second.friendlyName);
});

test("pantalla de verificación pide sólo el código si existe un autenticador, sin cambiar el factor del challenge",()=>{
  const source=readFileSync(new URL("../src/security/AdminMfaGate.jsx",import.meta.url),"utf8");
  assert.match(source,/useState\(gate\.factors\?\.\[0\]\?\.id \|\| ""\)/);
  assert.match(source,/gate\.factors\.length > 1 && <label>Autenticador/);
  assert.match(source,/challengeAndVerify\(\{factorId:factor,code\}\)/);
});

test("seis casillas conservan ceros iniciales y permiten pegar un código separado",()=>{
  assert.equal(normalizeTotpCode("012 345"),"012345");
  assert.equal(normalizeTotpCode("01-23-45"),"012345");
  assert.equal(normalizeTotpCode("01234567"),"012345");
  assert.equal(normalizeTotpCode("abc"),"");
  const component=readFileSync(new URL("../src/security/TotpCodeInput.jsx",import.meta.url),"utf8");
  assert.match(component,/Array\.from\(\{length:6\}/);
  assert.equal((component.match(/<input /g)||[]).length,1);
  assert.match(component,/autoComplete="one-time-code"/);
  assert.match(component,/inputMode="numeric"/);
  assert.match(component,/onPaste=\{paste\}/);
});

test("auto-submit al completar seis dígitos y pegar el código; nunca repite el mismo valor por render",()=>{
  for(const pair of [["01234","012345"],["","012345"],["012345","012346"]]) assert.equal(shouldAutoSubmitTotp(...pair),true);
  for(const pair of [["012345","012345"],["0123","01234"],["012345",""],["","12345x"]]) assert.equal(shouldAutoSubmitTotp(...pair),false);
});
test("lock síncrono bloquea doble reto entre auto-submit y botón manual; permite reintentar tras fallo",()=>{
  const pending={current:false};
  assert.equal(lockTotpVerification(pending,"factor","01234"),false);
  assert.equal(lockTotpVerification(pending,"","012345"),false);
  assert.equal(lockTotpVerification(pending,"factor","012345"),true);
  assert.equal(lockTotpVerification(pending,"factor","012345"),false);
  pending.current=false;
  assert.equal(lockTotpVerification(pending,"factor","012346"),true);
});
test("pantalla usa el valor nuevo, conserva formulario y botón de reintento; sólo sale tras verify exitoso",()=>{
  const source=readFileSync(new URL("../src/security/AdminMfaGate.jsx",import.meta.url),"utf8");
  assert.match(source,/if \(shouldAutoSubmitTotp\(code,next\)\) void verifyCode\(next\)/);
  assert.match(source,/onChange=\{changeCode\}/);
  assert.match(source,/void verifyCode\(code\)/);
  assert.match(source,/if\(error\) \{setMessage\([^}]+return;\}/);
  assert.match(source,/finally \{pending\.current=false;setBusy\(false\);\}/);
});

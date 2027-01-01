// Real GoTrue/PostgREST in local disposable Supabase with synthetic accounts.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHmac} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {createClient} from "@supabase/supabase-js";
import {evaluateAdminMfa, readTotpEnrollment, optionalTotpQr, newTotpEnrollmentOptions} from "../../src/security/adminMfa.js";

const cwd=fileURLToPath(new URL("./runner",import.meta.url));
const status=execFileSync("supabase",["status","-o","env"],{cwd,encoding:"utf8"});
function read(name) {
  const row=status.split(/\r?\n/).find(s=>s.startsWith(name+"="));
  if(!row) throw Error("Missing local Supabase CLI status field: "+name);
  return row.slice(name.length+1).trim().replace(/^['"]|['"]$/g,"");
}
const url=read("API_URL");
assert.match(url,/^http:\/\/(?:127\.0\.0\.1|localhost):54321$/);
const anon=read("ANON_KEY"), service=read("SERVICE_ROLE_KEY");
function sql(value) {
  execFileSync("psql",["-X","-h","127.0.0.1","-p","54322","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1"],
    {input:value,encoding:"utf8",env:{...process.env,PGPASSWORD:"postgres"}});
}
const authOptions={auth:{persistSession:false,autoRefreshToken:false}};
const owner=createClient(url,service,authOptions);
const email="fictional-mfa-admin@example.invalid", password="Synthetic-CI-Only-12345!";
function base32(secret) {
  let acc=0,bits=0; const result=[];
  for(const c of secret.toUpperCase().replace(/=+$/,"")) {
    const n="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
    if(n<0)throw Error("Invalid synthetic TOTP secret encoding");
    acc=(acc<<5)|n;bits+=5;
    if(bits>=8){bits-=8;result.push((acc>>bits)&255);acc&=(1<<bits)-1;}
  }
  return Buffer.from(result);
}
function currentTotp(secret) {
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const bytes=createHmac("sha1",base32(secret)).update(counter).digest();
  return String((bytes.readUInt32BE(bytes[bytes.length-1]&15)&0x7fffffff)%1000000).padStart(6,"0");
}

test("Supabase Auth real: TOTP enroll, reject invalid code, AAL2 RLS and next sign-in challenge", {timeout:120000}, async()=>{
  sql(`
    CREATE TABLE public.pos_authorized_users(user_id uuid PRIMARY KEY,role text NOT NULL,active boolean NOT NULL);
    ALTER TABLE public.pos_authorized_users ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.pos_authorized_users TO authenticated;
    CREATE POLICY member_read ON public.pos_authorized_users FOR SELECT TO authenticated USING(user_id=auth.uid());
    CREATE TABLE public.mfa_ci_protected(id integer PRIMARY KEY);
    INSERT INTO public.mfa_ci_protected VALUES(1);
    ALTER TABLE public.mfa_ci_protected ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.mfa_ci_protected TO authenticated;
    CREATE POLICY member_read ON public.mfa_ci_protected TO authenticated USING(
      (SELECT auth.jwt()->>'aal')='aal2' AND EXISTS (
        SELECT 1 FROM public.pos_authorized_users p WHERE p.user_id=(SELECT auth.uid()) AND p.role='admin' AND p.active));
    NOTIFY pgrst,'reload schema';
  `);
  const {data:created,error:userError}=await owner.auth.admin.createUser({email,password,email_confirm:true});
  assert.ifError(userError);
  const id=created.user.id;
  assert.match(id,/^[0-9a-f-]{36}$/i);
  sql("INSERT INTO public.pos_authorized_users VALUES('"+id+"','admin',true);");
  const client=createClient(url,anon,authOptions);
  const {data:initial,error:signError}=await client.auth.signInWithPassword({email,password});
  assert.ifError(signError);
  assert.ok(initial.session);
  let state=await evaluateAdminMfa(client,initial.session);
  for(let i=0;state.state==="error"&&i<4;i++){await delay(400);state=await evaluateAdminMfa(client,initial.session);}
  assert.equal(state.state,"enroll");
  const before=await client.from("mfa_ci_protected").select("id");
  assert.ifError(before.error);assert.deepEqual(before.data,[]);
  // Simulate a prior interrupted enrollment that created an unverified factor.
  const abandoned=await client.auth.mfa.enroll({factorType:"totp"});
  assert.ifError(abandoned.error);
  assert.equal((await evaluateAdminMfa(client,initial.session)).state,"enroll");
  const enrollment=await client.auth.mfa.enroll(newTotpEnrollmentOptions());
  assert.ifError(enrollment.error);
  assert.ok(enrollment.data.id && enrollment.data.totp.secret && enrollment.data.totp.uri);
  const manual=readTotpEnrollment(enrollment.data);
  assert.notEqual(manual.id,abandoned.data.id);
  assert.equal(await optionalTotpQr(manual.uri,()=>{throw Error("QR rendering unavailable")}),null);
  const secret=manual.secret;
  if(Date.now()%30000>25000)await delay(30000-Date.now()%30000+500);
  const valid=currentTotp(secret);
  const bad=String((Number(valid)+1)%1000000).padStart(6,"0");
  const fail=await client.auth.mfa.challengeAndVerify({factorId:enrollment.data.id,code:bad});
  assert.ok(fail.error,"Incorrect TOTP accepted");
  const verified=await client.auth.mfa.challengeAndVerify({factorId:enrollment.data.id,code:currentTotp(secret)});
  assert.ifError(verified.error);
  const current=(await client.auth.getSession()).data.session;
  assert.equal((await evaluateAdminMfa(client,current)).state,"allowed");
  const allowed=await client.from("mfa_ci_protected").select("id");
  assert.ifError(allowed.error);assert.deepEqual(allowed.data,[{id:1}]);
  assert.ifError((await client.auth.signOut({scope:"local"})).error);
  const again=createClient(url,anon,authOptions);
  const sign=await again.auth.signInWithPassword({email,password});
  assert.ifError(sign.error);
  const challenge=await evaluateAdminMfa(again,sign.data.session);
  assert.equal(challenge.state,"verify");
  assert.equal(challenge.factors[0].id,enrollment.data.id);
  const restricted=await again.from("mfa_ci_protected").select("id");
  assert.ifError(restricted.error);assert.deepEqual(restricted.data,[]);
  // Wait for a new TOTP window to avoid reusing the enrollment code.
  await delay(30000-Date.now()%30000+750);
  assert.ifError((await again.auth.mfa.challengeAndVerify({factorId:challenge.factors[0].id,code:currentTotp(secret)})).error);
  const restored=(await again.auth.getSession()).data.session;
  assert.equal((await evaluateAdminMfa(again,restored)).state,"allowed");
  assert.ifError((await again.auth.signOut({scope:"local"})).error);
});

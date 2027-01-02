import test from "node:test";
import assert from "node:assert/strict";
import { requirePosUser } from "../api/atlas/_auth.js";

process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "public-test-key";
process.env.POS_REQUIRE_ADMIN_MFA = "false";

const member = { user_id: "member-123", role: "admin", active: true };
const jwt = (sub = "member-123", aal = "aal2") =>
  ["test", Buffer.from(JSON.stringify({sub, aal})).toString("base64url"), "signature"].join(".");
const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});

async function checkAccess({ membership = member, authorization = "Bearer " + jwt(), userStatus = 200,
  membershipStatus = 200, quotaStatus = 200, quota = true, networkFailure = false } = {}) {
  const previousFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, ...options});
    if (networkFailure) throw new Error("synthetic failure");
    if (url.endsWith("/auth/v1/user")) return response({ id: "member-123" }, userStatus);
    if (url.includes("/rest/v1/pos_authorized_users?")) return response(membership ? [membership] : [], membershipStatus);
    if (url.endsWith("/rest/v1/rpc/donatello_atlas_allow_request")) return response(quota, quotaStatus);
    throw new Error("Unexpected Supabase request");
  };
  const result = { statusCode: null, body: null, headers: {} };
  const res = {
    setHeader(name,value) { result.headers[name] = value; return this; },
    status(statusCode) { result.statusCode = statusCode; return this; },
    json(body) { result.body = body; return this; },
  };
  try {
    const user = await requirePosUser({ headers: { authorization } }, res);
    return { user, result, calls };
  } finally { globalThis.fetch = previousFetch; }
}

const rejected = (r,status,count) => {
  assert.equal(r.result.statusCode,status);
  assert.equal(r.user,null);
  assert.equal(r.calls.length,count);
  assert.equal(r.result.headers["Cache-Control"],"no-store");
};

test("administrador activo AAL2 pasa por cuota antes de usar Atlas", async () => {
  const r = await checkAccess();
  assert.equal(r.user?.user?.id,"member-123");
  assert.equal(r.result.statusCode,null);
  assert.equal(r.calls.length,3);
  assert.equal(r.calls[2].method,"POST");
  assert.equal(r.calls[2].body,"{}");
  assert.equal(r.calls[2].headers.Authorization,"Bearer " + jwt());
  assert.equal(r.result.headers["Cache-Control"],"no-store");
});
test("operador activo rechazado", async () => rejected(await checkAccess({membership:{...member,role:"operador"}}),403,2));
test("administrador suspendido rechazado", async () => rejected(await checkAccess({membership:{...member,active:false}}),403,2));
test("membresía de otro usuario rechazada", async () => rejected(await checkAccess({membership:{...member,user_id:"other"}}),403,2));
test("sin membresía rechazado", async () => rejected(await checkAccess({membership:null}),403,2));
test("sin sesión ni token malformado o demasiado largo no se llama Supabase", async () => {
  for (const authorization of [null, "", "Bearer invalid", ["Bearer " + jwt()], "Bearer " + "a".repeat(8193)]) {
    rejected(await checkAccess({authorization}),401,0);
  }
});
test("MFA obligatorio incluso con bandera false y sujeto debe coincidir", async () => {
  for (const token of [jwt("member-123","aal1"), jwt("other","aal2"), "test.notjson.signature"]) {
    rejected(await checkAccess({authorization:"Bearer " + token}),403,1);
  }
});
test("token inválido no consulta membresía ni cuota", async () => rejected(await checkAccess({userStatus:401}),401,1));
test("cuota agotada devuelve 429 y Retry-After", async () => {
  const r=await checkAccess({quota:false});
  rejected(r,429,3);
  assert.equal(r.result.headers["Retry-After"],"60");
});
test("cuota rechazando sesión revocada devuelve 403", async () => rejected(await checkAccess({quotaStatus:403}),403,3));
test("fallo de base de datos o cuota nunca permite llamada al proveedor", async () => {
  rejected(await checkAccess({membershipStatus:500}),503,2);
  rejected(await checkAccess({quotaStatus:500}),503,3);
  rejected(await checkAccess({quota:{allowed:true}}),503,3);
  rejected(await checkAccess({networkFailure:true}),503,1);
});
test("límite de upstream devuelve 429", async () => {
  const r=await checkAccess({quotaStatus:429});
  rejected(r,429,3);
  assert.equal(r.result.headers["Retry-After"],"60");
});
